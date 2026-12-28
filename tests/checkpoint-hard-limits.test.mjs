import test from 'node:test'
import assert from 'node:assert/strict'
import {Session, defaults} from '../src/session.mjs'
import {emptySessionMemory, normalizeSessionMemory} from '../src/session-memory.mjs'
import {pausedCheckpointNotice} from '../ui/composer-status.mjs'

async function run({rounds, maxRounds = 60, maxSteps = 180, stepsPerCheckpoint = 60}) {
  let data = emptySessionMemory(), calls = 0
  const store = {
    load: () => structuredClone(data),
    save(value) { data = normalizeSessionMemory(value); return true },
    clear() { data = emptySessionMemory(); return true },
  }
  const config = {...defaults,mode:'vision',quick:false,speed:'fast',reviseGoal:true}
  const options = {memoryStore:store,maxRounds,maxSteps,stepsPerCheckpoint}
  const session = new Session({
    canPersistMemory: () => true,
    plan(task) {
      ++calls
      task.observe({hash:'frame-'+calls})
      if (calls === rounds) {
        queueMicrotask(() => session.takeOver())
        return new Promise(() => {})
      }
      return [{name:'mark',x:calls*10,y:200}]
    },
    perform() {},
  }, () => {}, options)
  session.config = config
  await session.submit('Inspect the synthetic sample')
  for(let k=0;k<4&&session.state.checkpoint;k++) await session.resume()
  assert.equal(session.state.phase,'paused')
  const notice = pausedCheckpointNotice(session.state)
  const stored = Boolean(data.checkpoint)
  const persisted = session.state.checkpointPersisted
  const restarted = new Session({canPersistMemory:()=>true},()=>{},options)
  restarted.config=config
  const restored=restarted.restoreMemoryCheckpoint()
  assert.equal(notice.kind,persisted?'saved':'warning')
  assert.equal(restored,persisted)
  assert.equal(stored,persisted)
  assert.equal(restarted.state.phase,persisted?'paused':'idle')
  if (restored) restarted.stop()
  session.stop()
  return restored
}

test('last usable round remains recoverable; exhausted round cannot be advertised', async () => {
  assert.equal(await run({rounds:59}),true)
  assert.equal(await run({rounds:60}),false)
})

test('hard step cap is handled like the round cap, without raising the limit', async () => {
  assert.equal(await run({rounds:2,maxSteps:2,stepsPerCheckpoint:2}),true)
  assert.equal(await run({rounds:3,maxSteps:2,stepsPerCheckpoint:2}),false)
})
