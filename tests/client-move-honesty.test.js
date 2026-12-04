import { readFileSync } from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'

const client = readFileSync(new URL('../src/client/index.jsx', import.meta.url), 'utf8')

test('no plugin move commands, drag interception or auto-scroll', () => {
  assert.doesNotMatch(client, /\/archived-sessions\/move|dsm\.move-session|addEventListener\(['"](?:drag\w*|drop)['"]|setAttribute\(['"]draggable/)
  assert.match(client, /cancelQueuedMove\(q\)/)
})
