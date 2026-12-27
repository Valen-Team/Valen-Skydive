import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { once } from 'node:events'
import test from 'node:test'
import { start } from '../tools/demo.mjs'
import { MAX_PARAM_VALUE_LEN, WORKFLOW_ACTION_NAMES } from '../src/workflows.mjs'
import { rehearsalCopy } from '../ui/workflow-rehearsal-copy.mjs'
import { planRehearsal, rehearsalTemplate, sampleValues } from '../ui/workflow-rehearsal-plan.mjs'

const workflow = {
  id: 'poster',
  name: 'Poster',
  scope: 'desktop',
  params: [
    { name: 'title', label: 'Título', required: true },
    { name: 'color', defaultValue: 'Saved value' },
  ],
  steps: [
    { name: 'click', target: '{{color}}', expectedEffect: 'Selected {{color}}' },
    { name: 'type', text: '{{title}}' },
    { name: 'wait', ms: 700 },
  ],
}

test('rehearsal uses examples, never fills saved defaults or changes the original workflow', () => {
  const input = structuredClone(workflow)
  const template = rehearsalTemplate(input)
  const values = sampleValues(template, 'Example')
  const plan = planRehearsal(template, values)
  assert.deepEqual(input, workflow)
  assert.equal(JSON.stringify({ template, plan }).includes('Saved value'), false)
  assert.equal(plan.mode, 'canvas')
  assert.equal(plan.scopeMismatch, true)
  assert.equal(planRehearsal(template, values, true).scopeMismatch, false)
  assert.equal(plan.waitMs, 700)
  assert.equal(plan.pending, 0)
  assert.equal(plan.required, 1)
  assert.equal(plan.review, 2)
  assert.deepEqual(plan.steps[0].checks, ['variable'])
  assert.deepEqual(plan.steps[1].checks, ['focus'])
  assert.equal(plan.steps[0].preview.expectedEffect, 'Selected Example 2')
  assert.equal(plan.steps[1].preview.text, 'Example 1')
  assert.deepEqual(plan.params.map(p => p.usedBy), [[1], [0]])
})

test('missing and malformed examples only block the steps that use them', () => {
  const template = rehearsalTemplate(workflow)
  for (const bad of ['', '   ', 'line\nbreak', 'a'.repeat(MAX_PARAM_VALUE_LEN + 1)]) {
    const plan = planRehearsal(template, { title: bad, color: 'Blue' })
    assert.equal(plan.pending, 1)
    assert.equal(plan.steps[0].preview.target, 'Blue')
    assert.equal(plan.steps[1].preview, null)
    assert.deepEqual(plan.steps[1].pending, ['title'])
    assert.equal(plan.steps[2].preview.ms, 700)
  }
  const sensitive = planRehearsal(template, { color: 'a'.repeat(241), title: 'Demo' })
  assert.equal(sensitive.params[1].problem, 'sensitive')
  assert.equal(sensitive.steps[0].preview, null)
  const inherited = Object.create({ title: 'not supplied', color: 'not supplied' })
  assert.equal(planRehearsal(template, inherited).pending, 2)
})

test('substitution failures stay local and replacement text is not expanded recursively', () => {
  const template = rehearsalTemplate(workflow)
  const plan = planRehearsal(template, { title: '{{color}}', color: 'Blue '.repeat(50) })
  assert.equal(plan.steps[0].problem, 'substitution')
  assert.equal(plan.steps[1].preview.text, '{{color}}')
  assert.equal(plan.pending, 1)
})

test('separate examples cannot assemble a sensitive preview payload', () => {
  const template = rehearsalTemplate({
    name: 'Draft',
    steps: [{ name: 'type', text: '{{prefix}}{{suffix}}' }, { name: 'wait', ms: 700 }],
  })
  const plan = planRehearsal(template, { prefix: 'a'.repeat(60), suffix: 'b'.repeat(60) })
  assert.ok(plan.params.every(param => !param.problem))
  assert.equal(plan.steps[0].problem, 'sensitive')
  assert.equal(plan.steps[0].preview, null)
  assert.equal(plan.steps[1].preview.ms, 700)
  assert.equal(plan.pending, 1)
})

test('review covers relative positions, message recipient, text and per-step dependencies', () => {
  const template = rehearsalTemplate({
    name: 'Draft',
    steps: [
      { name: 'click', relativePos: { x: 20, y: 30 } },
      { name: 'key', key: 'enter', messageReview: { recipient: '{{who}}', text: 'Hello {{who}}' } },
    ],
  })
  const plan = planRehearsal(template, { who: 'Example' })
  assert.deepEqual(plan.params[0].usedBy, [1])
  assert.deepEqual(plan.steps[0].checks, ['position'])
  assert.deepEqual(plan.steps[1].checks, ['message', 'focus'])
  assert.equal(plan.steps[1].preview.messageReview.recipient, 'Example')
  assert.equal(plan.steps[1].preview.messageReview.text, 'Hello Example')
  assert.equal(plan.scopeMismatch, false)
  assert.equal(planRehearsal(template).steps[1].preview, null)
})

test('all supported workflow actions have a label in each panel locale', () => {
  for (const lang of ['pt', 'es', 'en', 'zh']) {
    const copy = rehearsalCopy(lang)
    for (const name of WORKFLOW_ACTION_NAMES) assert.ok(copy[name], name)
    assert.ok(copy.open)
  }
})

const executablePath = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find(path => path && existsSync(path))

test('Chrome rehearses a saved workflow locally, supports keyboard exit and drops temporary values', {
  skip: !executablePath && 'No local Chromium binary found',
}, async t => {
  const { chromium } = await import('playwright-core')
  const server = start(0)
  t.after(() => server.close())
  await once(server, 'listening')
  const browser = await chromium.launch({ executablePath })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 }, locale: 'pt-BR' })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const key = 'skydive_workflows_v1'
  const stored = structuredClone(workflow)
  stored.steps[0].relativePos = { x: 0, y: 1000 }
  const store = JSON.stringify({ version: 1, workflows: [stored] })
  await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [key, store])
  await page.goto('http://127.0.0.1:' + server.address().port + '/ui/index.html?lang=pt-BR')
  await page.waitForSelector('body[data-ready=yes]')
  await page.locator('#workflowsBtn').click()
  const trigger = page.locator('[data-wf-action="rehearse"]')
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: 'Poster' })
  await dialog.waitFor()
  assert.match(await dialog.innerText(), /Troque de modo/)
  assert.match(await dialog.innerText(), /Selected Exemplo 2/)
  assert.match(await dialog.locator('figcaption').innerText(), /X 0% · Y 100%/)
  await dialog.getByRole('button', { name: 'Editar exemplo' }).click()
  assert.equal(await dialog.getByLabel('color').evaluate(el => el === document.activeElement), true)
  const title = dialog.getByLabel('Título', { exact: false })
  await title.fill('')
  assert.equal(await title.getAttribute('aria-invalid'), 'true')
  await dialog.getByRole('button', { name: 'Avançar' }).click()
  assert.match(await dialog.innerText(), /Exemplos pendentes/)
  await dialog.locator('summary').click()
  await dialog.getByRole('button', { name: 'Editar exemplo' }).click()
  assert.equal(await title.evaluate(el => el === document.activeElement), true)
  await title.fill('<b>Fictício</b>')
  assert.equal(await dialog.locator('dd').innerText(), '<b>Fictício</b>')
  assert.equal(await dialog.locator('b').count(), 0)
  await dialog.getByRole('button', { name: 'Resumo' }).click()
  assert.match(await dialog.innerText(), /700 ms/)
  await dialog.getByRole('button', { name: '2 · Digitar' }).click()
  await page.setViewportSize({ width: 340, height: 570 })
  assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), true)
  assert.equal(await dialog.locator('.wfr-scroll').evaluate(el => el.scrollWidth <= el.clientWidth), true)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  assert.equal(await trigger.evaluate(el => el === document.activeElement), true)
  await trigger.click()
  await dialog.locator('summary').click()
  assert.equal(await title.inputValue(), 'Exemplo 1')
  await dialog.getByRole('button', { name: 'Fechar' }).click()
  assert.equal(await page.evaluate(key => localStorage.getItem(key), key), store)
  assert.deepEqual(errors, [])
})

test('optional placeholders without defaults can stay empty in a rehearsal', () => {
  const template = rehearsalTemplate({
    name: 'Report',
    params: [
      { name: 'note', required: false },
      { name: 'saved', required: false, defaultValue: 'Private default' },
    ],
    steps: [
      { name: 'type', text: 'Report{{note}}' },
      { name: 'type', text: '{{heading}}:{{note}}' },
      { name: 'type', text: 'Saved: {{saved}}' },
      { name: 'type', text: '{{note}}' },
    ],
  })
  for (const values of [{}, { note: '' }, Object.create({ note: 'inherited' })]) {
    const plan = planRehearsal(template, values)
    assert.equal(plan.params.find(p => p.name === 'note').problem, null)
    assert.equal(plan.steps[0].preview?.text, 'Report')
    assert.deepEqual(plan.steps[1].pending, ['heading'])
    assert.deepEqual(plan.steps[2].pending, ['saved'])
    assert.equal(plan.steps[3].problem, 'substitution') // Empty type actions are still invalid
    assert.equal(JSON.stringify({ template, plan }).includes('Private default'), false)
  }
  assert.equal(planRehearsal(template, { note: '!', heading: 'A' }).steps[1].preview.text, 'A:!')
  assert.equal(planRehearsal(template, { note: 'a'.repeat(241) }).steps[0].problem, 'pending')
})
