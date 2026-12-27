import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { appPreferences, bindPreferences, preferencePanelSnapshot } from '../desktop/app-preferences.mjs'
import { buildPreferencesViewModel } from '../ui/preferences.mjs'

test('settings disclosures match the next bound request after changes without consuming skip-once', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'preferences-disclosure-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = appPreferences(dir)
  const app = { id: 4, app: 'Editor' }
  let consented = true
  const opts = { getRecipient: () => ({ provider: 'local', model: 'demo', consented }), appPolicy: 'allow' }
  // Electron clones every event and every invoke result.
  const panel = (active = app) => buildPreferencesViewModel(structuredClone(preferencePanelSnapshot(store, active, opts)), { lang: 'en' })
  const request = () => bindPreferences(store, () => app, opts).forRequest()

  store.add({ scope: 'global', note: 'Be brief' })
  store.add({ app: 'Editor', note: 'Use prose' })
  assert.deepEqual(panel().disclosure.notes, request())
  assert.equal(panel().disclosureHeadline, 'May send 2 preference(s) to local · demo')
  const zh = buildPreferencesViewModel(preferencePanelSnapshot(store, app, opts), { lang: 'zh' })
  assert.equal(zh.disclosureHeadline, '本次可能向 local · demo 发送 2 条偏好')
  const configuredTask = { mode: 'vision', brain: 'single', instructions: 'Be brief' }
  const configured = { ...opts, task: configuredTask }
  const view = (options) => buildPreferencesViewModel(preferencePanelSnapshot(store, app, options), { lang: 'en' })
  assert.deepEqual(view(configured).disclosure.notes, bindPreferences(store, () => app, configured).forRequest())
  assert.deepEqual(view(configured).disclosure.notes, ['Use prose'])
  assert.equal(view({ ...opts, task: { mode: 'local' } }).disclosure.reason, 'local-only')
  assert.equal(view({ ...opts, task: { brain: 'dual' } }).disclosure.reason, 'task-ineligible')
  store.remove({ app: 'Editor', index: 0 })
  assert.deepEqual(panel().disclosure.notes, ['Be brief'])
  store.undo()
  assert.deepEqual(panel().disclosure.notes, request())
  store.setSkipOnce(true)
  assert.equal(panel().disclosure.reason, 'skipped-once')
  assert.ok(store.isSkipOnce())
  store.setSkipOnce(false)
  consented = false
  assert.equal(panel().disclosure.reason, 'recipient-unconsented')
  assert.deepEqual(panel().disclosure.notes, [])
  assert.equal(panel(null).disclosure.reason, 'no-active-app')
  assert.equal(panel().disclosure.canAlterApproval, false)
})
