import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createWorkflowStore } from '../desktop/workflows.mjs'
import { reviewImport, importSelection, importSummary, requireReviewedImport } from '../src/workflow-import.mjs'
import { importWorkflowJson, validateWorkflow } from '../src/workflows.mjs'

const item = (id, name = id, text = 'hello') => validateWorkflow({ id, name, steps: [{ name: 'type', text }] })
const json = (...items) => JSON.stringify(items)
function disk(t) {
  const directory = mkdtempSync(join(tmpdir(), 'workflow-review-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  return createWorkflowStore({ directory })
}

test('an import cannot silently discard the first of two definitions with one id', () => {
  assert.throws(() => importWorkflowJson(json(item('same'), item('same', 'Different'))), /重复/)
})

test('a reviewed addition never overwrites a workflow saved after preview', (t) => {
  const store = disk(t)
  store.save(item('daily', 'My version'))
  const before = readFileSync(store.filePath)
  assert.throws(() => store.importJson(json(item('daily')), { expected: [] }), /WORKFLOW_IMPORT_STALE/)
  assert.deepEqual(readFileSync(store.filePath), before)
})

test('metadata updates alone do not prompt for replacement', () => {
  const current = item('daily')
  const review = reviewImport(json({ ...current, updatedAt: '2020-02-01T12:01:00Z' }), [current])
  assert.equal(review.rows[0].status, 'same')
  assert.equal(importSummary(review).selected, 0)
})

test('a changed entry stays untouched unless explicitly selected', () => {
  const current = item('daily', 'Daily', 'existing')
  const incoming = item('daily', 'Daily', 'replacement')
  const added = item('weekly')
  const review = reviewImport(json(incoming, added), [current])
  const [row] = review.rows
  assert.equal(row.status, 'changed')
  assert.deepEqual(row.changed, ['steps'])
  const { json: payload, expected } = importSelection(review)
  assert.deepEqual(expected, [])
  assert.deepEqual(importWorkflowJson(payload), [added])
  assert.doesNotMatch(payload, /existing|replacement/)
})

test('a replacement preserves unrelated changes on disk', t => {
  const store = disk(t)
  store.save(item('daily'))
  const review = reviewImport(json(item('daily', 'Revised')), store.list())
  review.rows[0].choice = 'replace'
  const selection = importSelection(review)
  store.save(item('later'))
  const result = store.importJson(selection.json, selection)
  assert.equal(result.imported.length, 1)
  assert.equal(store.get('daily').name, 'Revised')
  assert.equal(store.get('later').name, 'later')
})

test('a stale replacement aborts the entire batch even if updatedAt is unchanged', t => {
  const store = disk(t)
  store.save(item('daily'))
  const review = reviewImport(json(item('new'), item('daily', 'Revised')), store.list())
  review.rows[1].choice = 'replace'
  const selection = importSelection(review)
  selection.expected[0].steps[0].text = 'earlier'
  const before = readFileSync(store.filePath)
  assert.throws(() => store.importJson(selection.json, selection), /WORKFLOW_IMPORT_STALE/)
  assert.deepEqual(readFileSync(store.filePath), before)
})

test('changing a reviewed import to replace the whole library is rejected', t => {
  const store = disk(t)
  store.save(item('daily'))
  assert.throws(() => store.importJson(json(item('other')), { replace: true, expected: [] }), /WORKFLOW_IMPORT_STALE/)
  assert.equal(store.list()[0].id, 'daily')
})

test('normalized name collisions stay unselected and copies have distinct names', () => {
  const review = reviewImport(json(item('a', 'WEEKLY'), item('b', 'weekly')), [item('s', 'Weekly (2)')])
  assert.ok(review.rows.every(row => row.ambiguous && row.choice === 'skip'))
  for (const row of review.rows) row.choice = 'copy'
  const copies = importWorkflowJson(importSelection(review).json)
  assert.deepEqual(copies.map(w => w.name), ['WEEKLY (3)', 'weekly (4)'])
  assert.ok(copies.every(w => !['a', 'b', 's'].includes(w.id)))
  assert.notEqual(copies[0].id, copies[1].id)
})

test('a numbered copy never splits a surrogate pair at the name limit', () => {
  const current = item('daily', 'a'.repeat(75) + '🍐XYZ')
  const review = reviewImport(json(current), [current])
  review.rows[0].choice = 'copy'
  const [copy] = importWorkflowJson(importSelection(review).json)
  assert.equal(copy.name, 'a'.repeat(75) + ' (2)')
})

test('a full library still allows replacements but no new entries', () => {
  const full = Array.from({ length: 100 }, (_, i) => item('entry-' + i))
  const review = reviewImport(json(item('new'), item('entry-1', 'Renamed')), full)
  assert.equal(importSummary(review).excess, 1)
  assert.throws(() => importSelection(review), /WORKFLOW_IMPORT_SIZE/)
  review.rows[0].choice = 'skip'
  review.rows[1].choice = 'replace'
  assert.equal(importSummary(review).total, 100)
  assert.equal(importWorkflowJson(importSelection(review).json)[0].name, 'Renamed')
})

test('unsupported choices cannot silently turn into replacements', () => {
  const review = reviewImport(json(item('daily')), [item('daily', 'Original')])
  for (const choice of ['add', 'force', '', null]) {
    review.rows[0].choice = choice
    assert.throws(() => importSelection(review), /WORKFLOW_IMPORT_CHOICE/)
  }
})

test('a name claimed after review stops a conflicting import before it writes', t => {
  const store = disk(t)
  const review = reviewImport(json(item('day', 'Morning')), [])
  const selection = importSelection(review)
  store.save(item('other', ' MORNING '))
  assert.throws(() => store.importJson(selection.json, selection), /WORKFLOW_IMPORT_STALE/)
  assert.deepEqual(store.list().map(w => w.id), ['other'])
})

test('two selected additions with the same normalized name require a copy or skip', () => {
  const review = reviewImport(json(item('day', 'Morning'), item('night', 'morning')), [])
  review.rows[0].choice = review.rows[1].choice = 'add'
  assert.throws(() => importSelection(review), /WORKFLOW_IMPORT_NAME/)
  review.rows[1].choice = 'copy'
  assert.deepEqual(importWorkflowJson(importSelection(review).json).map(w => w.name), ['Morning', 'morning (2)'])
})

test('a reviewed payload cannot commit two entries with the same name', t => {
  const store = disk(t)
  store.save(item('existing'))
  const before = readFileSync(store.filePath)
  assert.throws(() => store.importJson(json(item('day', 'Morning'), item('night', 'morning')), {
    expected: [],
  }), /WORKFLOW_IMPORT_NAME/)
  assert.deepEqual(readFileSync(store.filePath), before)
})

test('a reviewed import preserves a malformed library instead of replacing it', t => {
  const store = disk(t)
  store.save(item('existing'))
  const selection = importSelection(reviewImport(json(item('new')), store.list()))
  const malformed = '{"version":1,"workflows":null}'
  writeFileSync(store.filePath, malformed)
  assert.throws(() => store.importJson(selection.json, selection), /WORKFLOW_IMPORT_STALE/)
  assert.equal(readFileSync(store.filePath, 'utf8'), malformed)
})

test('the renderer import endpoint refuses legacy unreviewed payloads while a reviewed selection works', t => {
  const store = disk(t)
  store.save(item('daily', 'Current'))
  const before = readFileSync(store.filePath)
  const incoming = json(item('daily', 'Updated'))
  const dispatch = data => {
    const { json, expected } = requireReviewedImport(data)
    return store.importJson(json, { expected })
  }
  for (const bad of [incoming, {json: incoming}, {json: incoming, expected: null},
    {json: incoming, expected: {}}, {json: incoming, expected: undefined},
    {json: incoming, expected: [], replace: true}, Object.create({json: incoming, expected: []})]) {
    assert.throws(() => dispatch(bad), /WORKFLOW_IMPORT_STALE/)
    assert.deepEqual(readFileSync(store.filePath), before)
  }
  assert.throws(() => dispatch({json: incoming, expected: []}), /WORKFLOW_IMPORT_STALE/)
  assert.deepEqual(readFileSync(store.filePath), before)
  const selection = reviewImport(incoming, store.list())
  selection.rows[0].choice = 'replace'
  assert.equal(dispatch(importSelection(selection)).workflows[0].name, 'Updated')
})

test('reviewed replacements ignore generated timestamps on legacy entries', t => {
  const store = disk(t)
  const original = { id: 'daily', name: 'Daily', steps: [{ name: 'type', text: 'old' }] }
  writeFileSync(store.filePath, JSON.stringify({ version: 1, workflows: [original] }))
  const review = reviewImport(json(item('daily', 'Daily', 'new')), store.list())
  review.rows[0].choice = 'replace'
  const selection = importSelection(review)
  selection.expected[0].createdAt = selection.expected[0].updatedAt = '2020-01-01T00:00:00Z'
  store.importJson(selection.json, selection)
  assert.equal(store.list()[0].steps[0].text, 'new')
})
