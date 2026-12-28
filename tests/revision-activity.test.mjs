import test from 'node:test'
import assert from 'node:assert/strict'
import { Session, defaults } from '../src/session.mjs'

async function run(revise) {
  let calls = 0, dispatched = 0
  const pauses = []
  let meter
  const session = new Session({
    plan(task) {
      calls++
      task.observe({ hash: 'fixture-' + calls })
      const settle = task.activity.request()
      if (calls === 2) meter = settle
      else settle({ input_tokens: 10, output_tokens: 2 })
      return calls <= 3
        ? [{ name: 'mark', x: calls * 10, y: 100 }]
        : [{ name: 'done', text: 'Observed all rows' }]
    },
    perform() { dispatched++ },
  }, state => {
    if (state.phase === 'paused') pauses.push(state.report)
  }, { roundsPerCheckpoint: 2 })
  session.config = { ...defaults, mode: 'vision', quick: false, reviseGoal: true, speed: 'fast' }

  await session.submit('Inspect synthetic rows in order', { budget: { unit: 'calls', limit: 8 } })
  assert.equal(session.state.phase, 'paused')
  const activity = session.task.activity
  if (revise) {
    await session.submit('Revise: preserve the order')
    assert.notEqual(session.task.activity, activity, 'old voice/yield identity is retired')
  }
  meter({ input_tokens: 10, output_tokens: 2 })
  await session.resume()
  assert.equal(session.state.phase, 'done')
  assert.equal(dispatched, 3)
  assert.equal(calls, 4)
  return { report: session.state.report, pauses }
}

test('revising a task retains metering, step identities and budget across late settlement', async () => {
  const control = await run(false)
  const revised = await run(true)
  for (const { report } of [control, revised]) {
    assert.equal(report.actions, 3)
    assert.equal(report.requests.length, 4)
    assert.deepEqual(report.tokens, { input: 40, output: 8, total: 48 })
    assert.equal(report.budget, '4/8 calls')
    assert.deepEqual(report.history.map(step => step.id), [1, 2, 3])
    assert.equal(report.history.length, 3)
    assert.equal(report.history.every(step => step.durationMs >= 0), true)
    assert.ok(report.elapsedMs >= report.activeMs)
  }
  assert.equal(revised.pauses.at(-1).requests.length, 2)
})
