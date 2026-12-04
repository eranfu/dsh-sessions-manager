// Historical move journals can explain what was requested, not authorize a replay.
// Keep listing side-effect free. Only an exact cancellation of a pending request
// can remove a row; do not migrate the document to this reader's schema.
import { createHash, randomUUID } from 'node:crypto'
import { readFile, writeFile, rename, unlink, open } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const DEFAULT_DIR = process.env.DSH_SESSIONS_MANAGER_PENDING_DIR
  || process.env.DSH_SESSIONS_MANAGER_STAR_DIR || join(homedir(), '.dsh', 'sessions-manager')
const textValue = (v) => typeof v === 'string' && v.trim().length > 0
const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const conflict = (message = '移动队列格式无法确认，已保留原文件') => Object.assign(new Error(message), { status: 409 })

// JSON.parse validates syntax; these offsets let us cut one row without
// re-encoding unrelated data (including future numbers outside JS precision).
function itemRanges(text) {
  const stack = [], ranges = []
  let itemsNext = false
  for (const token of text.matchAll(/("(?:[^"\\]|\\.)*")(\s*:)?|[{}\[\]]/g)) {
    const s = token[0], at = token.index, parent = stack.at(-1)
    if (token[1]) {
      if (parent?.keys && token[2]) {
        const key = JSON.parse(token[1])
        if (parent.keys.has(key)) throw conflict()
        parent.keys.add(key)
        itemsNext = stack.length === 1 && key === 'items'
      }
    } else if (s === '[' || s === '{') {
      stack.push({ keys: s === '{' ? new Set() : null, items: itemsNext && s === '[', at })
      itemsNext = false
    } else {
      const frame = stack.pop()
      if (stack.at(-1)?.items) ranges.push([frame.at, at + 1])
    }
  }
  return ranges
}

function decode(bytes) {
  let text, doc
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    doc = JSON.parse(text)
  } catch { throw conflict() }
  if (!object(doc) || ![1, 2].includes(doc.schemaVersion) || !Array.isArray(doc.items)) throw conflict()
  const ranges = itemRanges(text), seen = new Set()
  if (ranges.length !== doc.items.length) throw conflict()
  const items = doc.items.map((row, i) => {
    if (!object(row)) throw conflict()
    const { sessionId, targetPath, queuedAt, attempts } = row
    if (!textValue(sessionId) || seen.has(sessionId) || !textValue(targetPath) || !Number.isFinite(queuedAt)
        || !Number.isSafeInteger(attempts) || attempts < 0) throw conflict()
    seen.add(sessionId)
    const basic = { sessionId, targetPath, queuedAt, attempts }
    if (doc.schemaVersion === 1) {
      if ('requestId' in row || 'phase' in row) throw conflict()
      const requestId = 'v1-' + createHash('sha256').update(text.slice(...ranges[i])).digest('hex')
      return { ...basic, requestId, phase: 'pending', cancellable: true }
    }
    const { requestId, phase, nextAttemptAt } = row
    if (!textValue(requestId) || !Number.isFinite(nextAttemptAt) || !['pending', 'executing', 'directory-committed'].includes(phase)) throw conflict()
    return { ...basic, requestId, phase, nextAttemptAt, cancellable: phase === 'pending' }
  })
  return { text, ranges, items }
}

export function createPendingMoveStore(options = {}) {
  const dir = options.dir || DEFAULT_DIR, indexPath = options.indexPath || join(dir, 'pending-moves.json')
  let observedFile = false
  async function read() {
    let bytes
    try { bytes = await readFile(indexPath) } catch (e) {
      if (e.code !== 'ENOENT') throw e
      if (observedFile) throw conflict('已读取的移动队列文件现已丢失')
      return { items: [] }
    }
    observedFile = true
    return decode(bytes)
  }

  let lastCancellation = Promise.resolve()
  async function cancel(input, id) {
    const body = typeof input === 'string' ? { sessionId: input, requestId: id } : input
    if (!object(body) || !textValue(body.sessionId) || !textValue(body.requestId)
        || (typeof input !== 'string' && id !== undefined)
        || Object.keys(body).some((key) => !['sessionId', 'requestId', 'phase', 'targetPath', 'queuedAt', 'attempts', 'nextAttemptAt', 'cancellable'].includes(key))) {
      throw Object.assign(new Error('请指定单个 sessionId 和 requestId'), { status: 400 })
    }
    const key = { sessionId: body.sessionId, requestId: body.requestId }
    const result = lastCancellation.then(() => cancelExact(key))
    // File locks serialize different writers, but do not guarantee arrival order.
    // Preserve this store's call order, even when an earlier request is rejected.
    lastCancellation = result.catch(() => {})
    return result
  }

  async function cancelExact(body) {
    // Do not create even a directory for an absent journal. Re-read under the
    // same-file writer lock so two stores/processes cannot remove the row twice.
    if (!(await read()).items.some((row) => row.sessionId === body.sessionId)) return 0
    const lock = indexPath + '.cancel.lock', until = Date.now() + 2000
    let handle
    while (!handle) {
      try { handle = await open(lock, 'wx', 0o600) } catch (e) {
        if (e.code !== 'EEXIST') throw e
        if (Date.now() >= until) throw conflict('移动队列正在被修改，未取消请求')
        await delay(10)
      }
    }
    try {
      const { text, items, ranges } = await read()
      const i = items.findIndex((row) => row.sessionId === body.sessionId)
      if (i < 0) return 0
      if (items[i].requestId !== body.requestId || !items[i].cancellable) throw conflict('请求已更改或已开始，不能取消')
      const start = i > 0 ? ranges[i - 1][1] : ranges[i][0]
      const end = i === 0 && ranges.length > 1 ? ranges[1][0] : ranges[i][1]
      const tmp = `${indexPath}.${randomUUID()}.tmp`
      try {
        await writeFile(tmp, text.slice(0, start) + text.slice(end), { flag: 'wx', mode: 0o600 })
        await rename(tmp, indexPath)
      } finally { await unlink(tmp).catch((e) => { if (e.code !== 'ENOENT') throw e }) }
      return 1
    } finally {
      try { await handle.close() } finally { await unlink(lock) }
    }
  }
  return { dir, indexPath, list: async () => (await read()).items, cancel }
}
