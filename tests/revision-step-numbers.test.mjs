import test from 'node:test'
import assert from 'node:assert/strict'
import { Session, defaults } from '../src/session.mjs'
import { buildCompactedHistoryPayload } from '../src/context-compaction.mjs'
import { requestText } from '../desktop/vision.mjs'

test('revision reports progress and planner history at the original step numbers', async () => {
  let n = 0, firstRevised
  const session = new Session({
    plan(task) {
      n++
      task.observe({hash: 'fixture-' + n})
      if (n === 31) firstRevised = JSON.parse(requestText(task))
      return n <= 31
        ? [{name:'mark', x:n*10, y:100, note:'row-'+n}]
        : [{name:'done', text:'Observed all rows'}]
    },
    perform() {},
  }, () => {}, { roundsPerCheckpoint: 30 })
  session.config = {...defaults, mode:'vision', quick:false, reviseGoal:true, speed:'fast'}
  await session.submit('Inspect synthetic rows in order')
  assert.equal(session.state.step, 30)
  await session.submit('Revise: preserve the order')
  assert.equal(session.state.step, 30)
  await session.resume()
  assert.equal(session.state.step, 31)
  assert.equal(firstRevised.totalCompletedActions, 30)
  assert.deepEqual(firstRevised.compactedMilestones.map(m => m.split(' ')[0]), ['#1','#2','#3','#4','#5','#6'])
  assert.match(firstRevised.earlierActionsSummary.find(v => v.includes('[row-7]')), /^7\. /)
  assert.equal(firstRevised.completedActions.length, 12)
})

test('short post-revision history has the original total, with no change to untruncated payloads', () => {
  const history = [{ name: 'wait', ms: 50 }]
  assert.deepEqual(buildCompactedHistoryPayload(history), { completedActions: history })
  assert.deepEqual(buildCompactedHistoryPayload(history, {stepOffset: 9}), {
    completedActions: history, totalCompletedActions: 10,
  })
  const long = Array.from({length:50}, (_, i) => ({name:'wait',ms:50,note:'step-'+i}))
  const payload = buildCompactedHistoryPayload(long, {stepOffset:24})
  assert.equal(payload.totalCompletedActions,74)
  assert.match(payload.earlierActionsSummary.find(v => v.includes('[step-2]')), /^27\. /)
  assert.match(payload.compactedMilestones[0], /^#25 /)
})
