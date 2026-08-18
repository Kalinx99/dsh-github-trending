import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseTrendingHtml, trendingUrl } from '../lib/trending.js'

const here = dirname(fileURLToPath(import.meta.url))
const html = await readFile(join(here, 'fixtures', 'trending.html'), 'utf8')

test('trendingUrl builds plain and language-filtered URLs', () => {
  assert.equal(trendingUrl(), 'https://github.com/trending?since=daily')
  assert.equal(trendingUrl({ language: 'Python' }), 'https://github.com/trending/python?since=daily')
  assert.equal(trendingUrl({ language: 'all' }), 'https://github.com/trending?since=daily')
  assert.equal(trendingUrl({ since: 'weekly' }), 'https://github.com/trending?since=weekly')
})

test('parseTrendingHtml extracts repository rows from a real page fixture', () => {
  const rows = parseTrendingHtml(html)
  assert.ok(rows.length >= 10, `expected >= 10 rows, got ${rows.length}`)

  const first = rows[0]
  assert.equal(first.rank, 1)
  assert.match(first.full_name, /^[\w.-]+\/[\w.-]+$/)
  assert.equal(first.url, `https://github.com/${first.full_name}`)
  assert.ok(first.stars > 0, `stars parsed as ${first.stars}`)
  assert.ok(first.forks > 0, `forks parsed as ${first.forks}`)
  assert.ok(first.stars_today > 0, `stars_today parsed as ${first.stars_today}`)
  assert.ok(first.description.length > 0, 'description should be non-empty')
  assert.equal(first.language, 'Python')
})

test('parseTrendingHtml assigns sequential ranks and keeps order', () => {
  const rows = parseTrendingHtml(html)
  rows.forEach((row, index) => assert.equal(row.rank, index + 1))
})

test('garbage HTML yields an empty list instead of throwing', () => {
  assert.deepEqual(parseTrendingHtml('<html><body>nothing here</body></html>'), [])
})
