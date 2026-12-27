import { workflowRevision } from '../src/workflows.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { workflowLabels, workflowResults, exportMatchesSelection } from '../ui/workflow-library.mjs'

const items = [
  { id: 'draft', name: 'Relatório 10', description: 'Rascunho', params: [{ name: 'mês' }],
    steps: [{ text: 'not searchable' }], scope: 'canvas', updatedAt: '2025-01-05' },
  { id: 'final', name: 'Relatório 2', steps: [{}, {}], scope: 'desktop', updatedAt: '2025-02-05' },
  { id: 'third', name: 'Other', steps: [{}], scope: 'any' },
]
const ids = options => workflowResults(items, options).map(w => w.id)

test('search ignores accents and checks only names, descriptions and parameter names', () => {
  assert.deepEqual(ids({ query: '  MES   RELATÓRIO rascunho ' }), ['draft'])
  assert.deepEqual(ids({ query: 'searchable' }), [])
  assert.deepEqual(ids({ query: 'draft' }), [])
  assert.deepEqual(ids({ query: '  ' }), ['draft', 'final', 'third'])
})

test('filters combine with search and keep workflow scope distinct', () => {
  assert.deepEqual(ids({ filter: 'parameters' }), ['draft'])
  assert.deepEqual(ids({ filter: 'fixed' }), ['final', 'third'])
  assert.deepEqual(ids({ filter: 'canvas' }), ['draft'])
  assert.deepEqual(ids({ filter: 'desktop', query: 'other' }), [])
  assert.deepEqual(ids({ filter: 'any' }), ['third'])
})

test('sorts are stable and leave the saved order intact', () => {
  assert.deepEqual(ids({ order: 'name', locale: 'pt' }), ['third', 'final', 'draft'])
  assert.deepEqual(ids({ order: 'updated' }), ['final', 'draft', 'third'])
  assert.deepEqual(ids({ order: 'steps' }), ['draft', 'third', 'final'])
  assert.deepEqual(ids(), ['draft', 'final', 'third'])
})

test('all four languages have labels for every control', () => {
  for (const locale of ['en', 'pt', 'es', 'zh']) {
    const labels = workflowLabels(locale)
    assert.ok(Object.values(labels).every(label => label.trim()))
    assert.deepEqual(Object.keys(labels), Object.keys(workflowLabels('en')))
  }
})

test('selected export matches complete definitions, not only IDs and timestamps', () => {
  const selection = new Map(items.slice(0, 2).map(item => [item.id, workflowRevision(item)]))
  const json = workflows => JSON.stringify({ workflows })
  assert.ok(exportMatchesSelection(json([items[1], { ...items[0], updatedAt: '2025-01-06' }]), selection))
  assert.equal(exportMatchesSelection(json([{ ...items[0], steps: [{ text: 'Changed after selection' }] }, items[1]]), selection), false)
  assert.equal(exportMatchesSelection(json(items.slice(0, 1)), selection), false)
  assert.equal(exportMatchesSelection(json([items[0], items[0]]), selection), false)
  assert.equal(exportMatchesSelection(json(items), selection), false)
  assert.equal(exportMatchesSelection('invalid', selection), false)
})
