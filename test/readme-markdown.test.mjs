import { test } from 'node:test'
import assert from 'node:assert/strict'

const fakeReact = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  useState: () => [null, () => {}],
  useEffect: () => {},
  useRef: () => ({ current: null }),
}
let clientExports
const previousWindow = globalThis.window
globalThis.window = {
  __ModuleLoader__: {
    load(spec) {
      clientExports = spec.factory((name) => {
        assert.equal(name, 'react')
        return fakeReact
      })
    },
  },
}
await import(`../lib/client.js?readme-test=${Date.now()}`)
globalThis.window = previousWindow

const { parseReadmeMarkdown } = clientExports

test('README parser recognizes common block markdown', () => {
  const blocks = parseReadmeMarkdown([
    '# Project',
    '',
    'A **small** summary.',
    '',
    '- first',
    '- second',
    '',
    '> note',
    '',
    '```js',
    'console.log("ok")',
    '```',
  ].join('\n'))

  assert.deepEqual(blocks, [
    { type: 'heading', level: 1, text: 'Project' },
    { type: 'paragraph', text: 'A **small** summary.' },
    { type: 'list', items: ['first', 'second'] },
    { type: 'quote', text: 'note' },
    { type: 'code', language: 'js', text: 'console.log("ok")' },
  ])
})

test('README parser strips unknown tags while preserving their text', () => {
  assert.deepEqual(parseReadmeMarkdown('<custom-tag>visible text</custom-tag>'), [
    { type: 'paragraph', text: 'visible text' },
  ])
})

test('README HTML normalizer converts common tags and removes unsupported markup', () => {
  const { normalizeReadmeHtml } = clientExports
  const normalized = normalizeReadmeHtml([
    '<div align="center"><h2>Project</h2>',
    '<p>Hello <strong>world</strong><br><a href="https://example.com/docs">Docs</a></p>',
    '<table><tr><td>One</td><td>Two</td></tr></table>',
    '<picture><img src="hero.png" alt="Hero"></picture>',
    '<script>alert(1)</script><custom-tag>kept text</custom-tag></div>',
  ].join(''))

  assert.match(normalized, /^## Project/m)
  assert.match(normalized, /Hello \*\*world\*\*/)
  assert.match(normalized, /\[Docs\]\(https:\/\/example\.com\/docs\)/)
  assert.match(normalized, /One\s*\|\s*Two/)
  assert.match(normalized, /kept text/)
  assert.doesNotMatch(normalized, /<\/?[A-Za-z]/)
  assert.doesNotMatch(normalized, /alert\(1\)|Hero/)
})

test('README HTML normalizer rejects active and non-http links', () => {
  const { normalizeReadmeHtml } = clientExports
  const normalized = normalizeReadmeHtml('<a href="javascript:alert(1)">bad</a> <a href="https://safe.example">safe</a>')
  assert.equal(normalized.trim(), 'bad [safe](https://safe.example)')
})
