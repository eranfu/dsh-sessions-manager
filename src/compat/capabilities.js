// Capability matrix for the DSH SessionHandle persistence contract. Every
// user-visible action gets its own availability flag plus a Chinese reason, so
// the UI can disable buttons honestly and the host routes can refuse with a
// stable error.
//
// Supported floor: DSH 0.2. The pre-0.1.3 `readFrom` / `locate` persistence
// generation is no longer supported, so there is exactly one shape to probe:
// `persistence.open(id)`. A host that does not expose it is reported as
// unsupported rather than silently degraded.
//
// Guiding rule (2026-09-06 user decision, unchanged): the handle-era contract
// exposes NO delete, so physical purge goes through the guarded private-path
// derivation in src/handle-era-paths.js (backend root instance field → session
// directory structure → id ownership). Any derivation failure degrades to
// "unavailable" — the plugin never guesses a path.
//
// Guarded storage inspection does NOT imply a relocation contract. Changing the
// header cwd, the log location and workspace membership must be one supported
// host operation; no such operation exists on these public APIs, and a
// filesystem path proves neither ownership of the log nor a durable cwd change.
//
// Action vocabulary (canonical):
//   readInspection        read/list/stat the stored log (read-only)
//   archive               archive/unarchive via workspaceRegistry (a marking op)
//   softTrash             move a session into the plugin recycle bin (log stays put)
//   restoreIndexedSession restore a trashed session after verifying the
//                         underlying stored session still exists
//   physicalPurge         irreversibly delete the stored log (guarded fs rm)
//   relocateSession       move a session across workspaces (changes header cwd)
//
// Short aliases (read / trash / restoreTrash / purge / move) are the names the
// client and the routes use.

const UNSUPPORTED_REASON = '需要 DSH 0.2 或更高版本（会话句柄接口）'

function action(available, reason = null) {
  return { available: !!available, reason: available ? null : reason }
}

export function detectCapabilities({ persistence, workspaceRegistry }) {
  const handleApi = !!(persistence && typeof persistence.open === 'function')
  // root 必须直接读自后端实例字段（session-persistence-jsonl 的 `root`），
  // 拿不到整体降级——绝不猜路径。
  const handleEraRoot = !!(handleApi && persistence
    && typeof persistence.root === 'string' && persistence.root.length > 0)
  const canVerifyExistence = !!(handleApi
    || (persistence && typeof persistence.stat === 'function'))
  // 0.4 撤掉了 headers / sessionPaths / replaceHeaderIndex 这三个内部字段：
  // 归属改由 resolveBySession 查询、entity.attachSession 写入。两代归属模型
  // 并行识别，供归档/恢复/回收站删除路径选择对应原生 API。
  const legacyWorkspaceInternals = !!(workspaceRegistry
    && workspaceRegistry.headers && workspaceRegistry.sessionPaths
    && typeof workspaceRegistry.replaceHeaderIndex === 'function')
  const workspaceSample = (() => {
    try {
      if (!workspaceRegistry || typeof workspaceRegistry.list !== 'function') return null
      return workspaceRegistry.list()[0] || null
    } catch { return null }
  })()
  const byIdWorkspaceOwnership = !!(workspaceRegistry
    && typeof workspaceRegistry.get === 'function'
    && typeof workspaceRegistry.resolveBySession === 'function'
    && (!workspaceSample || typeof workspaceSample.attachSession === 'function'))

  const rootReason = '无法从当前 DSH 后端确认会话存储根目录，已停止该操作以保护数据安全'
  const matrix = {
    readInspection: action(handleApi, UNSUPPORTED_REASON),
    archive: action(!!(workspaceRegistry && typeof workspaceRegistry.archiveSession === 'function'), '当前 DSH 未提供归档接口'),
    softTrash: action(handleApi, handleApi ? '当前 DSH 无法读取会话，不能安全移入回收站' : UNSUPPORTED_REASON),
    // 恢复不无条件宣称可用：必须能校验底层会话仍存在，否则只会制造一条指向
    // 已消失日志的僵尸条目。
    restoreIndexedSession: action(canVerifyExistence, handleApi
      ? '当前 DSH 无法校验底层会话是否存在，不能安全恢复'
      : UNSUPPORTED_REASON),
    physicalPurge: action(
      handleApi && handleEraRoot && canVerifyExistence,
      !handleApi ? UNSUPPORTED_REASON : handleEraRoot
        ? '当前 DSH 版本尚未提供经过验证的安全永久删除能力；移入回收站不会释放磁盘空间'
        : '无法从当前 DSH 后端确认会话存储根目录，已停止物理删除以保护数据安全',
    ),
    // No atomic relocation exists on the public contracts, so this action is
    // permanently unavailable. It stays in the matrix (and in the client) as an
    // explicit, honest "no" rather than a hidden button.
    relocateSession: action(false, handleApi
      ? '当前 DSH 未提供可安全跨工作区的原生会话移动接口，不会移动或排队'
      : UNSUPPORTED_REASON),
  }
  matrix.read = matrix.readInspection
  matrix.trash = matrix.softTrash
  matrix.restoreTrash = matrix.restoreIndexedSession
  matrix.purge = matrix.physicalPurge
  matrix.move = matrix.relocateSession

  return {
    persistence: handleApi ? 'session-handle' : 'unsupported',
    // 'path' = 0.3 的 headers/sessionPaths 归属；'id' = 0.4 的 resolveBySession
    // 归属；null = 两代都没有，移动不可用。
    workspaceOwnership: byIdWorkspaceOwnership ? 'id' : legacyWorkspaceInternals ? 'path' : null,
    actions: matrix,
  }
}

export function requireCapability(capabilities, name) {
  const value = capabilities && capabilities.actions && capabilities.actions[name]
  if (value && value.available) return
  const error = new Error((value && value.reason) || `当前环境不支持 ${name}`)
  error.status = 409
  error.code = 'DSM_CAPABILITY_UNAVAILABLE'
  throw error
}