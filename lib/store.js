// dsh-github-trending — snapshot store. Pure Node, no dsh imports.
//
// Layout under <dshHome>/storages/github-trending/:
//   snapshots/snapshot-<YYYY-MM-DD>-<language|all>.json   daily top-N snapshots
//   readmes/<owner>__<repo>.json                          cached README excerpts
//
// A snapshot only becomes `final: true` once a newer day has been captured —
// that is what lets the UI present "the previous day's completed ranking" as
// the default view while today's list is still moving.

import { join } from 'node:path'
import { homedir } from 'node:os'
import { mkdir, readFile, writeFile, rename, readdir } from 'node:fs/promises'

export function dshHome() {
  const value = process.env.DSH_HOME
  return value !== undefined && value.trim().length > 0 ? value.trim() : join(homedir(), '.dsh')
}

export function storeRoot() {
  return join(dshHome(), 'storages', 'github-trending')
}

export function normalizeLanguage(language) {
  const lang = String(language ?? '').trim().toLowerCase()
  return lang.length === 0 ? 'all' : lang
}

export function snapshotFile(date, language = '') {
  return join(storeRoot(), 'snapshots', `snapshot-${date}-${normalizeLanguage(language)}.json`)
}

export function readmeFile(fullName) {
  const key = String(fullName).replace(/[^A-Za-z0-9._-]+/g, '__')
  return join(storeRoot(), 'readmes', `${key}.json`)
}

export async function saveSnapshot(snapshot) {
  const file = snapshotFile(snapshot.date, snapshot.language ?? '')
  const dir = join(file, '..')
  await mkdir(dir, { recursive: true })
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
  await writeFile(tmp, JSON.stringify(snapshot, null, 2), 'utf8')
  await rename(tmp, file)
  return file
}

export async function loadSnapshot(date, language = '') {
  try {
    const raw = await readFile(snapshotFile(date, language), 'utf8')
    const snapshot = JSON.parse(raw)
    if (typeof snapshot.date !== 'string' || !Array.isArray(snapshot.items)) return null
    return { final: false, ...snapshot }
  } catch {
    return null
  }
}

const SNAPSHOT_RE = /^snapshot-(\d{4}-\d{2}-\d{2})-([A-Za-z0-9+.-]+)\.json$/

export async function listSnapshotMeta(language = '') {
  const lang = normalizeLanguage(language)
  const dir = join(storeRoot(), 'snapshots')
  let names = []
  try {
    names = await readdir(dir)
  } catch {
    return []
  }
  const metas = []
  for (const name of names) {
    const match = SNAPSHOT_RE.exec(name)
    if (match === null || (lang !== 'all' && match[2] !== lang)) continue
    try {
      const snapshot = JSON.parse(await readFile(join(dir, name), 'utf8'))
      if (typeof snapshot.date !== 'string' || !Array.isArray(snapshot.items)) continue
      metas.push({
        date: snapshot.date,
        language: snapshot.language ?? match[2],
        final: snapshot.final === true,
        fetchedAt: snapshot.fetchedAt ?? null,
        count: snapshot.items.length,
      })
    } catch {
      // unreadable / partially written snapshot: ignore
    }
  }
  metas.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
  return metas
}

/** Once today's snapshot is in place, every older day is by definition complete. */
export async function markPastSnapshotsFinal(today, language = '') {
  const lang = normalizeLanguage(language)
  const metas = await listSnapshotMeta(lang)
  for (const meta of metas) {
    if (meta.date >= today || meta.final) continue
    const snapshot = await loadSnapshot(meta.date, lang)
    if (snapshot === null || snapshot.final === true) continue
    snapshot.final = true
    await saveSnapshot(snapshot)
  }
}

export async function saveReadme(record) {
  const file = readmeFile(record.full_name)
  await mkdir(join(file, '..'), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
  await writeFile(tmp, JSON.stringify(record, null, 2), 'utf8')
  await rename(tmp, file)
  return file
}

export async function loadReadme(fullName) {
  try {
    const record = JSON.parse(await readFile(readmeFile(fullName), 'utf8'))
    if (typeof record.full_name !== 'string') return null
    return record
  } catch {
    return null
  }
}
