import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { once } from 'node:events'
import { start } from '../tools/demo.mjs'
import { validateQuickAction, QUICK_ACTION_SCHEMA_VERSION } from '../src/quick-actions.mjs'
import { validateWorkflow } from '../src/workflows.mjs'

const executablePath = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  '/usr/bin/google-chrome', '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find(path => path && existsSync(path))
const options = { skip: !executablePath && 'No local Chromium binary found' }

async function openApp(t, actions, workflows = []) {
  const { chromium } = await import('playwright-core')
  const server = start(0)
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const browser = await chromium.launch({ executablePath })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1120, height: 820 }, locale: 'en-US' })
  const origin = 'http://127.0.0.1:' + server.address().port
  await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort())
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  t.after(() => assert.deepEqual(errors, []))
  page.setDefaultTimeout(15_000)
  await page.addInitScript(({ actions, workflows }) => {
    if (localStorage.getItem('skydive_quick_actions_v1') === null)
      localStorage.setItem('skydive_quick_actions_v1', JSON.stringify(actions))
    if (localStorage.getItem('skydive_workflows_v1') === null)
      localStorage.setItem('skydive_workflows_v1', JSON.stringify(workflows))
    window.clipboardReads = 0
    window.clipboardValue = 'A short synthetic sentence'
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      readText: async () => {
        window.clipboardReads++
        if (window.clipboardValue === null) throw new Error('Clipboard permission denied')
        return window.clipboardValue
      },
    } })
  }, {
    actions: { version: QUICK_ACTION_SCHEMA_VERSION, actions: actions.map(a => validateQuickAction(a)) },
    workflows: { version: 1, workflows: workflows.map(w => validateWorkflow(w)) },
  })
  await page.goto(origin + '/ui/index.html?lang=en')
  await page.waitForSelector('body[data-ready=yes]')
  return page
}

test('browser shortcuts run their bound workflow by ID, using saved defaults and prompting only for missing parameters', options, async t => {
  const page = await openApp(t, [{
    id: 'shortcut', name: 'Make my board', kind: 'workflow', workflowId: 'weekly', pinned: true,
    defaultParams: { topic: 'Weekly' },
  }], [
    { id: 'other', name: 'Make my board', steps: [{ name: 'wait', ms: 350 }] },
    {
      id: 'weekly', name: 'Weekly report', scope: 'canvas',
      params: [{ name: 'topic' }, { name: 'recipient' }],
      steps: [{ name: 'wait', ms: 350 }],
    },
  ])
  const button = page.locator('#qaCapsuleMount button[data-quick-action-id=shortcut]')
  await button.click()
  await page.locator('#wfParamView').waitFor({ state: 'visible' })
  assert.match(await page.locator('#wfParamTitle').textContent(), /Weekly report/)
  assert.deepEqual(await page.locator('#wfParamFields input').evaluateAll(els =>
    els.map(e => e.dataset.wfParam)), ['recipient'])
  await page.locator('#wfParamFields input').fill('Team')
  await page.locator('#wfParamSubmit').click()
  await page.locator('#workflowsPanel').waitFor({ state: 'hidden' })
  await page.locator('#feedback[data-phase=done]').waitFor()
  assert.match(await page.locator('#feedback').textContent(), /Weekly report/)
})

test('browser clipboard material is previewed, and denied reads still allow manual input', options, async t => {
  const page = await openApp(t, [{
    id: 'shortcut', name: 'Translate note', kind: 'template', template: 'Translate into English: {clipboard}', pinned: true,
  }])
  const shortcut = page.locator('#qaCapsuleMount button[data-quick-action-id=shortcut]')
  await shortcut.click()
  const paste = page.locator('#qaFillCardMount [data-qa-paste]')
  assert.equal(await page.evaluate(() => window.clipboardReads), 0)
  await paste.click()
  const area = page.locator('#qaFillCardMount textarea')
  await area.waitFor({ state: 'visible' })
  assert.equal(await area.inputValue(), 'A short synthetic sentence')
  assert.equal(await page.evaluate(() => window.clipboardReads), 1)
  await page.locator('#qaFillCardMount [data-qa-cancel]').click()
  await page.evaluate(() => window.clipboardValue = null)
  await shortcut.click()
  await paste.click()
  await area.waitFor({ state: 'visible' })
  assert.equal(await area.inputValue(), '')
  await area.fill('Manual material')
  assert.equal(await area.inputValue(), 'Manual material')
  await page.locator('#qaFillCardMount [data-qa-cancel]').click()
  // The string is still validated before it becomes preview material.
  await page.evaluate(() => window.clipboardValue = 'plain text '.repeat(200))
  await shortcut.click()
  await paste.click()
  await area.waitFor({ state: 'visible' })
  assert.equal(await area.inputValue(), '')
  await page.locator('#qaFillCardMount [data-qa-cancel]').click()
  // Long unbroken synthetic strings exercise the existing sensitive-content block.
  await page.evaluate(() => window.clipboardValue = 'x'.repeat(1801))
  await shortcut.click()
  await paste.click()
  await page.locator('#qaFillCardMount [role=alert]').waitFor()
  assert.equal(await area.count(), 0)
  await page.locator('#qaFillCardMount [data-qa-cancel]').click()
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }))
  await shortcut.click()
  await paste.click()
  await area.waitFor({ state: 'visible' })
  assert.equal(await area.inputValue(), '')
})

test('browser workflow shortcuts still require desktop when their own scope or the bound workflow requires it', options, async t => {
  const page = await openApp(t, [
    { id: 'scoped', name: 'Desktop shortcut', kind: 'workflow', workflowId: 'canvas', pinned: true, scope: 'desktop' },
    { id: 'requires', name: 'Desktop required', kind: 'workflow', workflowId: 'canvas', pinned: true, scope: 'any', requiresDesktop: true },
    { id: 'bound', name: 'Bound desktop', kind: 'workflow', workflowId: 'desktop', pinned: true },
    { id: 'allowed', name: 'Canvas shortcut', kind: 'workflow', workflowId: 'canvas', pinned: true, scope: 'canvas' },
  ], [
    { id: 'canvas', name: 'Canvas report', scope: 'canvas', params: [{ name: 'topic' }], steps: [{ name: 'wait', ms: 350 }] },
    { id: 'desktop', name: 'Desktop report', scope: 'desktop', steps: [{ name: 'wait', ms: 350 }] },
  ])
  const assertBlocked = async id => {
    await page.locator('#qaCapsuleMount button[data-quick-action-id=' + id + ']').click()
    await page.locator('#feedback[data-phase=error]').waitFor()
    assert.match(await page.locator('#feedback').textContent(), /Switch to the desktop/)
    assert.equal(await page.locator('#workflowsPanel').isHidden(), true)
    await page.locator('#dismiss').click()
    await page.locator('#feedback').waitFor({ state: 'hidden' })
  }
  for (const id of ['scoped', 'requires', 'bound']) await assertBlocked(id)

  await page.locator('#qaCapsuleMount button[data-quick-action-id=allowed]').click()
  await page.locator('#wfParamView').waitFor({ state: 'visible' })
  await page.locator('#wfParamFields input').fill('Synthetic topic')
  await page.locator('#wfParamSubmit').click()
  await page.locator('#feedback[data-phase=done]').waitFor()
  assert.match(await page.locator('#feedback').textContent(), /Canvas report/)
})
