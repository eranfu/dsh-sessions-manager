// An ordinary session list does not imply that archived descendants were
// excluded at source. Only the explicit snapshot contract conveys that proof.
export function visibleSource(resolve) {
  let observed = false
  function current() {
    const service = resolve()
    if (service == null && !observed) return null
    observed = true
    if (service?.contract !== 'visible-session-directory/v1' || typeof service.capture !== 'function') {
      throw new Error('Visible session directory unavailable')
    }
    return service
  }
  function capture(service) {
    const frame = service.capture()
    if (!Array.isArray(frame?.rows) || typeof frame.confirm !== 'function') throw new Error('Invalid visible directory snapshot')
    const confirm = () => {
      if (current() !== service) throw new Error('Visible directory provider changed')
      if (frame.confirm() !== undefined) throw new Error('Visible directory confirmation must be synchronous')
    }
    confirm()
    const ids = new Set()
    const entries = frame.rows.map(row => {
      const header = row?.header, id = header?.id
      if (typeof id !== 'string' || !id || ids.has(id)) throw new Error('Invalid visible directory identity')
      ids.add(id)
      return { id, header }
    })
    confirm()
    return { entries, confirm }
  }
  return { current, capture }
}
