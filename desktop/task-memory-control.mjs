// Main-process side of saved summaries. The window never supplies a path or a
// destination that is trusted: both are checked again here.
import {
  addSummary, editSummary, emptyTaskMemory, MAX_TASK_MEMORY_BYTES, normalizeTaskMemory, removeSummary,
} from '../src/task-memory.mjs'

export const TASK_MEMORY_FORMAT = {
  dataFile: 'summaries.json',
  enabledFile: 'saved-summaries.enabled',
  maxBytes: MAX_TASK_MEMORY_BYTES,
  empty: emptyTaskMemory,
  normalize: normalizeTaskMemory,
  isEmpty: state => state.items.length === 0,
}

// The address shown and matched is the one the request goes to.
export function fullDestination(to, selected) {
  if (!to) return null
  const source = to.slot === 'chat' ? selected.chatUrl : ['primary', 'alternate'].includes(to.slot) && selected.responses
  if (!source) {
    const path = { deepseek: '/chat/completions', anthropic: '/v1/messages',
      gemini: '/v1beta/models/' + encodeURIComponent(to.model) }[to.slot]
    return path ? { ...to, endpoint: new URL(path, to.endpoint).href } : to
  }
  const url = new URL(source)
  url.username = url.password = url.hash = ''
  if (selected.textOnly && to.slot !== 'chat') url.pathname = url.pathname.replace(/responses$/, 'chat/completions')
  return { ...to, endpoint: url.href }
}

const keyOf = to => (to ? JSON.stringify([to.slot, to.model, to.endpoint]) : null)
const matchesPreview = (item, shown) => item && item.revision === shown.revision &&
  item.title === shown.title && item.summary === shown.summary

export function createTaskMemoryControl({ session, store, destination, onChange = () => {} }) {
  let grant = null
  let warning = null
  const enabled = () => store.isEnabled() === true
  const load = () => {
    const state = store.load()
    // An unreadable file also reads as empty. Saving over it would lose it.
    if (store.loadStatus() !== 'ok') throw Error('TASK_MEMORY_UNAVAILABLE')
    return state
  }
  const shown = to => (to ? { slot: to.slot, model: to.model, endpoint: to.endpoint } : null)

  // Once a grant stops matching it is gone: switching back does not revive it.
  function valid(candidate, config) {
    if (!candidate || candidate !== grant) return null
    try {
      if (enabled() && keyOf(destination()) === candidate.to &&
          (!config || keyOf(destination(config)) === candidate.to)) {
        const item = load().items.find(entry => entry.id === candidate.id)
        if (matchesPreview(item, candidate)) return item
      }
    } catch {}
    session.discardAttachment(candidate.handle)
    grant = null
    onChange()
    return null
  }

  function status() {
    let items = []
    let unavailable = false
    if (enabled()) {
      try { items = load().items } catch { unavailable = true }
    }
    valid(grant)
    return {
      enabled: enabled(),
      warning: unavailable ? 'unavailable' : warning,
      items,
      destination: shown(destination()),
      attached: grant ? { id: grant.id } : null,
    }
  }
  const change = apply => {
    if (!enabled()) throw Error('TASK_MEMORY_DISABLED')
    store.save(apply(load()))
    warning = null
    valid(grant)
    onChange()
    return status()
  }

  return {
    status,
    revalidate() { if (grant) valid(grant) },
    setEnabled(value) {
      if (value !== true && value !== false) throw Error('TASK_MEMORY_INVALID')
      if (!value) session.detachSummary()
      store.setEnabled(value)
      onChange()
      return status()
    },
    add: draft => change(state => addSummary(state, draft)),
    edit: draft => change(state => editSummary(state, draft)),
    remove: id => change(state => removeSummary(state, id)),
    // Allowed while the feature is off and for a damaged file.
    clearAll() {
      session.detachSummary()
      store.clear()
      warning = null
      onChange()
      return status()
    },
    // `shownTo` is the destination the person was looking at when they agreed.
    attach({ id, revision, title, summary, shownTo } = {}) {
      if (!enabled()) throw Error('TASK_MEMORY_DISABLED')
      const to = keyOf(destination())
      const item = load().items.find(entry => entry.id === id)
      const candidate = { id, revision, title, summary, to }
      if (!to || keyOf(shownTo) !== to || !matchesPreview(item, candidate)) throw Error('TASK_MEMORY_CHANGED')
      candidate.handle = {
        read(config) {
          const current = valid(candidate, config)
          return current && { title: current.title, text: current.summary }
        },
        revoke() {
          if (grant !== candidate) return
          grant = null
          onChange()
        },
      }
      session.attachSummary(candidate.handle)
      grant = candidate
      onChange()
      return status()
    },
    detach() {
      session.detachSummary()
      return status()
    },
  }
}
