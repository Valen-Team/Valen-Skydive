import { test } from 'node:test'
import assert from 'node:assert/strict'
import { guideRenderer } from './fixtures/guide/renderer.mjs'

const languages = [
  { locale: 'en-US', lang: 'en', region: 'One-shot read-only guide', button: 'What can I do?', tray: 'What can I do in this window?', name: 'English', window: 'Read-only suggestions for the authorized area:', selection: 'Read-only suggestions based on your selected text:' },
  { locale: 'zh-CN', lang: 'zh', region: '一次性只教我与只读建议', button: '当前能做什么', tray: '当前窗口能做什么？', name: 'Simplified Chinese', window: '基于当前已授权区域，给出以下只读建议：', selection: '基于当前已选文字，给出以下只读建议：' },
  { locale: 'es-419', lang: 'es', region: 'Guía de un solo uso (solo lectura)', button: '¿Qué puedo hacer?', tray: '¿Qué puedo hacer en esta ventana?', name: 'Spanish', window: 'Sugerencias de solo lectura para el área autorizada:', selection: 'Sugerencias de solo lectura basadas en el texto seleccionado:' },
  { locale: 'pt-BR', lang: 'pt', region: 'Guia de um passo (somente leitura)', button: 'O que posso fazer?', tray: 'O que posso fazer nesta janela?', name: 'Brazilian Portuguese', window: 'Sugestões somente para leitura na área autorizada:', selection: 'Sugestões somente para leitura com base no texto selecionado:' },
]

for (const strings of languages) {
  const { locale, lang, region, button, tray, name, window, selection } = strings
  test('renderer and IPC honor ' + locale + ' independently of the OS language', async () => {
    const f = await guideRenderer({ locale, osLocale: locale === 'zh-CN' ? 'en-US' : 'zh-CN' })
    assert.equal(f.lang, lang)
    f.toggle()
    assert.equal(f.ui.element.getAttribute('aria-label'), region)
    assert.equal(f.button('suggestWindow').textContent, button)
    f.button('suggestWindow').dispatch('click')
    await f.settle()
    assert.equal(f.requests[0].language, lang)
    assert.match(f.requests[0].prompt, new RegExp('suggestions in ' + name))
    assert.equal(f.ui.getState().message, window)
    assert.equal(f.ui.element.getAttribute('aria-label'), region)
    assert.equal(f.button('suggestWindow').textContent, button)
    f.guide.stop()
    f.deliver()
    f.ui.update({ hasSelection: true })
    f.button('fromSelection').dispatch('click')
    await f.settle()
    assert.equal(f.requests[1].language, lang)
    assert.match(f.requests[1].prompt, new RegExp('suggestions in ' + name))
    assert.equal(f.ui.getState().message, selection)
    assert.equal(f.fx.counts.observe, 1, 'selection suggestions must not capture the screen')
  })

  for (const native of [false, true]) {
    test(`practice suggestions keep ${locale} (native=${native})`, async () => {
      const f = await guideRenderer({ locale, native, desktop: false })
      f.toggle()
      f.button('suggestWindow').dispatch('click')
      await f.settle()
      assert.equal(f.ui.getState().status, 'suggestions')
      assert.equal(f.ui.getState().language, lang)
      assert.equal(f.button('suggestWindow').textContent, button)
      assert.equal(f.requests.length, 0)
    })
  }

  test('tray suggestions honor ' + locale, async () => {
    const f = await guideRenderer({ locale })
    const item = f.tray().find((item) => item.id === 'oneShotGuideSuggestWindow')
    assert.equal(item.label, tray)
    item.click()
    // No IPC here: tray invokes the controller directly.
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(f.requests[0].language, lang)
    assert.match(f.requests[0].prompt, new RegExp('suggestions in ' + name))
  })
}

test('an IPC request without an explicit locale falls back to the booted UI language', async () => {
  const f = await guideRenderer({ locale: 'pt-BR', osLocale: 'zh-CN' })
  await f.call({ action: 'suggestWindow' })
  await f.settle()
  assert.equal(f.requests[0].language, 'pt')
  assert.match(f.requests[0].prompt, /Brazilian Portuguese/)
})
