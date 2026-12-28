import test from 'node:test'
import assert from 'node:assert/strict'
import {
  addSummary, editSummary, emptyTaskMemory, MAX_SUMMARIES, MAX_SUMMARY, MAX_TITLE,
  normalizeTaskMemory, removeSummary,
} from '../src/task-memory.mjs'

const draft = { title: 'Release notes', summary: 'Collected the three changes for the notes.' }
const at = (now, id = 'a') => ({ now, id: () => id })

test('a saved summary keeps its text until it is removed', () => {
  const saved = addSummary(emptyTaskMemory(), draft, at(1000))
  assert.deepEqual(saved.items, [{ id: 'a', revision: 1, savedAt: 1000, ...draft }])
  // No expiry: a restart much later reads the same text back.
  assert.deepEqual(normalizeTaskMemory(JSON.parse(JSON.stringify(saved))), saved)
  assert.deepEqual(removeSummary(saved, 'a'), emptyTaskMemory())
})

test('editing bumps the revision and a stale or unknown edit is refused', () => {
  const saved = addSummary(emptyTaskMemory(), draft, at(1000))
  const edited = editSummary(saved, { id: 'a', revision: 1, ...draft, summary: 'Changed.' }, at(2000))
  assert.equal(edited.items[0].revision, 2)
  assert.equal(edited.items[0].savedAt, 2000)
  assert.throws(() => editSummary(edited, { id: 'a', revision: 1, ...draft }, at(3000)))
  assert.throws(() => editSummary(edited, { id: 'b', revision: 2, ...draft }, at(3000)))
  assert.throws(() => removeSummary(edited, 'b'))
})

test('secrets, blank, oversized and malformed input are refused', () => {
  const bad = [
    { ...draft, summary: 'key sk-FIXTURE0000000000000000' },
    { ...draft, title: 'password: fixture123' },
    { ...draft, summary: '   ' },
    { ...draft, title: 'x'.repeat(MAX_TITLE + 1) },
    { ...draft, summary: 'x'.repeat(MAX_SUMMARY + 1) },
    { ...draft, summary: 'bell\u0007' },
    { ...draft, extra: true },
    null,
  ]
  for (const value of bad)
    assert.throws(() => addSummary(emptyTaskMemory(), value, at(1)), /TASK_MEMORY_INVALID/)
  assert.equal(addSummary(emptyTaskMemory(), { ...draft, summary: 'line one\nline two' }, at(1)).items.length, 1)
})

test('stored data with another shape is rejected as a whole', () => {
  const item = { id: 'a', revision: 1, savedAt: 1, ...draft }
  const bad = [
    null, [], {}, { version: 2, items: [] }, { version: 1, items: [], extra: 1 },
    { version: 1, items: [item, item] }, { version: 1, items: [{ ...item, attached: true }] },
    { version: 1, items: [{ ...item, revision: 0 }] },
    { version: 1, items: Array.from({ length: MAX_SUMMARIES + 1 }, (_, i) => ({ ...item, id: 'i' + i })) },
    JSON.parse('{"version":1,"items":[],"__proto__":{}}'),
  ]
  for (const value of bad) assert.throws(() => normalizeTaskMemory(value), /TASK_MEMORY_INVALID/)
})

test('a full store refuses a new summary instead of dropping an old one', () => {
  let state = emptyTaskMemory()
  for (let i = 0; i < MAX_SUMMARIES; i++) state = addSummary(state, draft, at(1, 'i' + i))
  assert.throws(() => addSummary(state, draft, at(1, 'more')), /TASK_MEMORY_FULL/)
  assert.equal(state.items.length, MAX_SUMMARIES)
})

test('a random id that looks like a card number is still accepted', () => {
  const state = addSummary(emptyTaskMemory(), { title: 'Title', summary: 'Text' },
    { id: () => '45519004-2148-4339-b0f1-6e4714e6e1d5' })
  assert.equal(state.items.length, 1)
})
