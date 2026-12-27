import assert from 'node:assert/strict'
import test from 'node:test'
import { createSessionMemoryControl, preserveSessionMemoryOnDispose } from '../desktop/session-memory-control.mjs'

function harness({ optedIn = false, canUse = true } = {}) {
  let marker = optedIn
  let disk = { version: 1, checkpoint: { goal: 'fixture' } }
  const calls = []
  const guard = { canUse, failMarker: false, failClear: false, uncertain: false }
  const store = {
    isEnabled: () => marker,
    setEnabled(value) {
      calls.push(['marker', value])
      if (guard.failMarker) throw Error('private path must not escape')
      marker = value
      return value
    },
    load() {
      calls.push(['load'])
      return guard.uncertain ? { version: 1, checkpoint: null } : disk
    },
    loadStatus: () => guard.uncertain ? 'uncertain' : 'ok',
    save(state) { calls.push(['save']); disk = state; return state },
    clear() {
      calls.push(['clear'])
      if (guard.failClear) throw Error('private path must not escape')
      disk = { version: 1, checkpoint: null }
      return true
    },
  }
  const session = {
    memoryStore: null, hasStoredCheckpoint: false, task: null, controller: null,
    setMemoryStore(value, opts) {
      calls.push(['attach', Boolean(value), opts])
      this.memoryStore = value
      if (value) {
        try { this.hasStoredCheckpoint = !!value.load().checkpoint }
        catch (e) { this.loadError = e.message; this.hasStoredCheckpoint = false }
      } else this.hasStoredCheckpoint = false
      return true
    },
    forget() { calls.push(['forget']); this.hasStoredCheckpoint = false; this.task = null; return true },
    restoreMemoryCheckpoint() { calls.push(['restore-paused']); return true },
  }
  const control = createSessionMemoryControl({ session, store, canUse: () => guard.canUse })
  return { store, session, control, calls, guard }
}

test('session memory is off by default and never deserializes residual disk state', () => {
  const { control, session, calls } = harness()
  assert.equal(control.initialize().enabled, false)
  assert.equal(session.memoryStore, null)
  assert.ok(!calls.some(c => c[0] === 'load' || c[0] === 'save'))
  assert.equal(control.allowsPersistence(), false)
})

test('only explicit enable attaches guarded storage and disable revokes all old writers', () => {
  const { control, session, store, calls } = harness()
  control.initialize()
  assert.equal(control.setEnabled(true).enabled, true)
  assert.equal(store.isEnabled(), true)
  const staleWriter = session.memoryStore
  staleWriter.save({ version: 1, checkpoint: null })
  assert.equal(control.setEnabled(false).enabled, false)
  assert.equal(store.isEnabled(), false)
  assert.equal(session.memoryStore, null)
  assert.throws(() => staleWriter.save({ version: 1, checkpoint: null }), /^Error: SESSION_MEMORY_STORAGE_UNAVAILABLE$/)
  assert.equal(control.setEnabled(true).enabled, true)
  const current = session.memoryStore
  assert.throws(() => staleWriter.load(), /UNAVAILABLE/)
  assert.throws(() => staleWriter.clear(), /UNAVAILABLE/)
  assert.throws(() => staleWriter.save({version:1,checkpoint:null}), /UNAVAILABLE/)
  current.save({version:1,checkpoint:null})
  assert.equal(calls.filter(c => c[0] === 'save').length, 2)
})

test('startup defers checkpoint hydration until explicit compatible scope restore; no actuator call', () => {
  const { control, session, calls } = harness({ optedIn: true })
  const state = control.initialize()
  assert.equal(state.enabled, true)
  assert.equal(state.checkpointWaiting, true)
  assert.equal(session.task, null)
  assert.deepEqual(calls.find(c => c[0] === 'attach')[2], { publish: false, restoreCheckpoint: false })
  assert.ok(!calls.some(c => c[0] === 'restore-paused'))
  control.restore()
  assert.ok(calls.some(c => c[0] === 'restore-paused'))
})

test('unreadable or invalid state cannot masquerade as confirmed empty', () => {
  const { control, session, guard } = harness({ optedIn: true })
  guard.uncertain = true
  assert.equal(control.initialize().warning, 'unavailable')
  assert.equal(session.loadError, 'SESSION_MEMORY_STORAGE_UNAVAILABLE')
  assert.throws(() => session.memoryStore.load(), /SESSION_MEMORY_STORAGE_UNAVAILABLE/)
  assert.equal(control.status().checkpointWaiting, false)
})

test('failed opt-out reports the durable failure, stops storage and withholds paths', () => {
  const { control, session, guard } = harness({ optedIn: true })
  control.initialize()
  const staleWriter = session.memoryStore
  guard.failMarker = guard.failClear = true
  const status = control.setEnabled(false)
  assert.equal(status.enabled, false)
  assert.equal(status.warning, 'disable-failed')
  assert.equal(control.allowsPersistence(), false)
  assert.throws(() => staleWriter.load(), /SESSION_MEMORY_STORAGE_UNAVAILABLE/)
  assert.doesNotMatch(JSON.stringify(status), /private path/)
})

test('policy change clears the enabled history but leaves disabled transient behavior alone', () => {
  const active = harness({ optedIn: true })
  active.control.initialize()
  active.control.invalidatePolicy()
  assert.ok(active.calls.some(c => c[0] === 'forget'))
  const off = harness()
  off.control.initialize()
  off.control.invalidatePolicy()
  assert.ok(!off.calls.some(c => c[0] === 'forget'))
})

test('safe paused checkpoint survives teardown, while running or revoked snapshots do not gain persistence', () => {
  const paused = { hasStoredCheckpoint: true, task: {}, state: { phase: 'paused' } }
  assert.equal(preserveSessionMemoryOnDispose(paused), true)
  assert.equal(preserveSessionMemoryOnDispose({ ...paused, task: null }), true)
  assert.equal(preserveSessionMemoryOnDispose({ ...paused, state: { phase: 'running' } }), false)
  assert.equal(preserveSessionMemoryOnDispose({ ...paused, memoryCheckpointRevoked: true }), false)
  assert.equal(preserveSessionMemoryOnDispose({ ...paused, memoryLoadUncertain: true }), false)
  assert.equal(preserveSessionMemoryOnDispose(paused, true), true)
  for (const invalid of [{...paused,hasStoredCheckpoint:false},{...paused,memoryLoadUncertain:true},
    {...paused,memoryCheckpointRevoked:true},{...paused,state:{phase:'running'}}])
    assert.equal(preserveSessionMemoryOnDispose(invalid, true), false)
})
