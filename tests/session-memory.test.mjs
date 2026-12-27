import test from 'node:test'
import assert from 'node:assert/strict'
import {
  emptySessionMemory, normalizeSessionMemory, setSessionCheckpoint,
  projectCheckpoint,
  SESSION_MEMORY_TTL_MS,
} from '../src/session-memory.mjs'

const now = 1_800_000_000_000
const opts = { now }
const eligible = { now, policyAllowed: true }
const checkpoint = () => ({
  scope: 'desktop', goal: 'Find menu', revisions: ['Inspect second menu'],
  historyLabel: null, history: [{ name: 'click' }], rounds: 1, spentRounds: 2,
  spentSteps: 3, roundLimit: 20, stepLimit: 60, checkpoint: null, savedAt: now,
})
const fixture = (paused = null) => ({ version: 1, checkpoint: paused })
const bad = value => assert.throws(() => normalizeSessionMemory(value, opts), /^Error: SESSION_MEMORY_INVALID$/)
const task = () => ({
  goal: 'Organize view', revisions: ['Inspect second menu'], history: [
    { name: 'click', x: 123, y: 456, target: 'Primary button' },
    { name: 'key', key: 'primary+a', review: 'Optional review' },
  ],
  recordedSteps: [], pending: [], rounds: 2, spentRounds: 3, spentSteps: 5,
  roundLimit: 20, stepLimit: 60, checkpoint: null,
})

test('version 1 stores exactly one independent checkpoint and no summaries', () => {
  const input = fixture(checkpoint())
  const result = normalizeSessionMemory(input, opts)
  assert.deepEqual(result, input)
  result.checkpoint.history[0].name = 'move'
  assert.deepEqual(input, fixture(checkpoint()))
  assert.deepEqual(emptySessionMemory(), fixture())
  assert.deepEqual(setSessionCheckpoint(input, null, opts), fixture())
  for (const v of [null, [], {}, {...fixture(), version:2}, {...fixture(), recentTasks:[]},
    {...fixture(), screenshot:'sample'}, fixture({...checkpoint(), savedAt:now+1}),
    fixture({...checkpoint(), revisions:Array(1)})]) bad(v)
})
test('single checkpoint expires at 24 hours exactly', () => {
  assert.equal(SESSION_MEMORY_TTL_MS, 86400000)
  for(const age of [0, 86399999, 86400000,86400001]) {
    const cp = {...checkpoint(),savedAt:now-age}
    assert.deepEqual(normalizeSessionMemory(fixture(cp),opts), fixture(age < 86400000 ? cp : null))
  }
})
test('sensitive and non-sanitized persisted prose is rejected', () => {
  for (const goal of ['Enter password', 'digite sua senha', 'contraseña de prueba',
    'Bearer fake_123456789ABC','data:image/png;base64,abc','Click (123, 456)']) bad(fixture({...checkpoint(),goal}))
})

test('checkpoint retains only ordered action kinds and exact counters, never executable data', () => {
  const source = task()
  const result = projectCheckpoint(source, { ...eligible, scope: 'desktop' })
  assert.deepEqual(result, {
    scope: 'desktop', goal: source.goal, revisions: source.revisions,
    historyLabel: null, history: [{ name: 'click' }, { name: 'key' }],
    rounds: 2, spentRounds: 3, spentSteps: 5, roundLimit: 20, stepLimit: 60,
    checkpoint: null, savedAt: now,
  })
  assert.deepEqual(normalizeSessionMemory(fixture(result), opts).checkpoint, result)
  assert.doesNotMatch(JSON.stringify(result), /123|456|primary\+a|Primary button|Optional review/)
  for (const patch of [
    { scope: 'anything' }, { spentRounds: 0 }, { spentRounds: 21 },
    { stepLimit: 181 }, { spentSteps: 0 }, { rounds: NaN },
    { history: [{ name: 'click', x: 123 }] }, { history: [{ name: 'type' }] },
    { pending: [] }, { approvedFocus: 'raw' }, { savedAt: now + 1 },
  ]) bad(fixture({ ...checkpoint(), ...patch }))
})

test('deny unknown policy, excluded/sensitive tasks and unsafe checkpoint paths', () => {
  const source = task()
  assert.equal(projectCheckpoint(source, { now, scope: 'desktop' }), null)
  for (const patch of [
    { skipMemory: true }, { excluded: true }, { sensitive: true }, { memoryBlocked: true },
    { external: true }, { live: {} }, { workflow: {} },
    { axContext: { sensitiveFocused: true } },
    { axLabels: new Set(['Organize']) },
    { goal: 'Enter password' },
    { pending: [{ name: 'type', text: 'password=fixture-value' }] },
    { history: [{ name: 'click', protectedHit: true }] },
    { recordedSteps: [{ name: 'type', sensitiveFocused: true }] },
    { history: [{ name: 'click', protectedRects: [{ x: 1, y: 2 }] }] },
    { history: [{ name: 'click', messageReview: { recipient: 'example', text: 'message' } }] },
  ]) {
    assert.equal(projectCheckpoint({ ...source, ...patch }, { ...eligible, scope: 'desktop' }), null)
  }
  for (const patch of [
    { local: true }, { inputInFlight: 'type' }, { inputRecoveryToken: 'fixture' },
    { interruptedInput: {} }, { unresolvedInput: 'fixture' }, { awaitingRevision: true },
    { memoryUncertain: true }, { progress: { uncertain: {} } }, { activity: { budget: {} } },
    { pending: [{ name: 'type', text: 'fixture' }] },
  ]) assert.equal(projectCheckpoint({ ...source, ...patch }, { ...eligible, scope: 'desktop' }), null)
})

test('quick-action templates and clipboard-derived goals never persist, even without executed type steps', () => {
  const source = task()
  const raw = 'Private selected document text with no credential pattern'
  for (const metadata of [{ historyLabel: 'Summarize selection' }, { displayGoal: 'Summarize selection' }]) {
    const quick = { ...source, goal: 'Summarize: ' + raw, ...metadata }
    assert.equal(projectCheckpoint(quick, { ...eligible, scope: 'desktop' }), null)
  }
})

test('no voice checkpoint is retained', () => {
  assert.equal(projectCheckpoint({...task(),voice:true}, {...eligible,scope:'desktop'}), null)
})

test('sticky type taint survives history trimming and revisions', () => {
  const source = { ...task(), history: [], recordedSteps: [], memoryHadType: true }
  assert.equal(projectCheckpoint(source, { ...eligible, scope: 'desktop' }), null)
})
