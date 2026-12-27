import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createQuickActionRunner, createQuickActionStore } from '../desktop/quick-actions.mjs'
import { Session } from '../src/session.mjs'

const template = 'Translate the text below into {Language}:\n{clipboard}'

async function run(t, { template, clipboard = '', values = { Language: 'English' }, voice = true }) {
  const directory = mkdtempSync(join(tmpdir(), 'skydive-quick-withdrawal-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const goals = []
  const session = new Session({
    plan: (task) => {
      goals.push(task.goal)
      return [{ name: 'done', text: 'ok' }]
    },
  }, () => {})
  Object.assign(session.config, { mode: 'vision', incremental: true })
  const store = createQuickActionStore({ directory, seedStarters: false })
  const saved = store.save({ name: 'Practice', kind: 'template', template })
  const runner = createQuickActionRunner({ store, session, readClipboard: () => clipboard })
  const started = runner.trigger(saved.id, { voice })
  const result = started.status === 'needs_form' || started.token
    ? runner.submitPendingForm({ token: started.token, values, clipboardText: clipboard })
    : started
  await result.submitResult
  return { goals, phase: session.state.phase }
}

test('text pasted into a quick action never cancels it, however it reads', async (t) => {
  for (const clipboard of [
    'Copiar texto', 'Não clique em links suspeitos', 'O ônibus não para aqui. Pare', 'esquece',
    'The bus stop is closed', 'Do not click', 'No haga clic. Pare', '不要点击', '算了',
  ]) {
    const { goals, phase } = await run(t, { template, clipboard })
    assert.equal(goals.length, 1, clipboard)
    assert.match(goals[0], new RegExp(clipboard.slice(0, 6)))
    assert.equal(phase, 'done', clipboard)
  }
  assert.equal((await run(t, { template, clipboard: 'oi', values: { Language: 'cancel' } })).goals.length, 1)
})

test('a withdrawal in the action itself still cancels it', async (t) => {
  for (const command of ['Open the report, never mind', 'Abra o relatório, esquece', '打开报告，算了']) {
    const { goals } = await run(t, { template: command })
    assert.equal(goals.length, 0, command)
  }
})

// The same words, as material and as an order given while a task is running.
for (const phrase of ['Pare', 'Não clique', 'Esquece', 'Stop', 'Do not click', 'Never mind', '不要点击', '算了']) {
  test(`"${phrase}" is translated when pasted and interrupts when spoken`, async (t) => {
    const pasted = await run(t, { template, clipboard: phrase })
    assert.equal(pasted.goals.length, 1)
    assert.ok(pasted.goals[0].includes(phrase))
    assert.equal(pasted.phase, 'done')

    let planned = 0, interrupted = false
    const planning = Promise.withResolvers()
    const session = new Session({
      plan: (_task, signal) => new Promise((_resolve, reject) => {
        planned++
        signal.addEventListener('abort', () => {
          interrupted = true
          reject(signal.reason)
        })
        planning.resolve()
      }),
    }, () => {})
    Object.assign(session.config, { mode: 'vision', incremental: true })
    const task = session.submit('Translate the report', { voice: true })
    await planning.promise
    assert.equal(session.state.phase, 'thinking')
    await session.submit(phrase, { voice: true })
    await task
    assert.equal(interrupted, true)
    assert.equal(planned, 1)
    assert.ok(['idle', 'paused'].includes(session.state.phase), session.state.phase)
  })
}
