import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'

let root, apply
before(async () => {
  root = await mkdtemp(join(tmpdir(), 'session-directory-'))
  for (const name of ['TRASH', 'STAR', 'PENDING']) process.env[`DSH_SESSIONS_MANAGER_${name}_DIR`] = join(root, name)
  await mkdir(join(root, 'STAR'))
  ;({ apply } = await import('../src/index.js'))
})
after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))

function nativeFixture(get = () => null) {
  const snapshots = [ ['root'], ['worker', 'root'], ['nested', 'worker'], ['visible'], ['offline'], ['gone', null, '/old'] ].map(([id, parentSession, cwd = '/source']) => ({
    revision: id, sizeBytes: 20000, header: { id, cwd, parentSession, origin: parentSession ? 'subagent' : undefined },
  }))
  const routes = new Map(), stats = [], writes = [], projected = []
  let lists = 0
  const w = { archivedSessionIds: [], list: () => [ { id: 'a', path: '/source', title: 'Source', sessionIds: ['root', 'worker', 'nested'] },
    { id: 'b', path: '/target', title: 'Target', sessionIds: ['visible'] } ],
    archiveSession: async id => { writes.push(['archive', id]); w.archivedSessionIds = [...w.archivedSessionIds, id] },
    unarchiveSession: async id => { writes.push(['restore', id]); w.archivedSessionIds = w.archivedSessionIds.filter(x => x !== id) },
  }
  let start, finish
  const started = new Promise(resolve => { start = resolve }), barrier = new Promise(resolve => { finish = resolve })
  apply({ workspaceRegistry: w, get, effect: fn => fn(),
    storageDomain: { get() { throw new Error('native archive must not access legacy storage') } },
    webServer: { register(route) { routes.set(route.path, route.handler); return () => {} } },
    sessionPersistence: { async list() { lists++; return snapshots }, async stat(id) { stats.push(id); return snapshots.find(s => s.header.id === id) } },
    sessionQuery: { async readTitleSnapshots(ids) { projected.push(...ids); start(); await barrier; return ids.map(id => ({ title: { title: 'title:' + id } })) } },
  })
  const call = async (name, body = {}) => {
    let status, value
    await routes.get('/archived-sessions/' + name)(Readable.from([Buffer.from(JSON.stringify(body))]), {
      writeHead(code) { status = code }, end(data) { value = JSON.parse(data) },
    }); return { status, value }
  }
  return { w, call, stats, projected, lists: () => lists, writes, started, finish }
}

test('membership overrides historical cwd; unknown archive is not success or a full scan', async () => {
  const f = nativeFixture(); f.finish()
  const before = await f.call('sessions', { includeArchived: true })
  const byId = Object.fromEntries(before.value.items.map(s => [s.sessionId, s]))
  assert.equal(byId.visible.workspacePath, '/target'); assert.equal(byId.offline.workspacePath, null)
  assert.equal(byId.gone.workspaceGone, true); assert.equal(byId.gone.workspacePath, '/old')
  f.w.archivedSessionIds = ['root']
  const list = await f.call('sidebar-state')
  assert.equal(list.status, 200); assert.equal(list.value.directoryComplete, false)
  assert.deepEqual(list.value.visibleSessionIds, ['visible']); assert.ok(!f.stats.includes('root'))
  assert.equal(f.lists(), 1, 'only the explicit history read may enumerate')
  assert.equal((await f.call('lineage-tree', { sessionId: 'root' })).status, 404)
  f.w.archivedSessionIds = undefined
  assert.equal((await f.call('sessions')).status, 500); assert.equal(f.lists(), 1)
  f.w.archivedSessionIds = []
  assert.equal((await f.call('archive', { sessionId: 'root' })).status, 200)
  assert.equal((await f.call('restore', { sessionId: 'root' })).status, 200)
  assert.deepEqual(f.writes, [['archive', 'root'], ['restore', 'root']])
})

test('an archive during title projection discards in-flight data and prunes the whole branch', async () => {
  const f = nativeFixture()
  await f.call('sidebar-state'); await Promise.race([f.started, delay(1000).then(() => { throw new Error('projection did not start') })])
  try {
    f.w.archivedSessionIds = ['root']
    const after = await f.call('sidebar-state')
    assert.equal(after.value.directoryComplete, false); assert.ok(after.value.visibleSessionIds.includes('offline'))
    assert.ok(!after.value.visibleSessionIds.includes('nested')); assert.ok(!after.value.visibleSessionIds.includes('worker'))
    assert.ok(!f.stats.some(id => ['root', 'worker', 'nested'].includes(id)), 'known blocked headers are not observed')
  } finally { f.finish() }
  await delay(150)
  const after = await f.call('sidebar-state')
  for (const id of ['root', 'worker', 'nested']) assert.equal(after.value.titles[id], undefined)
  const index = JSON.parse(await readFile(join(root, 'TRASH/title-index.json'), 'utf8'))
  for (const id of ['root', 'worker', 'nested']) assert.equal(index.entries[id], undefined)
})

test('menu uses only the named session; invalid input and a corrupt star index are not false stars', async () => {
  const f = nativeFixture(); f.finish()
  const e = await f.call('menu-state', { sessionId: 'offline' })
  assert.equal(e.status, 200); assert.equal(e.value.starred, false)
  await f.call('star/set', { sessionId: 'offline', starred: true })
  assert.equal((await f.call('menu-state', { sessionId: 'offline' })).value.starred, true)
  assert.equal((await f.call('menu-state')).status, 400)
  await writeFile(join(root, 'STAR/star.json'), '{')
  assert.equal((await f.call('menu-state', { sessionId: 'offline' })).status, 500)
  assert.equal(f.lists(), 0); assert.deepEqual(f.stats, []); assert.deepEqual(f.projected, [])
})

test('confirmed source covers unassigned offline sessions without a global archive, persistence list or stat', async () => {
  // Source excludes the archived root, its child and its grandchild. Their
  // persisted headers still exist in the underlying fixture: that is not a
  // reason for the ordinary consumer to load them again.
  const rows = [{ header: { id: 'visible', cwd: '/source' } }, { header: { id: 'offline' } },
    { header: { id: 'visible-child', parentSession: 'offline', origin: 'subagent' } }]
  const provider = { contract: 'visible-session-directory/v1', capture: () => ({ rows, confirm() {} }) }
  let bound = provider
  const f = nativeFixture(name => name === 'visibleSessionDirectory' ? bound : null)
  Object.defineProperty(f.w, 'archivedSessionIds', { get() { throw Error('must not consult a global archive for a visible snapshot') } })
  const side = await f.call('sidebar-state')
  assert.equal(side.status, 200); assert.equal(side.value.directoryComplete, true)
  assert.deepEqual(side.value.visibleSessionIds, ['visible', 'offline', 'visible-child'])
  const panel = await f.call('sessions')
  assert.equal(panel.status, 200); assert.equal(panel.value.directoryComplete, true)
  assert.deepEqual(panel.value.items.map(x => x.sessionId), side.value.visibleSessionIds)
  assert.equal(panel.value.items[0].workspacePath, '/target'); assert.equal(panel.value.items[1].hasWorkspace, false)
  const tree = await f.call('lineage-tree', { sessionId: 'offline' })
  assert.equal(tree.status, 200); assert.deepEqual(tree.value.nodes.map(x => x.sessionId), ['visible-child'])
  assert.equal((await f.call('lineage-tree', { sessionId: 'root' })).status, 404)
  bound = null
  assert.equal((await f.call('sidebar-state')).status, 500)
  assert.equal(f.lists(), 0); assert.deepEqual(f.stats, []); assert.deepEqual(f.projected, [])
})

test('an asynchronous boundary cannot publish a frame after its source changes or unbinds', async () => {
  for (const mode of ['changed', 'replaced', 'unbound', 'duplicate', 'unavailable']) {
    let valid = true, bound
    const row = { header: { id: 'old' } }
    const provider = { contract: 'visible-session-directory/v1', capture() {
      if (mode === 'unavailable') throw Error('source unavailable')
      queueMicrotask(() => {
        if (mode === 'changed') valid = false
        if (mode === 'replaced') bound = { ...provider }
        if (mode === 'unbound') bound = null
      })
      return { rows: mode === 'duplicate' ? [row, row] : [row], confirm() { if (!valid) throw Error('stale') } }
    } }; bound = provider
    const f = nativeFixture(name => name === 'visibleSessionDirectory' ? bound : null)
    const r = await f.call('sidebar-state')
    assert.notEqual(r.status, 200, mode); assert.equal(r.value.visibleSessionIds, undefined, mode)
    assert.equal(f.lists(), 0, mode); assert.deepEqual(f.stats, [], mode); assert.deepEqual(f.projected, [], mode)
  }
})
