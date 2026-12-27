import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync, readFileSync } from 'node:fs'
import { start } from '../tools/demo.mjs'
import { activityTrace, inspectSteps, stepSelection } from '../ui/activity-trace.mjs'
import { addInspector } from '../ui/activity-inspector.mjs'

test('native bridge excludes the practice inspector', () => {
  const doc = { defaultView: { sky: {} }, createElement: () => assert.fail('Native UI must not mount the inspector') }
  addInspector({ ownerDocument: doc }, { history: [{ kind: 'type', outcome: 'verified' }] }, 'pt', String)
})

test('only allowlisted kinds, outcomes, ordinal numbers and numeric times reach the trace', () => {
  const secret = 'USER CONTENT'
  const report = {
    elapsedMs: 18.8, budget: secret, prompt: secret, requests: [{ usage: secret }],
    history: [
      { id: secret, atMs: 3.5, durationMs: 4, kind: 'type', outcome: 'verified', text: secret, x: 150 },
      { kind: secret, outcome: secret, atMs: '1234', durationMs: -1, verified: true, bucket: 'verified' },
      { kind: 'constructor', outcome: '__proto__', durationMs: Infinity, atMs: NaN },
    ],
  }
  const trace = activityTrace(report)
  assert.deepEqual(trace, {
    version: 1,
    elapsedMs: 19,
    steps: [
      { index: 1, kind: 'type', outcome: 'verified', atMs: 4, durationMs: 4 },
      { index: 2, kind: 'other', outcome: 'unknown', atMs: null, durationMs: null },
      { index: 3, kind: 'other', outcome: 'unknown', atMs: null, durationMs: null },
    ],
  })
  report.history[0].kind = secret
  assert.equal(JSON.stringify(trace).includes(secret), false)
})

test('empty or legacy reports do not invent timings or exceed the retained history', () => {
  assert.deepEqual(activityTrace(null).steps, [])
  const timeline = Array.from({ length: 181 }, (_, i) => ({ kind: i ? 'drag' : 'click', outcome: 'uncertain' }))
  const trace = activityTrace({ history: [], timeline })
  assert.equal(trace.steps.length, 180)
  assert.equal(trace.steps[0].kind, 'drag')
  assert.equal(trace.steps[0].durationMs, null)
  assert.equal(inspectSteps(trace.steps).longest, null)
  assert.equal(inspectSteps(trace.steps).verified, 0)
})

test('filters and duration order preserve source order and separate zero from missing times', () => {
  const { steps } = activityTrace({ history: [
    { kind: 'click', outcome: 'executed' },
    { kind: 'click', outcome: 'verified', durationMs: 0 },
    { kind: 'drag', outcome: 'failed', durationMs: 50 },
    { kind: 'click', outcome: 'cancelled', durationMs: 50 },
  ] })
  const ids = result => result.visible.map(step => step.index)
  assert.deepEqual(ids(inspectSteps(steps, { order: 'slow' })), [3, 4, 2, 1])
  assert.deepEqual(ids(inspectSteps(steps, { kind: 'click', order: 'recent' })), [4, 2, 1])
  assert.deepEqual(ids(inspectSteps(steps)), [1, 2, 3, 4])
  const match = inspectSteps(steps, { kind: 'click', outcome: 'verified' })
  assert.equal(match.verified, 1)
  assert.equal(match.longest, 0)
  assert.deepEqual(inspectSteps(steps, { kind: 'drag', outcome: 'verified' }),
    { visible: [], verified: 0, longest: null })
})

test('list navigation stays within visible steps and leaves Escape and Tab to the browser', () => {
  assert.equal(stepSelection('Home', 2, 3), 0)
  assert.equal(stepSelection('End', 0, 3), 2)
  assert.equal(stepSelection('ArrowDown', 2, 3), 2)
  assert.equal(stepSelection('ArrowUp', 0, 3), 0)
  assert.equal(stepSelection('ArrowDown', 0, 0), null)
  assert.equal(stepSelection('Escape', 0, 3), null)
  assert.equal(stepSelection('Tab', 0, 3), null)
})

const executablePath = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find(file => file && existsSync(file))

test('practice inspector lets keyboard users filter, export and return to the activity drawer',
  { skip: executablePath ? false : 'No local Chromium binary found' }, async t => {
    const { chromium } = await import('playwright-core')
    const server = start(0)
    t.after(() => { server.closeAllConnections(); server.close() })
    await once(server, 'listening')
    const browser = await chromium.launch({ executablePath })
    t.after(() => browser.close())
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto('http://127.0.0.1:' + server.address().port + '/ui/index.html?lang=pt-BR')
    await page.waitForSelector('body[data-ready=yes]')
    await page.locator('#runDemo').click()
    await page.waitForSelector('#feedback[data-phase=done]')
    await page.locator('#runSummary').click()
    const open = page.getByRole('button', { name: 'Inspecionar etapas' })
    await open.press('Enter')
    const dialog = page.getByRole('dialog', { name: 'Detalhes da execução' })
    await dialog.waitFor()
    assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), true)
    assert.match(await dialog.innerText(), /Só na prática: JSON local/)
    const order = dialog.getByLabel('Ordem')
    assert.equal(await order.evaluate(el => el.clientWidth >= el.parentElement.clientWidth - 4), true)
    const rows = dialog.locator('.traceRow')
    assert.ok(await rows.count() > 1)
    await rows.first().focus()
    await page.keyboard.press('End')
    assert.equal(await rows.last().evaluate(el => el === document.activeElement), true)
    await page.keyboard.press('ArrowUp')
    assert.equal(await rows.nth((await rows.count()) - 2).getAttribute('aria-selected'), 'true')
    await order.selectOption('slow')
    await dialog.getByLabel('Ação').selectOption('type')
    assert.equal(await rows.count(), 1)
    assert.match(await rows.first().innerText(), /digitação/)
    const [saved] = await Promise.all([
      page.waitForEvent('download'),
      dialog.getByRole('button', { name: 'Exportar etapas exibidas' }).click(),
    ])
    const contrast = await dialog.locator('.traceSave').evaluate(el => {
      const styles = getComputedStyle(el)
      return styles.backgroundColor !== styles.color
    })
    assert.equal(contrast, true)
    assert.equal(saved.suggestedFilename(), 'open-skydive-steps.json')
    const json = readFileSync(await saved.path(), 'utf8')
    assert.doesNotMatch(json, /Golden Hour|prompt|screen|coordinates|input|keyCode/i)
    const data = JSON.parse(json)
    assert.equal(data.steps.length, 1)
    assert.equal(data.steps[0].kind, 'type')
    assert.deepEqual(Object.keys(data.steps[0]), ['index', 'kind', 'outcome', 'atMs', 'durationMs'])
    await dialog.getByRole('button', { name: 'Redefinir filtros' }).click()
    assert.ok(await rows.count() > 1)
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    assert.equal(await open.evaluate(el => el === document.activeElement), true)
    assert.deepEqual(errors, [])
  })
