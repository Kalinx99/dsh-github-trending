import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = await mkdtemp(join(tmpdir(), 'dgt-store-'))
process.env.DSH_HOME = root

const {
  saveSnapshot,
  loadSnapshot,
  listSnapshotMeta,
  markPastSnapshotsFinal,
  normalizeLanguage,
  saveReadme,
  loadReadme,
} = await import('../lib/store.js')

test('normalizeLanguage maps empty to all and lowercases', () => {
  assert.equal(normalizeLanguage(''), 'all')
  assert.equal(normalizeLanguage(' Python '), 'python')
})

test('snapshot roundtrip and meta listing', async () => {
  await saveSnapshot({ date: '2025-08-16', language: 'all', final: false, fetchedAt: '2025-08-16T12:00:00Z', items: [{ rank: 1 }] })
  await saveSnapshot({ date: '2025-08-17', language: 'all', final: false, fetchedAt: '2025-08-17T12:00:00Z', items: [{ rank: 1 }, { rank: 2 }] })

  const meta = await listSnapshotMeta('all')
  assert.deepEqual(meta.map((m) => m.date), ['2025-08-17', '2025-08-16'])
  assert.equal(meta[0].count, 2)

  const snapshot = await loadSnapshot('2025-08-17')
  assert.equal(snapshot.items.length, 2)
  assert.equal(snapshot.final, false)
})

test('markPastSnapshotsFinal seals every day older than today', async () => {
  await markPastSnapshotsFinal('2025-08-17', 'all')
  const older = await loadSnapshot('2025-08-16')
  const current = await loadSnapshot('2025-08-17')
  assert.equal(older.final, true)
  assert.equal(current.final, false)
})

test('missing snapshot loads as null', async () => {
  assert.equal(await loadSnapshot('1999-01-01'), null)
})

test('readme cache roundtrip', async () => {
  await saveReadme({ full_name: 'owner/repo', url: 'https://example.invalid/x', text: 'hello', truncated: false, fetchedAt: new Date().toISOString() })
  const record = await loadReadme('owner/repo')
  assert.equal(record.text, 'hello')
  assert.equal(await loadReadme('nope/nope'), null)
})
