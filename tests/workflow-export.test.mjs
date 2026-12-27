import { exportParts } from '../src/workflow-export.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { exportWorkflowJson, importWorkflowJson } from '../src/workflows.mjs'

function library(count, value = 'Example phrase. '.repeat(26)) {
  return Array.from({ length: count }, (_, i) => ({
    id: 'wf-' + i,
    name: 'List ' + i,
    steps: Array.from({ length: 12 }, () => ({ name: 'type', text: value })),
  }))
}

test('a large exported library can be imported without dropping workflows', () => {
  const items = library(54)
  const raw = exportWorkflowJson(items)
  assert.deepEqual(exportParts(raw).flatMap(importWorkflowJson).map(w => w.id), items.map(w => w.id))
})

test('small exports preserve the original JSON verbatim', () => {
  const raw = exportWorkflowJson(library(2))
  assert.deepEqual(exportParts(raw), [raw])
})

test('each part of a multilingual library fits the byte limit and preserves order', () => {
  const raw = exportWorkflowJson(library(60, 'Ação e revisão. 测试 '.repeat(25)))
  const parts = exportParts(raw)
  assert.ok(parts.length > 1)
  for (const part of parts) assert.ok(Buffer.byteLength(part) <= 256 * 1024)
  assert.deepEqual(parts.flatMap(importWorkflowJson), JSON.parse(raw).workflows)
})

test('a workflow exceeding the limit by itself cannot produce an incomplete export', () => {
  const raw = exportWorkflowJson(library(2))
  const data = JSON.parse(raw)
  data.workflows[1].description = 'a'.repeat(270000)
  assert.throws(() => exportParts(JSON.stringify(data)), /WORKFLOW_EXPORT_SIZE/)
})

test('every export part can be reviewed and added to the same library in order', async () => {
  const { reviewImport, importSelection, assertImportCurrent } = await import('../src/workflow-import.mjs')
  const original = library(54)
  const parts = exportParts(exportWorkflowJson(original))
  assert.ok(parts.length > 1)
  const saved = []
  for (const part of parts) {
    const { json, expected } = importSelection(reviewImport(part, saved))
    const selected = importWorkflowJson(json)
    assertImportCurrent(saved, selected, expected)
    saved.push(...selected)
  }
  assert.deepEqual(saved.map(w => w.id), original.map(w => w.id))
})
