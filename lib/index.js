// dsh-github-trending — Host half.
//
// Mounted at host level (web profile) this plugin:
//   - serves /github-trending/* JSON routes for the floating widget:
//       GET  /github-trending/meta                     available dates + default date
//       GET  /github-trending/list?date=YYYY-MM-DD     top-10 list for a date
//       POST /github-trending/refresh                  force refetch of today
//       GET  /github-trending/readme?full_name=o/r     cached README excerpt
//   - registers the `github_trending` model tool so chat sessions can fetch
//     the same data (for on-demand summaries),
//   - keeps daily snapshots under <dshHome>/storages/github-trending/ and
//     captures the "final" ranking of each day. The default view is the most
//     recent completed day (usually yesterday): GitHub has no historical
//     trending endpoint, so a day can only be remembered if the app was
//     running while it was still current.

import { fetchTrending } from './trending.js'
import {
  loadSnapshot,
  saveSnapshot,
  listSnapshotMeta,
  markPastSnapshotsFinal,
  normalizeLanguage,
  loadReadme,
  saveReadme,
} from './store.js'
import { defineTool } from '@deepseek-ai/dsh-tools'

export const name = 'github-trending'

export const inject = ['webServer', 'tools']

const API_PREFIX = '/github-trending'
const README_NAMES = ['README.md', 'readme.md', 'README.MD', 'README.rst', 'README']
const README_MAX_CHARS = 8000
const README_TTL_MS = 48 * 60 * 60 * 1000

function errText(error) {
  if (error === null || error === undefined) return 'unknown error'
  if (typeof error === 'object' && error.message !== undefined) return String(error.message)
  return String(error)
}

function pad(value) {
  return String(value).padStart(2, '0')
}

export function localToday() {
  const now = new Date()
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export function validDate(value) {
  return typeof value === 'string' && DATE_RE.test(value)
}

/** Latest completed day (any date < today), or today when no history exists. */
export function resolveDefaultDate(metas, today) {
  const past = metas.map((meta) => meta.date).filter((date) => date < today)
  if (past.length === 0) return today
  return past.reduce((best, date) => (date > best ? date : best))
}

async function fetchText(url, { timeoutMs = 12000 } = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) dsh-github-trending' },
      redirect: 'follow',
      signal: controller.signal,
    })
    if (!res.ok) {
      const error = new Error(`HTTP ${res.status}`)
      error.status = res.status
      throw error
    }
    return await res.text()
  } finally {
    clearTimeout(timer)
  }
}

async function fetchReadme(fullName) {
  for (const file of README_NAMES) {
    const url = `https://raw.githubusercontent.com/${fullName}/HEAD/${file}`
    try {
      const text = await fetchText(url)
      return { url, text: text.slice(0, README_MAX_CHARS), truncated: text.length > README_MAX_CHARS }
    } catch (error) {
      if (error !== null && error.status === 429) throw error
      // 404 on this candidate: try the next name
    }
  }
  return { url: null, text: null, truncated: false }
}

export function apply(ctx, config = {}) {
  const cfg = {
    registerApi: config.registerApi !== false,
    registerTool: config.registerTool !== false,
    autoRefresh: config.autoRefresh !== false,
    warmup: config.warmup !== false,
    refreshMinutes: Number.isFinite(config.refreshMinutes) && config.refreshMinutes >= 1 ? config.refreshMinutes : 30,
    language: typeof config.language === 'string' && config.language.trim().length > 0 ? config.language.trim() : '',
    limit: Number.isFinite(config.limit) && config.limit >= 1 ? config.limit : 10,
  }

  const webServer = ctx.get('webServer')
  const tools = ctx.get('tools')

  // ---- snapshot pipeline -----------------------------------------------------
  // One in-flight fetch shared by every caller (client API, model tool, timer).
  let inflight = null

  function ensureToday(options = {}) {
    const force = options.force === true
    if (inflight !== null && !force) return inflight
    if (inflight !== null && force) return inflight // a fetch is already running; join it
    const language = normalizeLanguage(options.language ?? cfg.language)
    inflight = (async () => {
      try {
        const today = localToday()
        const freshMs = cfg.refreshMinutes * 60 * 1000
        const existing = await loadSnapshot(today, language)
        const fresh = existing !== null && !force
          && Date.now() - Date.parse(existing.fetchedAt ?? 0) < freshMs
        if (fresh) return { snapshot: existing, refetched: false }
        const items = await fetchTrending({ language, since: 'daily', limit: Math.max(cfg.limit, 10) })
        const snapshot = {
          date: today,
          language,
          final: false,
          fetchedAt: new Date().toISOString(),
          source: 'https://github.com/trending?since=daily',
          items,
        }
        await saveSnapshot(snapshot)
        await markPastSnapshotsFinal(today, language)
        return { snapshot, refetched: true }
      } finally {
        inflight = null
      }
    })()
    return inflight
  }

  // ---- periodic capture ------------------------------------------------------
  // A 15-minute cadence keeps today's list warm; a capture right after local
  // midnight seals yesterday's ranking for the "previous day by default" view.
  function scheduleMidnightCapture() {
    const now = new Date()
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 2, 0)
    const timer = setTimeout(() => {
      ensureToday({ force: true }).catch((error) => ctx.logger?.warn('github-trending: midnight capture failed: %s', errText(error)))
      scheduleMidnightCapture()
    }, Math.max(60_000, next.getTime() - now.getTime()))
    return timer
  }

  if (cfg.autoRefresh) {
    ctx.effect(() => {
      const interval = setInterval(() => {
        ensureToday().catch((error) => ctx.logger?.warn('github-trending: refresh failed: %s', errText(error)))
      }, Math.max(1, Math.round(cfg.refreshMinutes / 2)) * 60 * 1000)
      const midnight = scheduleMidnightCapture()
      return () => {
        clearInterval(interval)
        clearTimeout(midnight)
      }
    }, 'github-trending: capture timers')
  }
  if (cfg.warmup) {
    setTimeout(() => ensureToday().catch(() => {}), 1500)
  }

  // ---- /github-trending JSON API ---------------------------------------------
  if (cfg.registerApi && webServer !== undefined) {
    const sendJson = (res, status, payload) => {
      res.statusCode = status
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.setHeader('Cache-Control', 'no-store')
      res.end(JSON.stringify(payload))
    }

    ctx.effect(() => webServer.register({
      kind: 'prefix',
      path: API_PREFIX,
      handler: async (req, res) => {
        const url = new URL(req.url ?? '/', 'http://x')
        const pathname = url.pathname
        const method = req.method ?? 'GET'
        try {
          if (pathname === `${API_PREFIX}/meta` && method === 'GET') {
            const today = localToday()
            const metas = await listSnapshotMeta(cfg.language)
            const hasToday = metas.some((meta) => meta.date === today)
            const available = [
              ...(hasToday ? [] : [{ date: today, language: normalizeLanguage(cfg.language), final: false, fetchedAt: null, count: null, live: true }]),
              ...metas.map((meta) => ({ ...meta, live: false })),
            ].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
            return sendJson(res, 200, {
              ok: true,
              today,
              defaultDate: resolveDefaultDate(metas, today),
              available,
            })
          }

          if (pathname === `${API_PREFIX}/list` && method === 'GET') {
            const date = url.searchParams.get('date')
            if (!validDate(date)) return sendJson(res, 400, { ok: false, error: 'date 必须是 YYYY-MM-DD' })
            const limit = Math.min(Math.max(Number.parseInt(url.searchParams.get('limit') ?? '10', 10) || 10, 1), 25)
            const today = localToday()
            let snapshot
            if (date === today) {
              ;({ snapshot } = await ensureToday())
            } else {
              snapshot = await loadSnapshot(date, cfg.language)
              if (snapshot === null) {
                const metas = await listSnapshotMeta(cfg.language)
                return sendJson(res, 404, {
                  ok: false,
                  error: `${date} 没有存档（GitHub 不提供历史 trending 数据，只能展示应用运行期间采集过的日期）`,
                  available: metas.map((meta) => meta.date),
                })
              }
            }
            return sendJson(res, 200, {
              ok: true,
              date: snapshot.date,
              final: snapshot.final === true,
              fetchedAt: snapshot.fetchedAt,
              source: snapshot.source ?? null,
              items: (snapshot.items ?? []).slice(0, limit),
            })
          }

          if (pathname === `${API_PREFIX}/refresh` && method === 'POST') {
            const { snapshot } = await ensureToday({ force: true })
            return sendJson(res, 200, {
              ok: true,
              date: snapshot.date,
              final: false,
              fetchedAt: snapshot.fetchedAt,
              source: snapshot.source ?? null,
              items: snapshot.items.slice(0, cfg.limit),
            })
          }

          if (pathname === `${API_PREFIX}/readme` && method === 'GET') {
            const fullName = (url.searchParams.get('full_name') ?? '').trim()
            if (!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(fullName)) {
              return sendJson(res, 400, { ok: false, error: 'full_name 必须是 owner/repo' })
            }
            const cached = await loadReadme(fullName)
            if (cached !== null && Date.now() - Date.parse(cached.fetchedAt ?? 0) < README_TTL_MS) {
              return sendJson(res, 200, { ok: true, ...cached, fromCache: true })
            }
            const readme = await fetchReadme(fullName)
            const record = { full_name: fullName, ...readme, fetchedAt: new Date().toISOString() }
            await saveReadme(record)
            return sendJson(res, 200, { ok: true, ...record, fromCache: false })
          }

          return sendJson(res, 404, { ok: false, error: `未知路由: ${method} ${pathname}` })
        } catch (error) {
          return sendJson(res, 500, { ok: false, error: errText(error) })
        }
      },
    }), 'github-trending: /github-trending routes')
  }

  // ---- model tool ------------------------------------------------------------
  if (cfg.registerTool && tools !== undefined) {
    ctx.effect(() => tools.register(defineTool({
      name: 'github_trending',
      description: '获取 GitHub Trending 每日热度排行榜（数据来自 github.com/trending 页面）。'
        + '默认返回“前一天”的完整排名，因为今天的榜单还在变动；传入 date 为今天可看实时榜。'
        + '返回每个项目的排名、简介、语言、今日新增星数、总星数、链接，适合用来对热度前 N 项目做总结。',
      parameters: {
        date: {
          type: 'string',
          description: 'YYYY-MM-DD，缺省为最近一个已完成的日期（通常是前一天）；传 "today" 表示今日实时榜',
        },
        language: {
          type: 'string',
          description: '按编程语言过滤，如 python / javascript / typescript / rust / unknown；缺省为全语言',
        },
        limit: {
          type: 'number',
          description: '返回条数，默认 10，最大 25',
        },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            date: { type: 'string', required: true },
            final: { type: 'boolean', required: true },
            fetchedAt: { oneOf: [{ type: 'string' }, { type: 'null' }], required: true },
            items: {
              type: 'array',
              required: true,
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  rank: { type: 'integer', required: true },
                  full_name: { type: 'string', required: true },
                  owner: { type: 'string', required: true },
                  repo: { type: 'string', required: true },
                  url: { type: 'string', required: true },
                  description: { type: 'string', required: true },
                  language: { oneOf: [{ type: 'string' }, { type: 'null' }], required: true },
                  stars: { oneOf: [{ type: 'integer' }, { type: 'null' }], required: true },
                  forks: { oneOf: [{ type: 'integer' }, { type: 'null' }], required: true },
                  stars_today: { type: 'integer', required: true },
                },
              },
            },
          },
        },
        render: (_args, value) => [{
          type: 'text',
          text: (() => {
            if (value === undefined || value === null) return ''
            const head = `## GitHub Trending ${value.date}（${value.final ? '前一日最终排名' : '今日实时'}）\n\n`
              + `| # | 项目 | 语言 | ⭐今日 | ⭐总数 | 简介 |\n|---|---|---|---|---|---|\n`
            const rows = (value.items ?? []).map((item) => {
              const desc = String(item.description ?? '').replace(/\|/g, '\\|').slice(0, 90)
              return `| ${item.rank} | [${item.full_name}](${item.url}) | ${item.language ?? '—'} `
                + `| ${item.stars_today} | ${item.stars ?? '—'} | ${desc} |`
            })
            return head + rows.join('\n') + '\n'
          })(),
        }],
      },
      async execute(args) {
        const today = localToday()
        let date = typeof args.date === 'string' && args.date.trim().length > 0 ? args.date.trim() : null
        if (date === 'today' || date === 'now') date = today
        const language = normalizeLanguage(typeof args.language === 'string' && args.language.trim().length > 0 ? args.language : cfg.language)
        const limit = Math.min(Math.max(Number.isFinite(args.limit) ? args.limit : cfg.limit, 1), 25)

        let snapshot = null
        if (date === null) {
          const metas = await listSnapshotMeta(language)
          const fallback = resolveDefaultDate(metas, today)
          if (fallback === today) {
            ;({ snapshot } = await ensureToday({ language }))
          } else {
            snapshot = await loadSnapshot(fallback, language)
          }
        } else if (date === today) {
          ;({ snapshot } = await ensureToday({ language }))
        } else {
          if (!validDate(date)) throw new Error('date 必须是 YYYY-MM-DD 或 "today"')
          snapshot = await loadSnapshot(date, language)
        }
        if (snapshot === null) {
          const metas = await listSnapshotMeta(language)
          const available = metas.map((meta) => meta.date)
          throw new Error(`没有 ${date ?? '指定日期'} 的 ${language === 'all' ? '全语言' : language} 热度存档（可用: ${available.length > 0 ? available.join(', ') : '无，先请求今日数据以建立存档'}）。GitHub 不提供历史 trending 数据。`)
        }
        return {
          date: snapshot.date,
          final: snapshot.final === true,
          fetchedAt: snapshot.fetchedAt ?? null,
          items: (snapshot.items ?? []).slice(0, limit),
        }
      },
    })), 'github-trending: github_trending tool')
  }
}
