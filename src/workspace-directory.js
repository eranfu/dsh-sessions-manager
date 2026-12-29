// DSH 0.2/0.3 expose workspace.path directly; DSH 0.4 stores directories in
// registry.environments and exposes entity.defaultEnvironmentId instead.
export function workspaceMainDirectory(registry, workspace) {
  if (!workspace) return null
  if (typeof workspace.path === 'string' && workspace.path) return workspace.path
  if (workspace.defaultEnvironmentId && registry?.environments && typeof registry.environments.mainDirectory === 'function') {
    try {
      const dir = registry.environments.mainDirectory(workspace.defaultEnvironmentId)
      if (typeof dir === 'string' && dir) return dir
    } catch {}
  }
  return null
}

// Workspace membership and a session's immutable creation directory are different
// facts. The registry owns membership; a missing historical workspace is a hint,
// never grounds to attach an unassigned session to a same-path workspace.
// [Breach eranfu 2026-12-29 +08:00] DSH 0.4 起工作区实体不再携带 path 与静态 sessionIds，
// 归属改由 registry.resolveBySession(id) 查询，且允许多个工作区共用同一主目录。
// 若仍按 cwd 是否命中现有工作区目录推断 workspaceGone，0.4 下无归属会话会被误标成「工作区已删」；
// 因此在 0.4 注册表上优先通过 resolveBySession 取归属并输出 workspaceId，无归属时保持 workspaceGone=false。
export function workspaceAccount(registry) {
  const hasEnvRegistry = !!(registry
    && registry.environments
    && typeof registry.environments.mainDirectory === 'function'
    && typeof registry.resolveBySession === 'function')
  const paths = new Set(), owners = new Map()
  for (const workspace of registry.list()) {
    const dir = workspaceMainDirectory(registry, workspace)
    if (dir) paths.add(dir)
    for (const id of workspace.sessionIds || []) owners.set(String(id), workspace)
  }
  return {
    owners,
    describe(id, cwd) {
      let owner = owners.get(id)
      if (!owner && hasEnvRegistry) {
        try { owner = registry.resolveBySession(String(id)) || undefined } catch {}
      }
      const ownerPath = workspaceMainDirectory(registry, owner)
      const gone = !hasEnvRegistry && !owner && !!cwd && !paths.has(cwd)
      return {
        workspacePath: ownerPath ?? (gone ? cwd : null),
        workspaceId: owner && owner.id != null ? String(owner.id) : null,
        workspaceTitle: owner?.title || null,
        workspaceGone: gone,
        hasWorkspace: !!owner || gone,
      }
    },
  }
}

// [Breach eranfu 2026-12-29 +08:00] 切换到「已归档」视图时，后端枚举全量磁盘日志，但 DSH 归档父会话时
// 只把父会话 ID 追加进 archivedSessionIds，不会逐个写入其派生的数百个子代理或分支后代。
// 旧逻辑既把 archivedSessionIds 转成无序 Set 丢掉了归档先后顺序，又只按自身 ID 判归档，
// 导致早期创建但刚归档的会话沉底，且已归档父会话的几百个子代理全部被误判为「活动」会话。
// 这里保留 archivedSessionIds 尾部追加的顺序索引（越晚归档下标越大），并沿非 rewind 的 parentSession
// 祖先链传播归档状态与最新归档序号；rewind（撤回重发）会话的 parentSession 指向已归档的旧会话，
// 按官方语义属于替代它的独立活动会话，上溯到 rewind 节点即停止继承。
export function resolveArchiveAncestry(ids, headerOf, archivedSessionIds) {
  const orderById = new Map()
  const list = Array.isArray(archivedSessionIds) ? archivedSessionIds : []
  for (let i = 0; i < list.length; i++) {
    orderById.set(String(list[i]), i)
  }
  const memo = new Map()
  function evaluate(startId) {
    const rootKey = String(startId)
    if (memo.has(rootKey)) return memo.get(rootKey)
    if (orderById.has(rootKey)) {
      const direct = {
        archived: true,
        directlyArchived: true,
        archivedOrder: orderById.get(rootKey),
      }
      memo.set(rootKey, direct)
      return direct
    }
    let inheritedOrder = -1
    const seen = new Set()
    let cursor = rootKey
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor)
      if (orderById.has(cursor)) {
        inheritedOrder = orderById.get(cursor)
        break
      }
      const header = headerOf(cursor)
      if (!header || header.origin === 'rewind') break
      cursor = header.parentSession != null ? String(header.parentSession) : null
    }
    const result = {
      archived: inheritedOrder >= 0,
      directlyArchived: false,
      archivedOrder: inheritedOrder >= 0 ? inheritedOrder : null,
    }
    memo.set(rootKey, result)
    return result
  }
  const out = new Map()
  for (const id of ids || []) out.set(String(id), evaluate(id))
  return out
}

// With a nonempty archive, rc.5 has no complete archive-filtered directory.
// Start with accounted ids rather than asking persistence for every snapshot.
// Only header observations are needed to check ancestry; no log is opened.
export async function sessionDirectory({ archived, account, persistence, live, history = false, knownParents = new Map() }) {
  const observations = new Map()
  async function observe(id) {
    if (!observations.has(id)) {
      let e = await persistence.statSession(id)
      if (!e) {
        const s = live?.get?.(id)
        if (s?.header) e = { id, header: s.header }
      }
      if (e && e.id !== id) throw new Error('Unexpected session header identity')
      observations.set(id, e)
    }
    return observations.get(id)
  }
  if (history || !archived.size) {
    for (const e of await persistence.listEntries()) observations.set(e.id, e)
    for (const s of live?.list?.() || []) {
      const id = String(s.id)
      observations.set(id, { ...(observations.get(id) || { id, header: s.header || { id } }), live: true })
    }
    return { entries: [...observations.values()], directoryComplete: true }
  }
  const entries = [], allowed = new Map(), blocked = new Map()
  // A previous parent link can rule a candidate out early, never admit it:
  // a purged id might have been reused with a different parent.
  function previouslyBlocked(id) {
    const path = new Set()
    let cursor = id
    while (cursor && !blocked.has(cursor) && !archived.has(cursor) && knownParents.has(cursor) && !path.has(cursor)) {
      path.add(cursor)
      cursor = knownParents.get(cursor)
    }
    const deny = archived.has(cursor) || blocked.get(cursor) === true || path.has(cursor)
    for (const seen of path) blocked.set(seen, deny)
    return deny
  }
  async function visible(id) {
    const trail = new Set()
    let cursor = id, admitted = false
    while (cursor && !trail.has(cursor)) {
      if (archived.has(cursor)) break
      if (allowed.has(cursor)) { admitted = allowed.get(cursor); break }
      trail.add(cursor)
      if (previouslyBlocked(cursor)) break
      const e = await observe(cursor)
      if (!e?.header) break
      cursor = e.header.origin === 'rewind' ? null : e.header.parentSession
      if (!cursor) admitted = true
    }
    for (const seen of trail) allowed.set(seen, admitted)
    return admitted
  }
  for (const id of new Set([...knownParents.keys(), ...account.owners.keys()])) {
    if (!await visible(id)) continue
    const item = await observe(id)
    if (item) entries.push(item)
  }
  return { entries, directoryComplete: false }
}
