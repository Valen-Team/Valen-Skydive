// Summaries the person chose to save. Text only: nothing here can restore an
// approval or start an action, and the checkpoint store never reads it.
import { containsSecretOrSensitive } from './workflows.mjs'

export const MAX_SUMMARIES = 50
export const MAX_TITLE = 120
export const MAX_SUMMARY = 800
export const MAX_TASK_MEMORY_BYTES = 256 * 1024

const controls = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]/
const encoder = new TextEncoder()
function invalid() { throw Error('TASK_MEMORY_INVALID') }

function record(raw, keys) {
  if (!raw || typeof raw !== 'object' || Object.getPrototypeOf(raw) !== Object.prototype) invalid()
  const own = Reflect.ownKeys(raw)
  if (own.length !== keys.length || !keys.every(key => Object.getOwnPropertyDescriptor(raw, key)?.enumerable &&
      'value' in Object.getOwnPropertyDescriptor(raw, key))) invalid()
  return raw
}
function text(value, max) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || !value.isWellFormed() ||
      controls.test(value) || containsSecretOrSensitive(value)) invalid()
  return value
}
// Generated, never typed: the secret filter would reject some random ids.
function identifier(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(value)) invalid()
  return value
}
function positive(value) {
  if (!Number.isSafeInteger(value) || value < 1) invalid()
  return value
}
function item(raw) {
  const value = record(raw, ['id', 'revision', 'savedAt', 'title', 'summary'])
  return {
    id: identifier(value.id), revision: positive(value.revision), savedAt: positive(value.savedAt),
    title: text(value.title, MAX_TITLE), summary: text(value.summary, MAX_SUMMARY),
  }
}

export function emptyTaskMemory() {
  return { version: 1, items: [] }
}

export function normalizeTaskMemory(raw) {
  const value = record(raw, ['version', 'items'])
  if (value.version !== 1 || !Array.isArray(value.items) || value.items.length > MAX_SUMMARIES) invalid()
  const state = { version: 1, items: Array.from(value.items, item) }
  if (new Set(state.items.map(entry => entry.id)).size !== state.items.length) invalid()
  if (encoder.encode(JSON.stringify(state) + '\n').length > MAX_TASK_MEMORY_BYTES) invalid()
  return state
}

export function addSummary(state, draft, { now = Date.now(), id = () => crypto.randomUUID() } = {}) {
  const { items } = normalizeTaskMemory(state)
  const value = record(draft, ['title', 'summary'])
  if (items.length >= MAX_SUMMARIES) throw Error('TASK_MEMORY_FULL')
  return normalizeTaskMemory({
    version: 1,
    items: [...items, { id: id(), revision: 1, savedAt: now, title: value.title, summary: value.summary }],
  })
}

export function editSummary(state, change, { now = Date.now() } = {}) {
  const { items } = normalizeTaskMemory(state)
  const value = record(change, ['id', 'revision', 'title', 'summary'])
  const current = items.find(entry => entry.id === value.id)
  if (current?.revision !== value.revision) throw Error('TASK_MEMORY_CHANGED')
  const next = { ...current, revision: current.revision + 1, savedAt: now, title: value.title, summary: value.summary }
  return normalizeTaskMemory({ version: 1, items: items.map(entry => (entry === current ? next : entry)) })
}

export function removeSummary(state, id) {
  const { items } = normalizeTaskMemory(state)
  if (!items.some(entry => entry.id === id)) throw Error('TASK_MEMORY_CHANGED')
  return { version: 1, items: items.filter(entry => entry.id !== id) }
}
