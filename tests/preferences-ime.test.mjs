import test from 'node:test'
import assert from 'node:assert/strict'
import { mountPreferences } from '../ui/preferences.mjs'
import { createMockDocument } from './fixtures/guide/scenarios.mjs'

for (const field of ['add', 'edit', 'proposal']) {
  test(`composition Enter and Escape are not preference ${field} actions`, async t => {
    const doc = createMockDocument()
    const create = doc.createElement
    doc.createElement = tag => Object.assign(create(tag), { style: {} })
    const root = doc.createElement('div')
    const calls = []
    const panel = mountPreferences(root, {
      lang: 'en',
      onAdd: p => calls.push(['add', p.note]),
      onEdit: p => calls.push(['edit', p.note]),
      onConfirmProposal: p => calls.push(['proposal', p.note]),
      onDismissProposal: () => calls.push(['dismiss']),
    })
    t.after(() => panel.dispose())
    panel.update({
      global: ['Existing note'],
      ...(field === 'proposal' ? { proposal: { id: 'p', action: 'remember', note: 'Initial note', scope: 'global' } } : {}),
    })
    if (field === 'edit') root.findAll(n => n.dataset.action === 'edit')[0].dispatch('click')
    const input = root.findAll(n => n.dataset.role === `${field}-input`)[0]
    assert.ok(input)
    input.value = '候选文字'
    input.dispatch('input', { target: input })
    for (const key of ['Enter', 'Escape']) {
      for (const payload of [{ isComposing: true }, { isComposing: false, keyCode: 229 }]) {
        let prevented = false
        let stopped = false
        input.dispatch('keydown', {
          key, ...payload,
          preventDefault: () => { prevented = true },
          stopPropagation: () => { stopped = true },
        })
        assert.equal(prevented, false, key)
        assert.equal(stopped, true, 'composition must not become a document shortcut')
        await new Promise(resolve => setImmediate(resolve))
        assert.deepEqual(calls, [])
        assert.equal(root.findAll(n => n.dataset.role === `${field}-input`)[0], input)
      }
    }
    let prevented = false
    let stopped = false
    input.dispatch('keydown', {
      key: 'Enter', isComposing: false, keyCode: 13,
      preventDefault: () => { prevented = true },
      stopPropagation: () => { stopped = true },
    })
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(prevented, true)
    assert.equal(stopped, false)
    assert.deepEqual(calls, [[field, '候选文字']])
  })
}
