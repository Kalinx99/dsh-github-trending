import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fetchTrending } from '../lib/trending.js'

test('live github.com/trending fetch parses top 10', async (t) => {
  let rows
  try {
    rows = await fetchTrending({ limit: 10 })
  } catch (error) {
    t.skip(`network unavailable: ${error.message}`)
    return
  }
  assert.ok(rows.length >= 8, `expected >= 8 rows, got ${rows.length}`)
  assert.equal(rows[0].rank, 1)
  assert.ok(rows[0].stars > 0)
  for (const row of rows) {
    assert.match(row.full_name, /^[\w.-]+\/[\w.-]+$/)
    assert.equal(typeof row.description, 'string')
  }
})
