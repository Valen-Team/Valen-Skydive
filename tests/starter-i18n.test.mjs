import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { localAxFallbackHint } from '../desktop/ax.mjs'
import { createQuickActionRunner, createQuickActionStore } from '../desktop/quick-actions.mjs'
import { createTrayController } from '../desktop/tray.mjs'
import { createStarterQuickActions, extractTemplateSlots, isStarterTemplate } from '../src/quick-actions.mjs'
import { Session } from '../src/session.mjs'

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

test('localized draft starters reach the planner without cancelling voice input', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'skydive-draft-lang-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const store = createQuickActionStore({ directory })
  const session = new Session({ plan: () => [{ name: 'done', text: 'OK' }] }, () => {})
  Object.assign(session.config, { mode: 'vision', incremental: true })
  const runner = createQuickActionRunner({ store, session })
  for (const language of ['zh', 'en', 'es', 'pt']) {
    store.setLanguage(language)
    for (const id of ['starter-weekly-report', 'starter-quote-draft']) {
      const { token, fields } = runner.trigger(id, { voice: true })
      const values = Object.fromEntries(fields.map(({ name }) => [name, 'Sample']))
      await runner.submitPendingForm({ token, values }).submitResult
      assert.equal(session.state.phase, 'done', `${language} ${id}`)
    }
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

test('the first tray menu names the starters in the interface language, not the system one', (t) => {
  // Runs the lines the main process runs when the interface reports its language.
  const main = readFileSync(new URL('../desktop/main.mjs', import.meta.url), 'utf8')
  const start = main.indexOf("case 'boot':") + "case 'boot':".length
  const boot = new Function('data', 'trayController', 'quickActionStore',
    'let updateLanguage\n' + main.slice(start, main.indexOf('if (!speechPrefsInitialized)', start)))
  for (const [system, language, name] of [
    ['en-US', 'pt', 'Traduzir'], ['pt-BR', 'en', 'Translate'], ['zh-CN', 'es', 'Traducir'], ['en-US', 'zh', '翻译一下'],
  ]) {
    const directory = mkdtempSync(join(tmpdir(), 'skydive-starter-tray-'))
    t.after(() => rmSync(directory, { recursive: true, force: true }))
    const store = createQuickActionStore({ directory, language: system })
    const menus = []
    const tray = createTrayController({
      electron: {
        Tray: function () {
          return { setToolTip() {}, setContextMenu: (menu) => menus.push(JSON.stringify(menu)), on() {}, destroy() {} }
        },
        Menu: { buildFromTemplate: (template) => template },
        nativeImage: { createFromPath: () => ({ isEmpty: () => true }), createEmpty: () => ({}) },
      },
      directory,
      platform: 'linux',
      hooks: { getPinnedQuickActions: () => store.listPinned() },
    })
    tray.setPreferences({ trayEnabled: true })
    menus.length = 0
    boot(language, tray, store)
    assert.ok(menus.length > 0)
    for (const menu of menus) assert.ok(menu.includes(name), `${system} → ${language}: ${menu.slice(0, 300)}`)
  }
})

test('only unmodified starter templates need a model in local mode', () => {
  for (const language of ['zh', 'en', 'es', 'pt']) {
    for (const action of createStarterQuickActions(undefined, language)) {
      assert(isStarterTemplate(action))
      assert(!isStarterTemplate({ ...action, template: 'Click Favorite' }))
    }
  }
})
