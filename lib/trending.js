// dsh-github-trending — Trending fetcher & parser (pure Node, no dsh imports,
// so tests can run under a plain Node outside the host composition).

export const TRENDING_BASE = 'https://github.com'

const USER_AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
]

/** Build a trending URL: https://github.com/trending[/<language>]?since=<since> */
export function trendingUrl({ language = '', since = 'daily' } = {}) {
  let lang = String(language ?? '').trim().toLowerCase()
  if (lang === 'all') lang = ''
  const path = lang.length > 0 ? `/trending/${encodeURIComponent(lang)}` : '/trending'
  return `${TRENDING_BASE}${path}?since=${encodeURIComponent(String(since ?? 'daily'))}`
}

function commaNum(value) {
  return Number(String(value ?? '').replace(/[,\s]/g, ''))
}

function decodeEntities(value) {
  return String(value ?? '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
}

function stripTags(value) {
  return String(value ?? '').replace(/<[^>]*>/g, ' ')
}

/** Pull the trailing number out of an anchor block such as the stargazers link. */
function anchorNumber(body, hrefPart) {
  const re = new RegExp(`<a\\b[^>]*href="[^"]*${hrefPart}[^"]*"[^>]*>([\\s\\S]*?<\\/a>)`)
  const anchor = body.match(re)
  if (anchor === null) return null
  const numbers = [...anchor[1].matchAll(/>\s*([\d,]+)\s*</g)]
  if (numbers.length === 0) return null
  return commaNum(numbers[numbers.length - 1][1])
}

/** Parse one <article class="Box-row"> body into a repository record. */
export function parseRow(body, rank) {
  const h2 = body.match(/<h2[\s\S]*?<\/h2>/)
  if (h2 === null) return null
  const href = h2[0].match(/href="(\/[^"]+)"/)
  if (href === null) return null
  const fullName = href[1].replace(/^\//, '').replace(/\/$/, '')
  const slash = fullName.indexOf('/')
  if (slash <= 0 || slash === fullName.length - 1) return null

  const p = body.match(/<p(?:\s[^>]*)?>([\s\S]*?)<\/p>/)
  const description = p === null ? '' : decodeEntities(stripTags(p[1])).replace(/\s+/g, ' ').trim()

  const lang = body.match(/itemprop="programmingLanguage"[^>]*>\s*([^<]+)/)
  const stars = anchorNumber(body, '/stargazers')
  const forks = anchorNumber(body, '/forks')
  const today = body.match(/([\d,]+)\s+stars?\s+today/)

  return {
    rank,
    full_name: fullName,
    owner: fullName.slice(0, slash),
    repo: fullName.slice(slash + 1),
    url: `https://github.com/${fullName}`,
    description,
    language: lang === null ? null : lang[1].trim(),
    stars,
    forks,
    stars_today: today === null ? 0 : commaNum(today[1]),
  }
}

/** Parse the full trending HTML into repository records, in page order. */
export function parseTrendingHtml(html) {
  // Tolerant match: GitHub occasionally serves variants where the class
  // attribute order/value differs; Box-row is the stable hook.
  const source = String(html ?? '')
  const rows = [...source.matchAll(/<article\b[^>]*class="[^"]*\bBox-row\b[^"]*"[^>]*>([\s\S]*?)<\/article>/g)]
  return rows.map((match, index) => parseRow(match[1], index + 1)).filter((row) => row !== null)
}

async function fetchHtml(url, { timeoutMs = 15000 } = {}) {
  let lastError = null
  for (let attempt = 0; attempt < USER_AGENTS.length; attempt++) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const res = await fetch(url, {
        headers: {
          'user-agent': USER_AGENTS[attempt],
          accept: 'text/html,application/xhtml+xml',
          'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
        },
        redirect: 'follow',
        signal: controller.signal,
      })
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`)
      return await res.text()
    } catch (error) {
      lastError = error
    } finally {
      clearTimeout(timer)
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

/** Fetch the trending page and return the top `limit` repositories.
 *  GitHub occasionally serves a transient variant (login wall / A-B page) that
 *  carries no repository rows; retry a couple of times before giving up. */
export async function fetchTrending({ language = '', since = 'daily', limit = 10, timeoutMs } = {}) {
  const url = trendingUrl({ language, since })
  let lastError = null
  for (let attempt = 0; attempt < 3; attempt++) {
    let html = ''
    try {
      html = await fetchHtml(url, { timeoutMs })
      lastError = null
    } catch (error) {
      lastError = error
    }
    const rows = parseTrendingHtml(html)
    if (rows.length > 0) {
      return rows.slice(0, Math.max(1, Number.isFinite(limit) ? limit : 10))
    }
    if (attempt < 2) {
      await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)))
    }
  }
  const reason = lastError instanceof Error ? `（最后网络错误: ${lastError.message}）` : ''
  throw new Error(`trending 页面没有解析出仓库条目（GitHub 页面结构可能已变化，或临时返回了登录页）${reason}`)
}
