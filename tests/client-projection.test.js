import assert from 'node:assert/strict'
import test from 'node:test'
import * as logic from '../src/client/logic.js'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

function contract(name) {
  assert.equal(typeof logic[name], 'function', `missing client contract: ${name}`)
  return logic[name]
}

test('opening a menu reads one exact session, and unknown never means unstarred', async () => {
  const readMenuStar = contract('readMenuStar')
  const calls = []
  for (const value of [true, false, undefined, 0]) {
    const result = await readMenuStar('selected', (path, body) => {
      calls.push([path, body]); return { sessionId: 'selected', starred: value }
    })
    assert.equal(result, typeof value === 'boolean' ? value : null)
  }
  assert.deepEqual(calls, Array.from({ length: 4 }, () => ['/archived-sessions/menu-state', { sessionId: 'selected' }]))
  assert.equal(await readMenuStar('selected', () => ({ sessionId: 'other', starred: false })), null)
  assert.equal(await readMenuStar('selected', () => { throw Error('unavailable') }), null)
  assert.equal(await readMenuStar(undefined, () => assert.fail()), null)
})

test('numeric disclosure preserves keyboard button, label and current target on row reuse', () => {
  const syncChildBadge = contract('syncChildBadge')
  let button = null, clicks = [], handler
  const attrs = new Map()
  const row = {
    querySelector: () => button,
    ownerDocument: { createElement(tag) { assert.equal(tag, 'button'); return {
      dataset: {}, getAttribute: k => attrs.get(k), setAttribute: (k, v) => attrs.set(k, v),
      addEventListener(k, fn) { assert.equal(k, 'click'); handler = fn }, remove() { button = null },
    } } },
    appendChild(b) { assert.equal(button, null); button = b },
  }
  const toggle = b => clicks.push(b.dataset.dsmParentId)
  syncChildBadge(row, 'first', 2, false, toggle)
  const original = button
  assert.equal(button.type, 'button'); assert.equal(button.textContent, '2')
  assert.equal(attrs.get('aria-expanded'), 'false'); assert.match(attrs.get('aria-label'), /展开.*2.*子代理/)
  syncChildBadge(row, 'next', 12, true, toggle)
  assert.equal(button, original); assert.equal(button.textContent, '12'); assert.equal(attrs.get('aria-expanded'), 'true')
  assert.match(button.title, /收起.*12.*子代理/); assert.equal(button.title, attrs.get('aria-label'))
  handler({ currentTarget: button, stopPropagation() {}, preventDefault() {} })
  assert.deepEqual(clicks, ['next'])
  syncChildBadge(row, 'next', 0, false, toggle)
  assert.equal(button, null)
})

test('refresh discards stale titles, dangling parent links and whole hidden subtrees', () => {
  const sidebarProjection = contract('sidebarProjection'), pruneTree = contract('pruneTree')
  const raw = { visibleSessionIds: ['parent', 'keep'], directoryComplete: false,
    titles: { parent: 'Parent', keep: 'Shown', gone: 'Old title' },
    lineage: { keep: { parentSession: 'gone' }, gone: { parentSession: 'parent' } } }
  const p = sidebarProjection(raw)
  assert.equal(p.complete, false); assert.equal(p.titles.has('gone'), false)
  assert.equal(p.lineage.has('gone'), false); assert.equal(p.lineage.get('keep').parentSession, null)
  const tree = [{ sessionId: 'gone', children: [{ sessionId: 'keep' }] }, { sessionId: 'keep', children: [{ sessionId: 'gone' }] }]
  assert.deepEqual(pruneTree(tree, p.visible), [{ sessionId: 'keep', parentSession: null, children: [] }])
  assert.throws(() => sidebarProjection({ titles: raw.titles }))
  assert.throws(() => sidebarProjection({ visibleSessionIds: [null] }))
  assert.deepEqual(pruneTree(tree, new Set()), [])
})

test('legacy cancel submits only the displayed pair once; zero, conflict and unknown are not success', async () => {
  const cancelQueueItem = contract('cancelQueueItem'), queueIdentity = contract('queueIdentity')
  const entry = { sessionId: 'selected', requestId: 'version-a', cancellable: true, targetPath: '/example' }
  const calls = []
  const post = result => (path, body) => { calls.push([path, body]); return result }
  for (const bad of [{ ...entry, cancellable: false }, { ...entry, requestId: null }, {}, null]) {
    assert.equal(queueIdentity(bad), null); await assert.rejects(cancelQueueItem(bad, post({})))
  }
  assert.equal(calls.length, 0)
  assert.equal(await cancelQueueItem(entry, post({ ok: true, removed: 1 })), true)
  assert.equal(await cancelQueueItem(entry, post({ ok: true, removed: 0 })), false)
  await assert.rejects(cancelQueueItem(entry, post({ ok: true })))
  let attempted = 0
  await assert.rejects(cancelQueueItem(entry, () => { ++attempted; throw Error('409') }))
  assert.equal(attempted, 1)
  assert.deepEqual(calls, Array.from({ length: 3 }, () => ['/archived-sessions/pending-moves/cancel', { sessionId: 'selected', requestId: 'version-a' }]))
})

// Load the shipped plugin exactly as the module loader would. No compiler,
// React install, real browser or HTTP endpoint is needed for menu resolution.
function clientFixture(fetch) {
  const menus = new Map(), intervals = [], timers = []
  let entry
  const window = { __ModuleLoader__: { load: ({ factory }) => { entry = factory(() => ({})) } }, addEventListener() {} }
  const document = { head: { appendChild() {} }, body: {}, createElement: () => ({dataset:{}}),
    querySelector: () => null, querySelectorAll: () => [], addEventListener() {} }
  runInNewContext(readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8'), {
    window, document, fetch, MutationObserver: class { observe() {} disconnect() {} },
    setInterval: (fn, delay) => intervals.push({ fn, delay }), clearInterval() {},
    setTimeout: (fn, delay) => timers.push({ fn, delay }), clearTimeout() {},
    requestAnimationFrame: () => 1, cancelAnimationFrame() {},
  })
  entry.apply({ effect: fn => fn(), slots: { inject() {} },
    get: key => key === 'contextMenus' ? { register: menu => menus.set(menu.id, menu) } : null })
  return { menus, timers, intervals }
}
const response = body => ({ ok: true, json: async () => body })
const flush = () => new Promise(resolve => setImmediate(resolve))
test('registered menu reads only on open, never mutates for an unknown target', async () => {
  const paths = []
  const { menus } = clientFixture(async (path, init) => {
    paths.push(path)
    const { sessionId } = JSON.parse(init.body)
    return response(sessionId === 'known' ? { sessionId, starred: true } : {})
  })
  await flush()
  assert.ok(!paths.some(p => /\/(menu-state|sessions|workspaces)$/.test(p)), 'do not prefetch per-menu or directory data')
  paths.length = 0
  const resolve = menus.get('dsm.star').resolve
  const [known] = await resolve({ sessionId: 'known' }); assert.equal(known.label, '取消收藏')
  const [unknown] = await resolve({ sessionId: 'missing' }); assert.equal(unknown.disabled, true); assert.equal(unknown.run, undefined)
  assert.deepEqual(paths, ['/archived-sessions/menu-state', '/archived-sessions/menu-state'])
  assert.equal(menus.has('dsm.move-session'), false)
})
test('a failed refresh revokes plugin actions; an older response cannot restore them', async () => {
  const requests = []
  const { menus, timers, intervals } = clientFixture(path => path.endsWith('/sidebar-state')
    ? new Promise((resolve, reject) => requests.push({ resolve, reject })) : Promise.resolve(response({})))
  const snapshot = { visibleSessionIds: ['shown'], titles: { shown: 'Current' }, directoryComplete: false }
  assert.equal(requests.length, 1, 'sidebar requests its projection on mount')
  requests.shift().resolve(response(snapshot)); await flush()
  const actions = () => menus.get('dsm.mark-unread').resolve({ sessionId: 'shown' })
  assert.equal((await actions()).length, 1)
  // The cold-start refresh overlaps a regular sidebar poll.
  timers.find(t => t.delay === 1500).fn()
  for (let n = 0; n < 8; n++) intervals.find(t => t.delay === 4000).fn()
  assert.equal(requests.length, 2)
  requests[1].reject(Error('unavailable')); await flush()
  assert.equal((await actions()).length, 0, 'failed directory cannot authorize unread actions')
  requests[0].resolve(response(snapshot)); await flush()
  assert.equal((await actions()).length, 0, 'late older response cannot re-authorize a row')
})
