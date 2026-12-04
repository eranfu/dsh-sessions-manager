import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createPendingMoveStore } from '../src/pending-moves.js'

const basic = { sessionId: 'alpha', targetPath: '/example', attempts: 0, queuedAt: 42 }
const v2row = { ...basic, requestId: 'one', phase: 'pending', nextAttemptAt: 43 }
async function fixture(t, text) {
  const dir = await mkdtemp(join(tmpdir(), 'pending-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const store = createPendingMoveStore({ dir }), file = store.indexPath
  if (text !== undefined) await writeFile(file, text)
  return { file, dir, store }
}
const identity = ({ sessionId, requestId }) => ({ sessionId, requestId })
for (const version of [1, 2]) test(`v${version}: read-only inspection; exact cancellation preserves the rest`, async (t) => {
  const first = version === 1 ? basic : v2row
  const second = { ...first, sessionId: 'beta', ...(version === 2 && { requestId: 'two' }), future: { nested: ['}]', { items: [] }] } }
  const raw = JSON.stringify({ schemaVersion: version, items: [first, second], future: 'sentinel' }, null, 2).replace('"sentinel"', '12345678912345678912345')
  const { store, file, dir } = await fixture(t, raw)
  const [a, b] = await store.list()
  assert.ok(a.requestId && a.phase === 'pending' && a.cancellable)
  assert.equal(a.requestId, (await createPendingMoveStore({ dir }).list())[0].requestId)
  assert.equal(b.future, undefined)
  assert.equal(await readFile(file, 'utf8'), raw)
  await assert.rejects(store.cancel({ ...identity(a), requestId: 'stale' }), { status: 409 })
  for (const body of [{ sessionIds: [a.sessionId] }, { ...identity(a), sessionIds: [a.sessionId] }, [identity(a)]]) {
    await assert.rejects(store.cancel(body), { status: 400 })
  }
  assert.equal(await readFile(file, 'utf8'), raw)
  assert.deepEqual(await Promise.all([store.cancel(identity(a)), store.cancel(a.sessionId, a.requestId)]), [1, 0])
  const rest = await readFile(file, 'utf8')
  assert.ok(rest.includes('12345678912345678912345'))
  assert.deepEqual(JSON.parse(rest).items, [second])
  assert.equal(JSON.parse(rest).schemaVersion, version)
  assert.deepEqual(await createPendingMoveStore({ dir }).list(), [b])
  assert.equal(await store.cancel(b.sessionId, b.requestId), 1)
  assert.deepEqual(await store.list(), [])
})

test('v1: replacement of a request invalidates its old id', async (t) => {
  const make = (row) => JSON.stringify({ schemaVersion: 1, items: [row] })
  const { store, file } = await fixture(t, make(basic))
  const [old] = await store.list()
  const replacement = make({ ...basic, targetPath: '/other' })
  await writeFile(file, replacement)
  await assert.rejects(store.cancel(identity(old)), { status: 409 })
  assert.equal(await readFile(file, 'utf8'), replacement)
})

test('v2: started requests stay visible and cannot be cancelled', async (t) => {
  for (const phase of ['executing', 'directory-committed']) {
    const text = JSON.stringify({ schemaVersion: 2, items: [{ ...v2row, phase }] })
    const { store, file } = await fixture(t, text)
    const [entry] = await store.list()
    assert.equal(entry.phase, phase); assert.equal(entry.cancellable, false)
    await assert.rejects(store.cancel(identity(entry)), { status: 409 })
    assert.equal(await readFile(file, 'utf8'), text)
  }
})

test('unknown or damaged documents are never normalized or overwritten', async (t) => {
  const { store, file } = await fixture(t)
  assert.deepEqual(await store.list(), [])
  for (const bad of [Buffer.from([0xff]), 'not JSON', '[]', '{"schemaVersion":3,"items":[]}',
    '{"schemaVersion":1,"items":[],"items":[]}', ...[
      [basic, basic], [basic, null], [{ ...basic, queuedAt: null }], [{ ...basic, attempts: -1 }],
    ].map(items => JSON.stringify({ schemaVersion: 1, items })), ...[
      { ...v2row, nextAttemptAt: null }, { ...v2row, requestId: '' }, { ...v2row, phase: 'unknown' },
    ].map(row => JSON.stringify({ schemaVersion: 2, items: [row] }))]) {
    await writeFile(file, bad)
    await assert.rejects(store.list(), { status: 409 })
    await assert.rejects(store.cancel(identity(v2row)), { status: 409 })
    assert.deepEqual(await readFile(file), Buffer.from(bad))
  }
  await unlink(file)
  await assert.rejects(store.list(), { status: 409 })
  await assert.rejects(store.cancel(identity(v2row)), { status: 409 })
})
