import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Session } from '../src/session.mjs'
import { infer, requestText } from '../desktop/vision.mjs'
import { gateOnlyDraft, speechDraft } from '../desktop/incremental.mjs'
import { SpeechTurns } from '../desktop/duplex.mjs'
import { createSessionStore } from '../desktop/session-store.mjs'
import { createTaskMemoryControl, fullDestination, TASK_MEMORY_FORMAT } from '../desktop/task-memory-control.mjs'

const done = { name: 'done', text: 'OK' }
const annotation = { name: 'mark', x: 125, y: 250, shape: 'circle' }
const model = { slot: 'primary', model: 'fixture-a', endpoint: 'https://one.invalid/v1' }
const draft = { title: 'Saved title', summary: 'FIXTURE-SAVED-TEXT' }
const posix = process.platform !== 'win32'

function rig(t, { root, script = () => [done], memoryStore } = {}) {
  root ??= mkdtempSync(join(realpathSync(tmpdir()), 'skydive-summaries-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const directory = join(root, 'saved-summaries')
  const current = { ...model }
  const sent = []
  const session = new Session({
    perform() {},
    async plan(task) {
      task.observe({ hash: 'frame-' + sent.length })
      sent.push(JSON.parse(requestText(task)))
      return script(task, { control, current, session, sent })
    },
  }, () => {}, memoryStore ? { memoryStore } : {})
  Object.assign(session.config, { desktop: false, mode: 'vision' })
  const store = createSessionStore({ directory, format: TASK_MEMORY_FORMAT })
  const control = createTaskMemoryControl({ session, store, destination: () => ({ ...current }) })
  const save = () => {
    control.setEnabled(true)
    return control.add(draft).items[0]
  }
  const attach = item => control.attach({ ...item, shownTo: control.status().destination })
  const run = async text => {
    await session.submit(text)
    return sent.at(-1)
  }
  return { root, directory, session, control, current, sent, save, attach, run }
}

test('off by default: nothing is read, saved or attached', { skip: !posix }, async t => {
  const r = rig(t)
  assert.equal(r.control.status().enabled, false)
  assert.throws(() => r.control.add(draft), /TASK_MEMORY_DISABLED/)
  assert.throws(() => r.control.attach({ id: 'x', revision: 1, shownTo: model }), /TASK_MEMORY_DISABLED/)
  assert.equal((await r.run('Inspect a sample')).savedSummary, undefined)
})

test('saving does not send; attaching sends the exact text to the next new task only', { skip: !posix }, async t => {
  const r = rig(t)
  const item = r.save()
  assert.equal((await r.run('First task')).savedSummary, undefined)
  r.attach(item)
  const request = await r.run('Second task')
  assert.equal(request.savedSummary.title, draft.title)
  assert.equal(request.savedSummary.text, draft.summary)
  const after = await r.run('Third task')
  assert.equal(after.savedSummary, undefined)
  assert.ok(!JSON.stringify(after).includes(draft.summary), 'not carried by recent tasks')
  assert.equal(r.control.status().attached, null)
})

test('a destination or revision other than the one shown cannot be attached', { skip: !posix }, t => {
  const r = rig(t)
  const item = r.save()
  assert.throws(() => r.control.attach({ ...item, shownTo: { ...model, model: 'other' } }), /CHANGED/)
  assert.throws(() => r.attach({ ...item, revision: 2 }), /CHANGED/)
  assert.throws(() => r.attach({ ...item, title: 'Different title' }), /CHANGED/)
  assert.throws(() => r.attach({ ...item, summary: 'Different text' }), /CHANGED/)
  assert.equal(r.control.status().attached, null)
})

test('a replacement with the same revision cannot reuse consent', { skip: !posix }, async t => {
  const r = rig(t)
  const item = r.save()
  r.attach(item)
  const file = join(r.directory, 'summaries.json')
  const state = JSON.parse(readFileSync(file, 'utf8'))
  state.items[0].summary = 'Other words'
  writeFileSync(file, JSON.stringify(state))
  assert.equal((await r.run('Next task')).savedSummary, undefined)
  assert.equal(r.control.status().attached, null)
})

test('a failed plan releases its attachment', { skip: !posix }, async t => {
  const r = rig(t, { script() { throw Error('Planner unavailable') } })
  r.attach(r.save())
  await r.run('Example task')
  assert.equal(r.session.state.phase, 'error')
  assert.equal(r.control.status().attached, null)
})

const invalidations = {
  'editing the summary': (r, item) => r.control.edit({ id: item.id, revision: 1, title: 'New', summary: 'Other words' }),
  'deleting the summary': (r, item) => r.control.remove(item.id),
  'clearing all': r => r.control.clearAll(),
  'turning the feature off': r => r.control.setEnabled(false),
  'changing the model': r => { r.current.model = 'fixture-b'; r.control.revalidate() },
  'changing the endpoint': r => { r.current.endpoint = 'https://two.invalid/v1'; r.control.revalidate() },
  'reset': r => { r.session.forget() },
  'detaching': r => r.control.detach(),
}
for (const [name, invalidate] of Object.entries(invalidations)) {
  test('before the task, ' + name + ' drops the attachment', { skip: !posix }, async t => {
    const r = rig(t)
    const item = r.save()
    r.attach(item)
    invalidate(r, item)
    assert.equal(r.session.pendingAttachment, null)
    Object.assign(r.current, model)
    const request = await r.run('Next task')
    assert.equal(request.savedSummary, undefined)
    assert.ok(!JSON.stringify(request).includes(draft.summary))
  })

  if (name === 'reset') continue
  test('between two requests of one task, ' + name + ' stops it being sent', { skip: !posix }, async t => {
    let item
    const r = rig(t, {
      script(task, { sent }) {
        if (sent.length > 1) return [done]
        invalidate(r, item)
        Object.assign(r.current, model)
        return [annotation]
      },
    })
    item = r.save()
    r.attach(item)
    await r.run('Two step task')
    assert.equal(r.sent.length, 2)
    assert.equal(r.sent[0].savedSummary.text, draft.summary)
    assert.equal(r.sent[1].savedSummary, undefined)
  })
}

test('starting another kind of task drops an unused attachment', { skip: !posix }, async t => {
  const r = rig(t)
  r.attach(r.save())
  await r.session.submitActions([annotation])
  assert.equal((await r.run('Next task')).savedSummary, undefined)
})

test('reset keeps saved summaries and a restart recovers neither attachment nor consent', { skip: !posix }, async t => {
  const first = rig(t)
  const item = first.save()
  first.attach(item)
  first.session.forget()
  assert.equal(first.control.status().items.length, 1)
  first.attach(item)

  const second = rig(t, { root: first.root })
  const state = second.control.status()
  assert.equal(state.enabled, true)
  assert.equal(state.attached, null)
  assert.equal(state.items[0].summary, draft.summary)
  assert.equal((await second.run('After restart')).savedSummary, undefined)
  assert.ok(!/approv|attach|pending/i.test(readFileSync(join(second.directory, 'summaries.json'), 'utf8')))
})

test('a task with an attachment leaves no recovery checkpoint', { skip: !posix }, async t => {
  const saves = []
  let state = { version: 1, checkpoint: null }
  const memoryStore = { load: () => state, save: value => { saves.push(JSON.stringify(value)); state = value }, clear() {} }
  const r = rig(t, { memoryStore, script: () => [annotation] })
  r.session.roundsPerCheckpoint = 1
  r.attach(r.save())
  await r.run('Long task')
  assert.equal(r.session.state.phase, 'paused')
  assert.equal(state.checkpoint, null)
  assert.ok(!saves.join().includes(draft.summary))
})

test('a damaged file is never overwritten, and clearing it still works', { skip: !posix }, t => {
  const r = rig(t)
  r.save()
  const file = join(r.directory, 'summaries.json')
  writeFileSync(file, '{damaged', { mode: 0o600 })
  assert.equal(r.control.status().warning, 'unavailable')
  assert.throws(() => r.control.add(draft), /UNAVAILABLE/)
  assert.equal(readFileSync(file, 'utf8'), '{damaged')
  r.control.clearAll()
  assert.equal(r.control.status().warning, null)
  assert.equal(r.control.add(draft).items.length, 1)
})

function checkpointStore() {
  let state = { version: 1, checkpoint: null }
  return { load: () => state, save: value => { state = value }, clear() { state = { version: 1, checkpoint: null } } }
}

test('detaching later keeps the task without a checkpoint, also after a correction', { skip: !posix }, async t => {
  const memoryStore = checkpointStore()
  const r = rig(t, {
    memoryStore,
    script(task, { control }) {
      control.detach()
      return [annotation]
    },
  })
  r.session.roundsPerCheckpoint = 1
  r.session.config.reviseGoal = true
  r.attach(r.save())
  await r.run('Long task')
  assert.equal(r.session.state.phase, 'paused')
  assert.equal(memoryStore.load().checkpoint, null)
  assert.equal(r.control.status().attached, null)
  const sentBefore = r.sent.length
  await r.run('Revise: inspect the second sample')
  await r.session.resume()
  assert.ok(r.sent.length > sentBefore, 'the corrected task planned again')
  assert.equal(r.sent.at(-1).savedSummary, undefined)
  assert.equal(memoryStore.load().checkpoint, null)
  assert.deepEqual(r.session.memory, [])
})

test('a correction of the same task keeps the confirmed summary', { skip: !posix }, async t => {
  const r = rig(t, { script: () => [annotation] })
  r.session.roundsPerCheckpoint = 1
  r.session.config.reviseGoal = true
  r.attach(r.save())
  await r.run('Long task')
  await r.run('Revise: inspect the second sample')
  await r.session.resume()
  assert.equal(r.sent.length, 2)
  assert.equal(r.sent[1].savedSummary.text, draft.summary)
})

for (const [name, options] of Object.entries({
  'a Live or Realtime task': { live: { settle() {} } },
  'a preplanned voice task': { voice: true, flow: { hold: false, wait: async () => {} } },
})) {
  test(name + ' never receives the summary and gives the consent back', { skip: !posix }, async t => {
    const r = rig(t)
    r.attach(r.save())
    await r.session.submit('Spoken request', options)
    if (!options.live) assert.ok(r.sent.length > 0, 'the route did send a request')
    for (const request of r.sent) assert.ok(!JSON.stringify(request).includes(draft.summary))
    assert.equal(r.control.status().attached, null)
    assert.equal((await r.run('Next task')).savedSummary, undefined)
  })
}

test('the plan made while the person speaks never carries the summary', { skip: !posix }, t => {
  const r = rig(t)
  r.attach(r.save())
  const request = requestText(speechDraft({
    goal: 'Spoken request', settings: r.session.config, memory: [], activity: {}, controls: undefined,
  }))
  assert.ok(!request.includes(draft.summary))
  const main = readFileSync(new URL('../desktop/main.mjs', import.meta.url), 'utf8')
  const prepare = main.slice(main.indexOf('function prepareSpeech'), main.indexOf('function bindReview'))
  assert.match(prepare, /session\.pendingAttachment\) return/)
  assert.match(prepare, /speechDraft\(/)
  assert.doesNotMatch(prepare, /attachment:|savedSummary/)
})

test('Live, Realtime and duplex sources never touch saved summaries', () => {
  for (const file of ['openai-realtime.mjs', 'duplex.mjs', 'live/session.mjs', 'live/tools.mjs', 'live/index.mjs']) {
    const source = readFileSync(new URL('../desktop/' + file, import.meta.url), 'utf8')
    assert.doesNotMatch(source, /savedSummary|taskMemory|task-memory|Attachment/, file)
  }
})

for (const [name, start] of Object.entries({
  'a new request': r => r.session.submit('New task: unrelated second task'),
  'a list of actions': r => r.session.submitActions([annotation]),
})) {
  test('over a paused task, ' + name + ' takes the consent back', { skip: !posix }, async t => {
    const r = rig(t, { script: () => [annotation] })
    r.session.roundsPerCheckpoint = 1
    r.attach(r.save())
    await r.run('First long task')
    assert.equal(r.session.state.phase, 'paused')
    assert.equal(r.control.status().attached?.id !== undefined, true)
    const before = r.sent.length
    await start(r)
    assert.equal(r.control.status().attached, null)
    for (const request of r.sent.slice(before)) assert.equal(request.savedSummary, undefined)
  })
}

const viaHttp = responses => ({ ...model, model: 'fixture-a', token: 'dummy', responses: new URL(responses) })

test('a retry after the attachment is revoked is not sent', { skip: !posix }, async t => {
  process.env.SKYDIVE_QUOTA_RETRY_MS = '0'
  t.after(() => delete process.env.SKYDIVE_QUOTA_RETRY_MS)
  const bodies = []
  let failure
  const r = rig(t)
  r.session.host.plan = (task, signal) => {
    task.observe({ hash: 'retry' })
    return infer(viaHttp('https://one.invalid/v1/responses'), task, 'data:image/png;base64,AA==', signal,
      async (...args) => {
        bodies.push(JSON.stringify(args))
        r.control.detach()
        return new Response('{}', { status: 429 })
      }).catch(error => {
      failure = error
      throw error
    })
  }
  r.attach(r.save())
  await r.session.submit('Task with a summary')
  assert.equal(bodies.length, 1, 'the second attempt never leaves')
  assert.match(failure.message, /摘要/)
})

test('a background search takes the consent back', { skip: !posix }, async t => {
  const r = rig(t)
  r.attach(r.save())
  await r.session.submit('search example.com in the background for news')
  assert.equal(r.control.status().attached, null)
})

test('the destination is the address the request goes to, without credentials', () => {
  const to = { slot: 'primary', model: 'm', endpoint: 'https://host.invalid' }
  const at = (url, extra) => fullDestination(to, { responses: new URL(url), ...extra }).endpoint
  assert.equal(at('https://user:secret@host.invalid/team-a/v1/responses'), 'https://host.invalid/team-a/v1/responses')
  assert.notEqual(at('https://host.invalid/team-a/v1/responses'), at('https://host.invalid/team-b/v1/responses'))
  assert.equal(at('https://host.invalid/v1/responses', { textOnly: true }), 'https://host.invalid/v1/chat/completions')
  assert.equal(fullDestination(null, {}), null)
})

test('the fixed providers are shown with the path the request uses', () => {
  const at = (slot, modelName) =>
    fullDestination({ slot, model: modelName, endpoint: 'https://fixed.invalid' }, { model: modelName }).endpoint
  assert.equal(at('deepseek', 'd'), 'https://fixed.invalid/chat/completions')
  assert.equal(at('anthropic', 'a'), 'https://fixed.invalid/v1/messages')
  assert.equal(at('gemini', 'gemini-x'), 'https://fixed.invalid/v1beta/models/gemini-x')
})

test('a pending summary keeps the incomplete-speech gate and starts no voice flow', () => {
  const submitted = []
  const turns = new SpeechTurns({
    prepare: () => gateOnlyDraft(),
    preview: { cancel() {}, partial() {}, seal() {} }, timing() {}, takeover() {}, transcript() {}, incomplete() {},
    submit: text => submitted.push(text),
  })
  turns.local('Click Help then', true)
  assert.deepEqual(submitted, [], 'a dangling sentence waits for the rest')
  turns.local('close the window', true)
  assert.equal(submitted.length, 1)
  const main = readFileSync(new URL('../desktop/main.mjs', import.meta.url), 'utf8')
  assert.match(main, /session\.pendingAttachment\) return gateOnlyDraft\(\)/)
  assert.match(main, /!turn\.draft \|\|\s+turn\.draft\.gateOnly/)
})

test('watching a region takes the pending consent back', { skip: !posix }, async t => {
  const r = rig(t)
  r.attach(r.save())
  await r.session.observeRegion(async () => 'seen')
  assert.equal(r.control.status().attached, null)
  assert.equal(r.session.pendingAttachment, null)
})

test('restoring a checkpoint takes the pending consent back', { skip: !posix }, async t => {
  const memoryStore = checkpointStore()
  const first = rig(t, { memoryStore, script: () => [annotation] })
  first.session.roundsPerCheckpoint = 1
  await first.run('Paused task')
  assert.ok(memoryStore.load().checkpoint, 'the paused task was saved')
  const r = rig(t)
  r.attach(r.save())
  r.session.setMemoryStore(memoryStore, { restoreCheckpoint: true })
  assert.ok(r.session.task, 'the checkpoint was restored')
  assert.equal(r.control.status().attached, null)
  assert.equal(r.session.pendingAttachment, null)
})

test('an invalidated pending summary leaves the next task ordinary', { skip: !posix }, async t => {
  const memoryStore = checkpointStore()
  const r = rig(t, { memoryStore })
  const item = r.save()
  r.attach(item)
  r.control.remove(item.id)
  assert.equal(r.session.pendingAttachment, null)
  await r.run('Ordinary task')
  assert.equal(r.session.memory.length, 1, 'recorded in recent tasks')
})

test('revising a paused task keeps a summary waiting for the next one', { skip: !posix }, async t => {
  const r = rig(t, { script: () => [annotation] })
  r.session.roundsPerCheckpoint = 1
  r.session.config.reviseGoal = true
  await r.run('Long task')
  r.attach(r.save())
  await r.run('Revise: inspect the second sample')
  assert.notEqual(r.control.status().attached, null)
  assert.notEqual(r.session.pendingAttachment, null)
  await r.session.resume()
  assert.equal(r.sent.at(-1).savedSummary, undefined)
  const next = await r.run('New task: unrelated work')
  assert.equal(next.savedSummary.text, draft.summary)
})
