import test from 'node:test'
import assert from 'node:assert/strict'
import { Session } from '../src/session.mjs'
import { createFollowUpRouter } from '../desktop/follow-up-router.mjs'
import { emptySessionMemory, normalizeSessionMemory, SESSION_MEMORY_TTL_MS } from '../src/session-memory.mjs'

function fixture(t, options = {}) {
  const savedAt = Date.now() - 10
  let clock = Date.now()
  let allowed = true
  const calls = { plan: 0, perform: 0, classify: 0, answer: 0, save: 0, clear: 0 }
  const original = {
    scope: 'canvas', goal: 'Inspect sample layout', historyLabel: null,
    revisions: [], history: [{ name: 'mark' }], rounds: 1, spentRounds: 1, spentSteps: 1,
    roundLimit: 1, stepLimit: 10, checkpoint: 'rounds', savedAt,
  }
  let state = normalizeSessionMemory({version: 1, checkpoint: original}, {now: clock})
  const store = {
    load() {
      state = normalizeSessionMemory(state, {now: clock})
      return structuredClone(state)
    },
    save(value) {
      calls.save++
      state = normalizeSessionMemory(value, {now: clock})
      return structuredClone(state)
    },
    clear() { calls.clear++; state = emptySessionMemory(); return true },
  }
  let observedPlan
  const session = new Session({
    canPersistMemory: () => allowed,
    plan(task) {
      calls.plan++
      observedPlan = task
      task.observe({ hash: 'fresh-frame' })
      return [{ name: 'done', text: 'OK' }]
    },
    perform() { calls.perform++ },
    classifyFollowUp() { calls.classify++; throw Error('not expected') },
    answerQuestion() { calls.answer++; throw Error('not expected') },
  }, () => {}, {memoryStore: store, revisionWaitMs: 5_000, roundsPerCheckpoint: 1, maxRounds: 5, ...options})
  session.config = {...session.config, mode: 'vision', reviseGoal: true, quick: false}
  assert.equal(session.restoreMemoryCheckpoint(), true)
  t.after(() => session.stop())
  return {session, store, original, calls,
    expire() { clock = savedAt + SESSION_MEMORY_TTL_MS },
    setAllowed(value) { allowed = value },
    planned() { return observedPlan },
  }
}

test('the desktop router keeps restored follow-ups local and spoken edits off disk', async t => {
  const f = fixture(t)
  const router = createFollowUpRouter({
    session: f.session,
    classifyFollowUp() { f.calls.classify++ },
  })
  const result = await router.handleUtterance('inspect another fixture', { voice: false })
  assert.equal(result.manual, true)
  const spoken = await router.handleUtterance('Actually, inspect the fixture footer', { voice: true })
  await spoken.work
  assert.equal(spoken.choice, 'revise')
  assert.equal(f.calls.save, 0)
  assert.deepEqual(f.store.load().checkpoint, f.original)
  passive(f.calls)
})

function passive(calls) {
  assert.equal(calls.plan, 0)
  assert.equal(calls.perform, 0)
  assert.equal(calls.classify, 0)
  assert.equal(calls.answer, 0)
}

for (const cue of ['Revise:', '改口']) {
  test(`recovered checkpoint survives separate ${cue} cue and revision without planning`, async t => {
    const f = fixture(t)
    await f.session.submit(cue)
    assert.equal(f.session.state.phase, 'paused')
    assert.equal(f.session.state.awaitingRevision, true)
    assert.deepEqual(f.store.load().checkpoint, f.original)
    assert.equal(f.calls.save, 0, 'waiting does not refresh the checkpoint')
    assert.equal(f.calls.clear, 0)
    passive(f.calls)

    await f.session.submit('inspect the fixture footer instead')
    assert.equal(f.session.task.awaitingRevision, false)
    assert.ok(!f.session.state.awaitingRevision, 'revision prompt must close')
    assert.equal(f.session.state.phase, 'paused')
    assert.deepEqual(f.store.load().checkpoint, {...f.original, revisions: ['inspect the fixture footer instead']})
    assert.equal(f.calls.save, 1, 'only completed explicit revision writes')
    passive(f.calls)
    await f.session.resume({automatic: true})
    passive(f.calls)
    await f.session.resume()
    assert.equal(f.session.state.phase, 'done')
    assert.equal(f.calls.plan, 1)
    assert.equal(f.calls.perform, 0)
    assert.deepEqual(f.planned().goal, {originalRequest: f.original.goal, revisions: ['inspect the fixture footer instead']})
    assert.deepEqual(f.planned().restoredHistory, [{name: 'mark'}])
    assert.deepEqual(f.store.load(), emptySessionMemory())
  })
}

for (const scenario of ['cancel', 'forget', 'expiry', 'deleted', 'disabled', 'policy']) {
  test(`bare revision cannot resurrect a checkpoint after ${scenario}`, async t => {
    const f = fixture(t)
    await f.session.submit('Revise:')
    assert.deepEqual(f.store.load().checkpoint, f.original)
    if (scenario === 'cancel') await f.session.submit('cancel')
    else if (scenario === 'forget') f.session.forget()
    else if (scenario === 'expiry') f.expire()
    else if (scenario === 'deleted') f.store.clear()
    else if (scenario === 'disabled') f.session.setMemoryStore(null)
    else f.setAllowed(false)
    if (['expiry','deleted','policy'].includes(scenario)) {
      await f.session.submit('inspect another fixture')
      assert.equal(f.calls.save, 0, 'no stale source may be rewritten')
      passive(f.calls)
      await f.session.resume()
      passive(f.calls)
    }
    if (scenario !== 'policy') assert.deepEqual(f.store.load(), emptySessionMemory())
    else assert.deepEqual(f.store.load().checkpoint, f.original, 'temporary target authorization does not rewrite or consume original')
    passive(f.calls)
  })
}

test('bare revision wait timeout clears the original checkpoint', async t => {
  const f = fixture(t, {revisionWaitMs: 20})
  await f.session.submit('Revise:')
  assert.deepEqual(f.store.load().checkpoint, f.original)
  // The production timer is unref'd; keep this test alive until it has elapsed.
  await new Promise(resolve => setTimeout(resolve, 60))
  assert.equal(f.session.state.phase, 'idle')
  assert.deepEqual(f.store.load(), emptySessionMemory())
  passive(f.calls)
})

test('restored preview handles ambiguous and why followups locally until explicit resume', async t => {
  const f = fixture(t)
  await f.session.submit('inspect another fixture')
  passive(f.calls)
  await f.session.submit('Why did the task pause?')
  passive(f.calls)
  assert.deepEqual(f.store.load().checkpoint, f.original)
  assert.equal(f.calls.save, 0)
  assert.equal(f.calls.clear, 0)
})

test('a new explicit task while waiting replaces the checkpoint rather than revising it', async t => {
  const f = fixture(t)
  await f.session.submit('Revise:')
  assert.deepEqual(f.store.load().checkpoint, f.original)
  await f.session.submit('New task: inspect an unrelated sample')
  assert.equal(f.calls.plan, 1)
  assert.equal(f.planned().goal, 'inspect an unrelated sample')
  assert.equal(f.calls.perform, 0)
  assert.deepEqual(f.store.load(), emptySessionMemory())
})

test('bare revision cue after expiry cannot open the revision wait', async t => {
  const f = fixture(t)
  f.expire()
  await f.session.submit('Revise:')
  assert.ok(!f.session.task?.awaitingRevision)
  assert.ok(!f.session.state.awaitingRevision)
  assert.deepEqual(f.store.load(), emptySessionMemory())
  assert.equal(f.calls.save, 0)
  passive(f.calls)
})

test('background-search wording in a restored revision does not launch a task', async t => {
  const f = fixture(t)
  await f.session.submit('Revise:')
  await f.session.submit('background search https://docs.example.com for sample layout')
  assert.equal(f.session.state.phase, 'paused')
  assert.deepEqual(f.store.load().checkpoint, f.original)
  assert.equal(f.calls.save, 0)
  assert.equal(f.calls.clear, 0)
  passive(f.calls)
})
