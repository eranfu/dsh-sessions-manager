import assert from 'node:assert/strict'
import test from 'node:test'
import { Readable } from 'node:stream'
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

// Exercise the public routes on a synthetic journal. Even a registry exposing
// historical implementation details must not trigger a host write or replay.
test('move routes refuse before dispatch; queue inspection and cancellation survive restart', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'move-routes-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  process.env.DSH_SESSIONS_MANAGER_TRASH_DIR = join(dir, 'trash')
  process.env.DSH_SESSIONS_MANAGER_STAR_DIR = join(dir, 'state')
  process.env.DSH_SESSIONS_MANAGER_PENDING_DIR = join(dir, 'queue')
  await mkdir(process.env.DSH_SESSIONS_MANAGER_PENDING_DIR)
  const targetPath = join(dir, 'absent'), journal = join(process.env.DSH_SESSIONS_MANAGER_PENDING_DIR, 'pending-moves.json')
  const pending = { sessionId: 'pending', requestId: 'first', targetPath, queuedAt: 1, nextAttemptAt: 2, attempts: 0, phase: 'pending' }
  const partial = { ...pending, sessionId: 'partial', requestId: 'second', phase: 'directory-committed', extra: { keep: true } }
  const raw = JSON.stringify({ schemaVersion: 2, items: [pending, partial], extension: 'keep' })
  await writeFile(journal, raw)
  const { apply } = await import('../src/index.js')
  let sideEffects = 0
  const unexpected = () => { ++sideEffects; throw Error('unexpected host operation') }
  const timeout = t.mock.method(globalThis, 'setTimeout'), interval = t.mock.method(globalThis, 'setInterval')
  function boot() {
    const routes = new Map(), cleanup = [], events = new Map()
    apply({
      workspaceRegistry: { create: unexpected, list: () => [], headers: new Map(), sessionPaths: new Map(), replaceHeaderIndex: unexpected },
      sessionPersistence: { root: dir, open: unexpected, list: unexpected, create: unexpected, stat: unexpected },
      sessionQuery: {}, storageDomain: { get: () => ({ global: { get: () => ({ archivedSessionIds: [] }) } }) },
      get: () => undefined,
      webServer: { register(route) { routes.set(route.path, route.handler); return () => routes.delete(route.path) } },
      on(name, listener) { events.set(name, listener); return () => events.delete(name) },
      effect(fn) { const dispose = fn(); if (typeof dispose === 'function') cleanup.push(dispose) },
    })
    assert.equal(events.has('session/disposed'), false)
    return {
      dispose() { for (const fn of cleanup) fn() },
      async call(suffix, body, unreadable = false) {
        const req = unreadable ? { [Symbol.asyncIterator]: unexpected } : Readable.from([Buffer.from(JSON.stringify(body || {}))])
        let status, json
        await routes.get('/archived-sessions/' + suffix)(req, { writeHead(code) { status = code }, end(text) { json = JSON.parse(text) } })
        return { status, json }
      },
    }
  }
  const host = boot()
  for (const route of ['move', 'move-many']) {
    const { status, json } = await host.call(route, null, true)
    assert.equal(status, 409); assert.equal(json.code, 'DSM_CAPABILITY_UNAVAILABLE')
  }
  await assert.rejects(stat(targetPath), { code: 'ENOENT' })
  const queue = 'pending-moves', cancel = queue + '/cancel'
  const rows = (await host.call(queue)).json.items
  assert.equal(rows.length, 2)
  assert.equal((await host.call(cancel, { sessionIds: ['pending'] })).status, 400)
  assert.equal((await host.call(cancel, { sessionId: 'pending', requestId: 'stale' })).status, 409)
  assert.equal((await host.call(cancel, { sessionId: 'partial', requestId: 'second' })).status, 409)
  assert.equal(await readFile(journal, 'utf8'), raw)
  const results = await Promise.all([0, 1].map(() => host.call(cancel, rows[0])))
  assert.deepEqual(results.map(r => r.status), [200, 200]); assert.deepEqual(results.map(r => r.json.removed), [1, 0])
  host.dispose()
  const rest = boot()
  assert.deepEqual((await rest.call(queue)).json.items.map(r => r.sessionId), ['partial'])
  rest.dispose()
  assert.equal(timeout.mock.calls.filter(({ arguments: args }) => [0, 1000, 3000, 6000, 12000, 30000].includes(args[1])).length, 0)
  assert.equal(interval.mock.callCount(), 0)
  assert.equal(sideEffects, 0)
  assert.deepEqual(JSON.parse(await readFile(journal, 'utf8')), { schemaVersion: 2, items: [partial], extension: 'keep' })
})
