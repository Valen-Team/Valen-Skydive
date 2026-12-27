import { checkpointRecoveryPreference } from './config.mjs'

// Main-process consent boundary. The renderer never supplies a path or records.
// A safe checkpoint belongs to a paused task or is awaiting fresh scope.
// A running task is never promoted to a persisted checkpoint on teardown.
export function preserveSessionMemoryOnDispose(session) {
  return Boolean(session.hasStoredCheckpoint &&
    !session.memoryCheckpointRevoked && !session.memoryLoadUncertain &&
    (!session.task || session.state?.phase === 'paused'))
}
export function createSessionMemoryControl({
  session, store, canUse = () => true, canRestore = () => true, onChange = () => {},
}) {
  const preference = checkpointRecoveryPreference(store)
  let enabled = false
  let warning = null
  let generation = 0
  const status = () => ({
    enabled,
    warning,
    checkpointWaiting: enabled && session.hasStoredCheckpoint === true && !session.task,
  })
  const notify = () => {
    const value = status()
    onChange(value)
    return value
  }
  const allowsPersistence = () => {
    try { return enabled && preference.read() && canUse() === true }
    catch { return false }
  }
  const gated = () => {
    const epoch = ++generation
    return {
      load() {
        try {
          if (epoch !== generation || !allowsPersistence()) throw Error('memory')
          const state = store.load()
          // Canonical empty can also mean unreadable/corrupt. Do not let Session
          // accept an unverified empty state and replay an old checkpoint later.
          if (store.loadStatus() !== 'ok') throw Error('memory')
          return state
        } catch {
          warning = 'unavailable'
          throw Error('SESSION_MEMORY_STORAGE_UNAVAILABLE')
        }
      },
      save(state) {
        try {
          if (epoch !== generation || !allowsPersistence()) throw Error('memory')
          return store.save(state)
        } catch {
          warning = 'unavailable'
          throw Error('SESSION_MEMORY_STORAGE_UNAVAILABLE')
        }
      },
      clear() {
        if (epoch !== generation) throw Error('SESSION_MEMORY_STORAGE_UNAVAILABLE')
        return store.clear()
      },
    }
  }
  function revoke() {
    // Invalidate every old writer before touching disk. Explicit opt-out also
    // removes the marker; if that fails, tell the user rather than claiming it
    // will remain disabled after restart.
    enabled = false
    let markerFailed = false
    let clearFailed = false
    try { preference.write(false) } catch { markerFailed = true }
    try { if (session.setMemoryStore(null) === false) clearFailed = true } catch { clearFailed = true }
    generation++
    try { store.clear() } catch { clearFailed = true }
    warning = markerFailed ? 'disable-failed' : clearFailed ? 'clear-failed' : null
  }
  return {
    status,
    allowsPersistence,
    initialize() {
      try {
        if (!preference.read()) {
          // Never read a saved checkpoint while consent is absent.
          revoke()
          return status()
        }
        if (!canUse()) { revoke(); return status() }
        enabled = true
        if (!session.setMemoryStore(gated(), { publish: false, restoreCheckpoint: false })) throw Error('SESSION_MEMORY_STORAGE_UNAVAILABLE')
      } catch {
        revoke()
        warning ??= 'unavailable'
      }
      return status()
    },
    setEnabled(next) {
      if (next !== true && next !== false) throw Error('SESSION_MEMORY_INVALID_PREFERENCE')
      if (!next) { revoke(); return notify() }
      if (enabled) return status()
      if (session.task || session.controller) {
        warning = 'busy'
        return notify()
      }
      try {
        if (!canUse()) throw Error('SESSION_MEMORY_STORAGE_UNAVAILABLE')
        // Explicit re-enable starts empty, not with data left by a failed opt-out.
        store.clear()
        preference.write(true)
        enabled = true
        warning = null
        if (!session.setMemoryStore(gated())) throw Error('SESSION_MEMORY_STORAGE_UNAVAILABLE')
      } catch {
        revoke()
        warning ??= 'unavailable'
      }
      return notify()
    },
    clear() {
      try {
        // Forget both RAM and the persisted checkpoint; when disabled, still
        // permit safe deletion of any file left by an earlier failure.
        if (session.forget() === false) throw Error('SESSION_MEMORY_STORAGE_UNAVAILABLE')
        if (!enabled) revoke()
        else { store.clear(); warning = null }
      } catch {
        revoke()
        warning ??= 'clear-failed'
      }
      return notify()
    },
    invalidatePolicy() {
      // Keep the disabled-by-default feature from altering transient RAM
      // behavior. A previous failed cleanup may still need a safe deletion.
      if (enabled) return this.clear()
      revoke()
      return notify()
    },
    restore() {
      if (!allowsPersistence() || !canRestore() || session.task) return status()
      try { session.restoreMemoryCheckpoint() } catch { warning = 'unavailable' }
      return notify()
    },
  }
}
