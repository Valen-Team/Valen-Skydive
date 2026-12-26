import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { localAxFallbackHint } from '../desktop/ax.mjs'
import { createQuickActionStore } from '../desktop/quick-actions.mjs'
import { createStarterQuickActions, extractTemplateSlots } from '../src/quick-actions.mjs'

const han = /\p{Script=Han}/u

test('starter quick actions are seeded in the interface language', () => {
  for (const language of ['en-US', 'es-419', 'pt-BR', 'fr']) {
    const actions = createStarterQuickActions(undefined, language)
    assert.equal(actions.length, 3)
    assert.doesNotMatch(JSON.stringify(actions), han, language)
    assert.equal(extractTemplateSlots(actions[0].template).hasClipboard, true, language)
  }
  for (const language of [undefined, 'zh-CN']) {
    assert.equal(createStarterQuickActions(undefined, language)[0].name, '翻译一下')
  }
})

test('accessibility hints have no Chinese outside zh', async () => {
  const reasons = ['local_ax_disabled', 'permission_denied', 'atspi_unavailable', 'wayland_occlusion_unverified', 'sensitive_target', 'other']
  const hints = reasons.flatMap((reason) =>
    ['linux', 'darwin', 'win32'].flatMap((platform) =>
      [false, true].map((wayland) => localAxFallbackHint(reason, { platform, wayland })),
    ),
  )
  for (const language of ['en', 'es-419', 'pt-BR']) {
    Object.defineProperty(globalThis, 'navigator', { value: { language }, configurable: true })
    const { t } = await import(`../ui/language.mjs?hints=${language}`)
    for (const hint of hints) assert.doesNotMatch(t(hint), han, `${language}: ${hint}`)
  }
})

test('unsaved starters follow the interface language, saved ones stay', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'skydive-starter-lang-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const store = createQuickActionStore({ directory, language: 'en-US' })
  assert.equal(store.get('starter-translate').name, 'Translate')
  store.setLanguage('pt')
  assert.equal(store.get('starter-translate').name, 'Traduzir')
  store.togglePin('starter-translate')
  store.setLanguage('es')
  assert.equal(store.get('starter-translate').name, 'Traduzir')
  assert.equal(store.resetStarters()[0].name, 'Traducir')
})
