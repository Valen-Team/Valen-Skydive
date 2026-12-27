import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { appPreferences } from '../desktop/app-preferences.mjs'
import { buildPreferencesViewModel, mountPreferences } from '../ui/preferences.mjs'
import { createMockDocument } from './fixtures/guide/scenarios.mjs'

test('a corrupt settings file offers recovery without replacing it until requested', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'preferences-recover-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'app-preferences.json')
  const original = Buffer.from([0xff, 0x7b, 0x19])
  writeFileSync(file, original)
  const store = appPreferences(dir)
  const doc = createMockDocument()
  const create = doc.createElement
  doc.createElement = (tag) => Object.assign(create(tag), { style: {} })
  const root = doc.createElement('div')
  const ui = mountPreferences(root, {
    lang: 'en',
    onRecover() {
      store.recover()
      const next = store.snapshot(null)
      ui.update(next)
      return next
    },
  })
  t.after(() => ui.dispose())
  const snap = structuredClone(store.recoveryState())
  const vm = buildPreferencesViewModel(snap, { lang: 'en' })
  assert.equal(vm.corrupt, true)
  assert.match(vm.disclosureHeadline, /corrupt/i)
  assert.equal(vm.disclosure.active, false)
  ui.update(snap)
  assert.equal(root.findAll(el => el.dataset.action === 'recover').length, 1)
  assert.equal(root.findAll(el => el.dataset.action === 'add' && !el.disabled).length, 0)
  assert.deepEqual(readFileSync(file), original)
  assert.deepEqual(readdirSync(dir), ['app-preferences.json'])
  assert.throws(() => store.snapshot(null))
  assert.throws(() => store.add({ scope: 'global', note: 'Untouched' }))
  root.findAll(el => el.dataset.action === 'recover')[0].dispatch('click')
  await new Promise(resolve => setImmediate(resolve))
  const backups = readdirSync(dir)
  assert.equal(backups.length, 1)
  assert.match(backups[0], /\.bak$/)
  assert.deepEqual(readFileSync(join(dir, backups[0])), original)
  assert.equal(store.recoveryState(), null)
  assert.deepEqual(store.snapshot(null).global, [])
  assert.equal(root.findAll(el => el.dataset.action === 'recover').length, 0)
  assert.throws(() => store.recover(), /无需恢复/)
})
