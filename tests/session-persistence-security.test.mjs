import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Session } from '../src/session.mjs'
import { createSessionStore } from '../desktop/session-store.mjs'

const done = { name: 'done', text: 'Fixture complete' }
const annotation = { name: 'mark', x: 125, y: 250, shape: 'circle' }

// The real store deliberately refuses Windows paths outside a trusted
// current-user profile. CI's TEMP may instead be on the workspace drive.
// Use a unique directory in the allowed profile rather than bypassing ACLs.
const securityTimeout = process.platform === 'win32' ? 60_000 : 10_000

function disk(t, { now = () => Date.now() } = {}) {
  const root = process.platform === 'win32'
    ? (process.env.LOCALAPPDATA || process.env.USERPROFILE)
    : tmpdir()
  assert.ok(root, 'Windows security fixture requires a current-user profile')
  const parent = mkdtempSync(join(realpathSync(root), 'skydive-session-security-'))
  t.after(() => rmSync(parent, { recursive: true, force: true }))
  const directory = join(parent, 'private-memory')
  const open = () => createSessionStore({ directory, now })
  const store = open()
  store.setEnabled(true)
  return { store, open }
}

function sessionFor(store, host, { desktop = false, roundsPerCheckpoint = 1 } = {}) {
  const session = new Session({
    focusToken: () => 'fixture-allowed-window',
    focusName: () => 'Fixture',
    canPersistMemory: () => true,
    perform: () => {},
    ...host,
  }, () => {}, { memoryStore: store, roundsPerCheckpoint, maxRounds: 4 })
  session.config = { ...session.config, mode: 'vision', desktop, speed: 'fast',
    quick: false, countdown: false, reviseGoal: true }
  return session
}

test('an excluded observation taints the whole task, including a later allowed revision', { timeout: securityTimeout }, async t => {
  const { store, open } = disk(t)
  let allowed = true
  let calls = 0
  let planning
  const entered = Promise.withResolvers()
  const release = Promise.withResolvers()
  const session = sessionFor(store, {
    canPersistMemory: () => allowed,
    async plan(task) {
      task.observe({ hash: 'fixture-' + ++calls })
      if (calls === 2) {
        entered.resolve()
        await release.promise
      }
      return [done]
    },
  }, { desktop: true, roundsPerCheckpoint: 3 })
  try {
    await session.submit('Inspect the first sample')
    assert.equal(session.state.phase, 'done')
    assert.equal(session.memory.length, 1, 'ordinary completed tasks remain available in RAM')
    assert.equal(open().load().checkpoint, null)
    assert.doesNotMatch(JSON.stringify(open().load()), /first sample/)

    planning = session.submit('Inspect the second sample')
    await entered.promise
    // The visible app was excluded for part of this task. The final app is
    // allowed again: checking only the last app would leak the earlier task.
    allowed = false
    session.observeFocus('fixture-excluded-window')
    allowed = true
    session.observeFocus('fixture-allowed-window')
    assert.equal(session.takeOver(), true)
    release.resolve()
    await planning
    assert.equal(session.state.phase, 'paused')
    assert.equal(open().load().checkpoint, null)

    await session.submit('Revise: inspect the third sample')
    assert.equal(session.state.phase, 'done')
    const saved = open().load()
    assert.equal(saved.checkpoint, null)
    const persisted = JSON.stringify(saved)
    assert.doesNotMatch(persisted, /second sample|third sample|fixture-excluded-window/)
    assert.doesNotMatch(persisted, /first sample/)
  } finally {
    release.resolve()
    session.stop()
  }
})

async function seedCheckpoint(store) {
  const session = sessionFor(store, {
    plan(task) {
      task.observe({ hash: 'first-frame' })
      return [annotation]
    },
  })
  await session.submit('Annotate the sample canvas')
  assert.equal(session.state.phase, 'paused')
  assert.ok(store.load().checkpoint, 'the ordinary paused vision task must have a checkpoint')
  // Model a process restart by constructing another Session below; no
  // explicit stop or clear is called on the previous Session.
}

test('a restored checkpoint is invalidated on disk before even the first replanning call', { timeout: securityTimeout }, async t => {
  const { store, open } = disk(t)
  await seedCheckpoint(store)
  let plans = 0
  const restored = sessionFor(open(), {
    plan(task) {
      plans++
      assert.equal(open().load().checkpoint, null, 'no crash may restore the consumed checkpoint')
      task.observe({ hash: 'fresh-frame' })
      return [done]
    },
  })
  restored.restoreMemoryCheckpoint()
  assert.equal(restored.state.phase, 'paused')
  assert.equal(plans, 0, 'restoring is not an instruction to continue')
  assert.deepEqual(restored.task.pending, [])
  assert.equal(open().load().checkpoint?.goal, 'Annotate the sample canvas')
  await restored.resume()
  assert.equal(plans, 1)
  assert.equal(restored.state.phase, 'done')
  assert.equal(open().load().checkpoint, null)
})

test('a failed checkpoint invalidation refuses restart resume before any plan or action', { timeout: securityTimeout }, async t => {
  const { store, open } = disk(t)
  await seedCheckpoint(store)
  const failingStore = {
    ...open(),
    save() { throw Error('FIXTURE_STORAGE_FAILURE') },
    clear() { throw Error('FIXTURE_STORAGE_FAILURE') },
  }
  let plans = 0
  let actions = 0
  const restored = sessionFor(failingStore, {
    plan() { plans++; return [done] },
    perform() { actions++ },
  })
  restored.restoreMemoryCheckpoint()
  assert.equal(restored.state.phase, 'paused')
  await restored.resume()
  assert.equal(plans, 0)
  assert.equal(actions, 0)
  assert.equal(restored.state.phase, 'paused')
  assert.ok(open().load().checkpoint, 'failure is not a successful clear')
})

test('rendered quick-action clipboard prose cannot become a checkpoint or leak after revision', { timeout: securityTimeout }, async t => {
  const { store, open } = disk(t)
  const entered = Promise.withResolvers()
  const release = Promise.withResolvers()
  // Intentionally ordinary-looking synthetic prose, not a token/password:
  // detecting secret-shaped strings alone is insufficient.
  const syntheticClipboard = 'orchid notebook mango'
  let plans = 0
  const session = sessionFor(store, {
    async plan(task) {
      task.observe({ hash: 'quick-action-' + ++plans })
      if (plans === 1) {
        entered.resolve()
        await release.promise
      }
      return [done]
    },
  }, { roundsPerCheckpoint: 3 })
  try {
    const work = session.submit('Summarize ' + syntheticClipboard, {
      command: 'Summarize clipboard',
      displayGoal: 'Summarize clipboard',
      historyLabel: 'Summarize clipboard',
    })
    await entered.promise
    assert.equal(session.takeOver(), true)
    release.resolve()
    await work
    assert.equal(session.state.phase, 'paused')
    assert.equal(open().load().checkpoint, null)
    await session.submit('Revise: shorten the summary')
    assert.equal(session.state.phase, 'done')
    const diskState = open().load()
    assert.equal(diskState.checkpoint, null)
    assert.doesNotMatch(JSON.stringify(diskState), /orchid notebook mango/)
  } finally {
    release.resolve()
    session.stop()
  }
})

// A user may leave the restored screen open overnight, or delete a checkpoint
// while it is paused. A stale in-memory preview is never authority to plan.
for (const scenario of ['expired', 'cleared']) {
  for (const action of ['resume', 'revise']) {
    test(`a restored but ${scenario} checkpoint cannot ${action} from a cached preview`, async t => {
      let elapsed = 0
      const { store, open } = disk(t, { now: () => Date.now() + elapsed })
      await seedCheckpoint(store)
      let plans = 0, actions = 0
      const restored = sessionFor(open(), {
        plan() { plans++; return [done] },
        perform() { actions++ },
      })
      restored.restoreMemoryCheckpoint()
      assert.equal(restored.state.phase, 'paused')
      if (scenario === 'expired') elapsed = 24 * 60 * 60 * 1000 + 1
      else open().clear()
      if (action === 'resume') await restored.resume()
      else await restored.submit('Revise: inspect the fixture footer')
      assert.equal(plans, 0)
      assert.equal(actions, 0)
      assert.equal(open().load().checkpoint, null,
        'expiry or deletion must not silently create a fresh checkpoint')
    })
  }
}
