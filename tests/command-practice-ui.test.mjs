import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { start } from '../tools/demo.mjs'
import { openPractice } from '../tools/launch-practice.mjs'

const executablePath = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
].find(path => path && existsSync(path))

test('command practice compares locally without submitting, requesting media or retaining typed phrases', {
  skip: !executablePath && 'No local Chromium binary found',
}, async t => {
  const server = start(0)
  t.after(() => server.close())
  await once(server, 'listening')
  const browser = await chromium.launch({ executablePath })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(() => {
    window.practiceEvents = []
    document.addEventListener('submit', () => window.practiceEvents.push('submit'), true)
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: async () => { window.practiceEvents.push('mic'); throw Error('unexpected mic request') },
    })
  })
  await page.goto('http://127.0.0.1:' + server.address().port + '/ui/index.html?lang=pt-BR')
  await openPractice(page)
  const trigger = page.getByRole('button', { name: 'Treinar comandos' })
  const dialog = page.getByRole('dialog', { name: 'Treinar comandos' })
  const first = dialog.getByLabel('Primeira frase')
  const second = dialog.getByLabel('Segunda frase')
  const requests = []
  page.on('request', request => requests.push(request.url()))
  await trigger.click()
  assert.match(await dialog.innerText(), /Só na prática: frases isoladas no modo com modelo e atalhos ativados/)
  await dialog.getByLabel('Atalho local').check()
  await dialog.getByRole('button', { name: 'Comparar' }).click()
  assert.match(await dialog.getByRole('status').textContent(), /Acertou/)
  assert.match(await dialog.textContent(), /12 \+ 7 = 19/)
  assert.equal(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth), true)
  await dialog.getByRole('button', { name: 'Próximo exercício' }).click()
  assert.equal(await dialog.getByRole('status').textContent(), '')
  await dialog.getByLabel('Idioma dos exemplos').selectOption('es')
  assert.equal(await first.inputValue(), 'Desplaza abajo 200')
  await first.fill('Find then type "<img src=x>"')
  await second.fill('não clique')
  await second.press('Enter')
  assert.equal(await dialog.locator('img').count(), 0)
  assert.match(await dialog.textContent(), /<img src=x>/)
  assert.equal(await dialog.locator('[data-route=withdrawn]').count(), 1)
  assert.equal(await page.locator('#prompt').inputValue(), '')
  await second.fill(' ')
  await second.press('Enter')
  assert.match(await dialog.getByRole('status').textContent(), /Preencha/)
  await dialog.getByRole('button', { name: 'Restaurar exemplo' }).click()
  assert.equal(await second.inputValue(), 'Desplaza abajo 400')
  await first.fill('open https://example.org/stop')
  await second.fill('open https://example.org/stop, never mind')
  await second.press('Enter')
  assert.match(await dialog.locator('[data-route=address]').innerText(), /Endereço direto/)
  assert.equal(await dialog.locator('[data-route=withdrawn]').count(), 1)
  await first.fill('private phrase')
  await first.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  assert.equal(await trigger.evaluate(node => node === document.activeElement), true)
  await page.setViewportSize({ width: 1120, height: 820 })
  await trigger.click()
  assert.equal(await first.inputValue(), '12 + 7')
  await dialog.getByRole('button', { name: 'Fechar' }).click()
  assert.deepEqual(await page.evaluate(() => window.practiceEvents), [])
  assert.deepEqual(requests, [])
  assert.deepEqual(errors, [])
})
