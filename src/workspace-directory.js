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
export function workspaceAccount(registry) {
  const paths = new Set(), owners = new Map()
  for (const workspace of registry.list()) {
    const dir = workspaceMainDirectory(registry, workspace)
    if (dir) paths.add(dir)
    for (const id of workspace.sessionIds || []) owners.set(String(id), workspace)
  }
  return {
    owners,
    describe(id, cwd) {
      const owner = owners.get(id)
      const ownerPath = workspaceMainDirectory(registry, owner)
      const gone = !owner && !!cwd && !paths.has(cwd)
      return { workspacePath: ownerPath ?? (gone ? cwd : null), workspaceTitle: owner?.title || null,
        workspaceGone: gone, hasWorkspace: !!owner || gone }
    },
  }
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
      cursor = e.header.parentSession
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
