import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createQuickActionStore } from '../desktop/quick-actions.mjs'
import { planQuickActionExecution } from '../src/quick-actions.mjs'
import { createBrowserQuickActionStorage, createFillCardController, mountQuickActionsPanel } from '../ui/quick-actions.mjs'
import { createMockDocument } from './fixtures/guide/scenarios.mjs'

function setup(store, t) {
  const doc = createMockDocument()
  const create = doc.createElement
  doc.createElement = tag => {
    const el = create(tag)
    const append = el.append.bind(el)
    el.append = (...nodes) => append(...nodes.map(n =>
      typeof n === 'string' ? Object.assign(create('span'), { textContent: n }) : n,
    ))
    el.add = option => el.append(option)
    return el
  }
  const oldOption = globalThis.Option
  globalThis.Option = class {
    constructor(text, value) {
      return Object.assign(doc.createElement('option'), { textContent: text, value })
    }
  }
  t.after(() => { globalThis.Option = oldOption })
  const root = doc.createElement('div')
  const workflows = [{ id: 'weekly', name: 'Weekly report' }, { id: 'monthly', name: 'Monthly report' }]
  const editor = mountQuickActionsPanel(root, { onSave: item => store.save(item) })
  const button = text => root.findAll(n => n.tagName === 'BUTTON' && n.textContent === text)[0]
  const edit = item => {
    editor.update({ language: 'en', actions: [item], workflows })
    button('Edit').onclick()
  }
  const save = async () => {
    button('Save').onclick()
    await new Promise(resolve => setImmediate(resolve))
  }
  return { root, edit, save }
}

for (const backend of ['browser', 'desktop']) {
  test(`editing an intact ${backend} quick action preserves defaults`, async t => {
    let reopen
    if (backend === 'desktop') {
      const dir = mkdtempSync(join(tmpdir(), 'qa-editor-'))
      t.after(() => rmSync(dir, { recursive: true, force: true }))
      reopen = () => createQuickActionStore({ directory: dir, seedStarters: false })
    } else {
      const map = new Map()
      const storage = { getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) }
      reopen = () => createBrowserQuickActionStorage(storage, { seedStarters: false })
    }
    const store = reopen()
    const action = store.save({
      id: 'translate', name: 'Translate', kind: 'template',
      template: 'Translate to {Language}: {clipboard}', defaults: { Language: 'English' },
      scope: 'any', requiresDesktop: true,
    })
    const { root, edit, save } = setup(store, t)
    edit(action)
    await save()
    const persisted = reopen().get(action.id)
    assert.equal(persisted.id, action.id)
    assert.equal(persisted.template, action.template)
    assert.deepEqual(persisted.defaults, action.defaults)
    assert.equal(persisted.scope, 'any')
    assert.equal(persisted.requiresDesktop, true)
    assert.equal(createFillCardController(planQuickActionExecution(persisted)).getState().values.Language, 'English')
    edit(persisted)
    const textarea = root.findAll(n => n.tagName === 'TEXTAREA')[0]
    textarea.value = persisted.template.replace('{Language}', '{language}')
    textarea.oninput()
    await save()
    const lower = reopen().get(action.id)
    assert.equal(lower.template, 'Translate to {language}: {clipboard}')
    assert.equal(lower.requiresDesktop, true)
    assert.equal(createFillCardController(planQuickActionExecution(lower)).getState().values.language, 'English')
    const bound = store.save({
      id: 'weekly-action', name: 'Make board', kind: 'workflow',
      workflowId: 'weekly', workflowName: 'Weekly report', defaultParams: { topic: 'Weekly' },
      scope: 'any', requiresDesktop: true,
    })
    edit(bound)
    await save()
    const intact = reopen().get(bound.id)
    assert.equal(intact.scope, 'any')
    assert.equal(intact.requiresDesktop, true)
    assert.deepEqual(intact.defaultParams, bound.defaultParams)
    edit(intact)
    const input = root.findAll(n => n.tagName === 'INPUT' && n.value === bound.name)[0]
    input.value = 'My board'
    input.oninput()
    await save()
    const renamed = reopen().get(bound.id)
    assert.equal(renamed.name, 'My board')
    assert.deepEqual(renamed.defaultParams, bound.defaultParams)
    assert.equal(renamed.requiresDesktop, true)

    // A default for one workflow must not silently populate a different workflow.
    edit(renamed)
    const select = root.findAll(n => n.tagName === 'SELECT' && n.value === bound.workflowId)[0]
    select.value = 'monthly'
    select.onchange()
    await save()
    assert.equal(reopen().get(bound.id).workflowId, 'monthly')
    assert.equal(reopen().get(bound.id).defaultParams, undefined)
    assert.equal(reopen().get(bound.id).requiresDesktop, true)
  })
}

test('a default saved under the exact slot name wins over another capitalization', () => {
  const card = createFillCardController({
    action: { kind: 'template', template: 'Translate {Language}' }, fields: [{ name: 'Language' }],
    defaults: { Language: 'English', language: 'Spanish' },
  })
  assert.equal(card.getState().values.Language, 'English')
})
