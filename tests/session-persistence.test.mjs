import test from 'node:test'
import assert from 'node:assert/strict'
import { Session } from '../src/session.mjs'
import { emptySessionMemory, normalizeSessionMemory } from '../src/session-memory.mjs'

function fixture(initial = emptySessionMemory()) {
  let state = structuredClone(initial)
  return {
    load() { return structuredClone(state) },
    save(value) { state = normalizeSessionMemory(value); return structuredClone(state) },
    clear() { state = emptySessionMemory(); return true },
  }
}
const done = { name: 'done', text: 'OK' }
const mark = { name: 'mark', x: 431, y: 217, label: 'sample' }
function configure(s, fields = {}) {
  s.config = { ...s.config, mode: 'vision', speed: 'fast', quick: false, reviseGoal: true, ...fields }
}

test('a paused checkpoint stores name-only history and resumes only on fresh explicit observation', async () => {
  const store = fixture()
  const firstActs = []
  const first = new Session({
    canPersistMemory: () => true,
    plan({ observe }) { observe({ hash: 'old-frame' }); return [mark] },
    perform(a) { firstActs.push(a) },
  }, () => {}, { memoryStore: store, roundsPerCheckpoint: 1, maxRounds: 5 })
  configure(first)
  await first.submit('Inspect sample layout')
  assert.equal(first.state.phase, 'paused')
  assert.equal(firstActs.length, 1)
  const saved = store.load()
  assert.ok(saved.checkpoint)
  assert.deepEqual(saved.checkpoint.history, [{ name: 'mark' }])
  assert.equal(saved.checkpoint.spentSteps, 1)
  assert.equal(saved.checkpoint.spentRounds, 1)
  // Coordinate digits can also occur inside the savedAt timestamp.
  assert.doesNotMatch(JSON.stringify(saved), /old-frame|\b(?:431|217)\b|"(?:x|y|label)"/)

  const plans = [], actions = []
  const next = new Session({
    canPersistMemory: () => true,
    plan(task) {
      assert.equal(store.load().checkpoint, null)
      assert.deepEqual(task.history, [])
      assert.deepEqual(task.restoredHistory, [{ name: 'mark' }])
      assert.deepEqual(task.memory, [], 'checkpoint must never hydrate prior task summaries')
      plans.push(task)
      task.observe({ hash: 'fresh-frame' })
      return [{ ...mark, x: 52 }, done]
    },
    perform(a) { actions.push(a) },
  }, () => {}, { memoryStore: store, roundsPerCheckpoint: 1, maxRounds: 5 })
  assert.equal(next.task, undefined)
  assert.equal(plans.length, 0)
  configure(next)
  assert.equal(next.restoreMemoryCheckpoint(), true)
  assert.equal(next.state.phase, 'paused')
  assert.equal(next.task.spentRounds, 1)
  assert.deepEqual(next.task.pending, [])
  assert.deepEqual(next.task.history, [])
  await next.resume({ automatic: true })
  assert.equal(plans.length, 0)
  await next.submit('Revise: inspect footer instead')
  assert.equal(plans.length, 0)
  assert.deepEqual(store.load().checkpoint.revisions, ['inspect footer instead'])
  await next.resume()
  assert.equal(next.state.phase, 'done')
  assert.equal(plans.length, 1)
  assert.equal(plans[0].rounds, 2)
  assert.equal(actions.length, 1)
  assert.equal(actions[0].x, 52)
  assert.equal(store.load().checkpoint, null)
  assert.deepEqual(store.load(), emptySessionMemory())
  assert.ok(!JSON.stringify(store.load()).includes('footer'))
})

test('restored desktop re-observes, discards old authority and demands manual review even in Turbo', async () => {
  const now = Date.now()
  const store = fixture({
    ...emptySessionMemory(),
    checkpoint: { scope: 'desktop', goal: 'Inspect layout', revisions: ['Check footer'],
      historyLabel: null, history: [{ name: 'mark' }], rounds: 1, spentRounds: 1, spentSteps: 1,
      roundLimit: 2, stepLimit: 5, checkpoint: null, savedAt: now },
  })
  let policy = true, focus = 'new-window'
  const calls = [], acts = []
  const s = new Session({
    canPersistMemory: () => policy,
    focusToken: () => focus,
    plan(task) {
      assert.equal(store.load().checkpoint, null)
      calls.push(task.rounds)
      task.observe({ hash: 'fresh-' + task.rounds })
      return task.rounds === 2 ? [{ name: 'click', x: 87, y: 92 }] : [done]
    },
    perform(a) { acts.push(a) },
  }, () => {}, { memoryStore: store, maxRounds: 5, maxSteps: 10 })
  configure(s, { desktop: true, askPolicy: 'turbo' })
  assert.equal(s.restoreMemoryCheckpoint(), true)
  assert.equal(s.task.approvedFocus, undefined)
  assert.equal(s.task.revisionTarget, undefined)
  assert.equal(s.approval, null)
  policy = false
  await s.resume()
  assert.deepEqual(calls, [])
  assert.ok(store.load().checkpoint)
  policy = true
  focus = 'different-fresh-window'
  const pending = s.resume()
  for (let n = 0; n < 50 && s.state.phase !== 'review'; n++) await new Promise(r => setTimeout(r, 10))
  assert.equal(s.state.phase, 'review')
  assert.equal(s.state.countdownMs, 0)
  assert.deepEqual(acts, [])
  s.review(s.state.id, true)
  await pending
  assert.equal(acts.length, 1)
  // Reaching the original cap creates a new checkpoint with spent counts.
  assert.equal(store.load().checkpoint.spentSteps, 2)
  assert.deepEqual(store.load().checkpoint.history, [{ name: 'mark' }, { name: 'click' }])
  await s.resume()
  assert.equal(s.state.phase, 'done')
  assert.equal(store.load().checkpoint, null)
})

test('typed or excluded tasks do not create a restart checkpoint and clear forget removes stored memory', async () => {
  const store = fixture()
  const s = new Session({
    canPersistMemory: () => true,
    plan({ observe }) { observe({ hash: 'draft' }); return [{ name: 'type', text: 'fixture private phrase' }] },
    perform() {},
  }, () => {}, { memoryStore: store, roundsPerCheckpoint: 1, maxRounds: 5 })
  configure(s)
  await s.submit('Edit document')
  assert.equal(s.state.phase, 'paused')
  assert.equal(store.load().checkpoint, null)
  s.stop()
  s.host.plan = ({ observe }) => { observe({ hash: 'done' }); return [done] }
  await s.submit('Inspect summary')
  assert.deepEqual(store.load(), emptySessionMemory())
  assert.ok(s.memory.some(m => m.goal === 'Inspect summary'), 'completed task kept only in RAM')
  s.forget()
  assert.deepEqual(store.load(), emptySessionMemory())
  assert.deepEqual(s.memory, [])
  s.setMemoryStore(null)
  assert.deepEqual(store.load(), emptySessionMemory())
})

test('a task with a live monetary/call budget is not restart-resumable', async () => {
  const store = fixture()
  const s = new Session({
    canPersistMemory: () => true,
    plan({ observe }) { observe({ hash: 'budget' }); return [mark] },
    perform() {},
  }, () => {}, { memoryStore: store, roundsPerCheckpoint: 1, maxRounds: 5 })
  configure(s)
  await s.submit('Inspect layout', { budget: { unit: 'calls', limit: 2 } })
  assert.equal(s.state.phase, 'paused')
  assert.equal(store.load().checkpoint, null)
})

test('an uncertain store read is not proof of no saved task', async () => {
  const store = {
    load: () => emptySessionMemory(),
    loadStatus: () => 'uncertain',
    save() { throw Error('unavailable') },
    clear() { throw Error('unavailable') },
  }
  let plans = 0, actions = 0
  const s = new Session({
    canPersistMemory: () => true,
    plan() { plans++; return [mark, done] },
    perform() { actions++ },
  }, () => {}, { memoryStore: store })
  configure(s)
  assert.equal(s.restoreMemoryCheckpoint(), false)
  await s.submit('Inspect layout')
  assert.equal(s.state.phase, 'paused')
  assert.match(s.state.text, /could not be cleared/)
  assert.equal(plans, 0)
  assert.equal(actions, 0)
})

test('revision does not regain persistent-memory eligibility after typed history is truncated', async () => {
  const store = fixture()
  const s = new Session({
    canPersistMemory: () => true,
    plan({ observe }) { observe({ hash: 'edit' }); return [{ name: 'type', text: 'fictional sample content' }] },
    perform() {},
  }, () => {}, { memoryStore: store, roundsPerCheckpoint: 1, maxRounds: 5 })
  configure(s)
  await s.submit('Edit sample')
  assert.equal(s.state.phase, 'paused')
  assert.equal(s.task.memoryHadType, true)
  // Exercise the capped carried-history boundary without 25 UI actions.
  s.task.history.push(...Array.from({ length: 25 }, () => ({ ...mark })))
  s.task.recordedSteps.push(...Array.from({ length: 25 }, () => ({ name: 'mark' })))
  s.task.spentSteps = s.task.history.length
  s.task.roundLimit = 3
  s.host.plan = ({ observe }) => { observe({ hash: 'fresh' }); return [done] }
  await s.submit('Revise: inspect footer')
  assert.equal(s.state.phase, 'done')
  assert.deepEqual(store.load(), emptySessionMemory())
})

test('a keyboard correction cannot make a spoken goal eligible for storage', async () => {
  const store = fixture()
  const s = new Session({
    canPersistMemory: () => true,
    plan({ observe }) { observe({ hash: 'fresh' }); return [mark] },
    perform() {},
  }, () => {}, { memoryStore: store, roundsPerCheckpoint: 1, maxRounds: 5 })
  configure(s)
  await s.submit('Inspect sample layout', { voice: true })
  assert.equal(s.state.phase, 'paused')
  await s.submit('Revise: inspect footer')
  assert.equal(s.task.memoryExcluded, true)
  assert.deepEqual(store.load(), emptySessionMemory())
})

test('six completed tasks leave only the last four in RAM and none on restart', async () => {
  const store = fixture()
  const host = { canPersistMemory: () => true,
    plan({observe}) { observe({hash:'sample'}); return [done] }, perform() {} }
  const session = new Session(host,()=>{},{memoryStore:store})
  configure(session)
  for (let n=0;n<6;n++) await session.submit('Inspect panel '+n)
  assert.deepEqual(session.memory.map(m=>m.goal),[2,3,4,5].map(n=>'Inspect panel '+n))
  assert.deepEqual(store.load(), {version:1,checkpoint:null})
  const fresh = new Session(host,()=>{},{memoryStore:store})
  assert.deepEqual(fresh.memory,[])
  assert.equal(fresh.hasStoredCheckpoint,false)
})

test('stopping, forgetting, or starting a new task invalidates a saved checkpoint', async () => {
  for (const op of ['stop','forget','new']) {
    const store=fixture()
    const session=new Session({canPersistMemory:()=>true,
      plan({goal,observe}) { observe({hash:goal}); return goal==='Inspect unrelated menu' ? [done] : [mark] },
      perform() {}},()=>{}, {memoryStore:store,roundsPerCheckpoint:1,maxRounds:5})
    configure(session)
    await session.submit('Inspect current menu')
    assert.ok(store.load().checkpoint, op)
    if(op==='new') await session.submit('New task: Inspect unrelated menu')
    else session[op]()
    assert.deepEqual(store.load(),{version:1,checkpoint:null},op)
  }
})
