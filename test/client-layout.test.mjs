import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const client = await readFile(join(here, '..', 'lib', 'client.js'), 'utf8')

test('a dragged carousel card releases its bottom and right anchors', () => {
  assert.match(
    client,
    /const cardStyle = pos === null \? undefined : \{ left: pos\.left, top: pos\.top, right: "auto", bottom: "auto" \};/,
    'positioned cards must unset the default right/bottom anchors so auto height hugs the content',
  )
})

test('carousel content keeps equal top and bottom spacing', () => {
  assert.match(client, /\.dgt-item-inner\{padding:9px 10px;/)
  assert.doesNotMatch(client, /\.dgt-item-inner\{padding:9px 10px 0;/)
  assert.doesNotMatch(client, /\.dgt-item-stats\{[^}]*margin-bottom:-1px;/)
})

test('closed bubble opts into dragging and suppresses click after movement', () => {
  assert.match(client, /function dragStart\(event, allowInteractive = false\)/)
  assert.match(client, /!allowInteractive\s*&& target\.closest\("button, select, a, input"\)/)
  assert.match(client, /onPointerDown: \(event\) => dragStart\(event, true\)/)
  assert.match(
    client,
    /onClick: \(\) => \{\s*if \(draggedRef\.current\) \{ draggedRef\.current = false; return; \}\s*setView\("collapsed"\);\s*\}/,
  )
})
