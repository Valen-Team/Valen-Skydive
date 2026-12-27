import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { start } from '../tools/demo.mjs'

const executablePath = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find(path => path && existsSync(path))

test('compare workflow versions in four languages without exposing content', {
  skip: !executablePath && 'No local Chrome available',
}, async t => {
  const { chromium } = await import('playwright-core')
  const server = start(0)
  t.after(() => server.close())
  await once(server, 'listening')
  const browser = await chromium.launch({ executablePath })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 320, height: 640 } })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  for (const [language, scope, removal] of [
    ['pt-BR', 'Alcance', 'Removidas'],
    ['en', 'Scope', 'Removed'],
    ['es', 'Ámbito', 'Eliminadas'],
    ['zh-CN', '范围', '移除'],
  ]) {
    await page.goto('http://127.0.0.1:' + server.address().port + '/ui/overlay.html?lang=' + language)
    await page.evaluate(async () => {
      const { renderWorkflowComparison } = await import('/ui/workflow-compare.mjs')
      const source = { name: 'Private', scope: 'canvas', steps: [
        { name: 'wait', ms: 150 }, { name: 'type', text: 'Private {{customer}}' },
      ] }
      const incoming = { name: 'Private', scope: 'desktop', steps: [{ name: 'wait', ms: 200 }] }
      document.body.replaceChildren(renderWorkflowComparison(source, incoming))
      document.body.style.display = 'block'
      document.body.style.width = 'auto'
      document.body.style.visibility = 'visible'
    })
    const view = page.locator('.wfCompare')
    assert.equal(await view.getAttribute('open'), '')
    assert.equal(await view.locator('.wfCompareScope').textContent(), scope)
    assert.ok((await view.locator('li[data-kind="removed"]').textContent()).includes(removal))
    assert.doesNotMatch(await view.evaluate(el => el.outerHTML), /Private|customer|undefined/)
    assert.equal(await view.evaluate(el => el.scrollWidth <= el.clientWidth), true)
    await view.locator('summary').press('Enter')
    assert.equal(await view.getAttribute('open'), null)
    await view.locator('summary').press('Enter')
    assert.equal(await view.getAttribute('open'), '')
  }
  assert.deepEqual(errors, [])
})
