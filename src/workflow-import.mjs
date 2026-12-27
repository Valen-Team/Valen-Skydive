import {
  MAX_WORKFLOWS,
  MAX_WORKFLOW_NAME_LEN,
  importWorkflowJson,
  makeWorkflowId,
  normText,
  validateWorkflow,
  validateWorkflowStore,
  workflowRevision,
} from './workflows.mjs'

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// The renderer import endpoint accepts only a reviewed selection. Keep the
// programmatic store API separate for legacy callers, fixtures and backups.
export function requireReviewedImport(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      !Object.hasOwn(data, 'json') || typeof data.json !== 'string' ||
      !Object.hasOwn(data, 'expected') || !Array.isArray(data.expected) ||
      data.replace === true) throw Error('WORKFLOW_IMPORT_STALE')
  return { json: data.json, expected: data.expected }
}

function index(list) {
  if (!Array.isArray(list)) throw Error('WORKFLOW_IMPORT_STALE')
  const { workflows } = validateWorkflowStore({ workflows: list })
  return new Map(workflows.map(w => [w.id, w]))
}

// Recheck the exact definitions the user chose to replace, including changes
// within the same millisecond. Keep unrelated edits in the library intact.
export function assertImportCurrent(saved, incoming, expected) {
  const current = index(saved)
  const prior = index(expected)
  const ids = new Set(incoming.map(w => w.id))
  const names = new Set(incoming.map(w => normText(w.name)))
  if (names.size !== incoming.length) throw Error('WORKFLOW_IMPORT_NAME')
  for (const { id, name } of current.values()) {
    if (!ids.has(id) && names.has(normText(name))) throw Error('WORKFLOW_IMPORT_STALE')
  }
  for (const id of prior.keys()) {
    if (!ids.has(id)) throw Error('WORKFLOW_IMPORT_STALE')
  }
  for (const { id } of incoming) {
    if (workflowRevision(current.get(id)) !== workflowRevision(prior.get(id))) throw Error('WORKFLOW_IMPORT_STALE')
  }
}

const fields = ['name', 'description', 'scope', 'appHint', 'params', 'steps']

export function reviewImport(raw, library) {
  const incoming = importWorkflowJson(raw)
  const saved = index(library)
  const names = new Map()
  for (const { id, name } of [...saved.values(), ...incoming]) {
    const key = normText(name)
    if (!names.has(key)) names.set(key, new Set())
    names.get(key).add(id)
  }
  const rows = incoming.map(next => {
    const previous = saved.get(next.id)
    const changed = previous ? fields.filter(field => !same(previous[field], next[field])) : []
    const status = !previous ? 'new' : changed.length ? 'changed' : 'same'
    const ambiguous = names.get(normText(next.name)).size > 1
    return {
      next,
      previous,
      changed,
      status,
      ambiguous,
      choice: status === 'new' && !ambiguous ? 'add' : 'skip',
    }
  })
  return { rows, saved }
}

export function importSummary({ rows, saved }) {
  const counts = { add: 0, skip: 0, replace: 0, copy: 0 }
  for (const { choice, status } of rows) {
    if (choice !== 'skip' && choice !== 'copy' &&
        !(choice === 'add' && status === 'new') &&
        !(choice === 'replace' && status === 'changed')) throw Error('WORKFLOW_IMPORT_CHOICE')
    counts[choice]++
  }
  const total = saved.size + counts.add + counts.copy
  return {
    ...counts,
    total,
    selected: rows.length - counts.skip,
    excess: Math.max(0, total - MAX_WORKFLOWS),
  }
}

function copyName(name, names) {
  for (let n = 2; ; n++) {
    const suffix = ' (' + n + ')'
    const base = name.slice(0, MAX_WORKFLOW_NAME_LEN - suffix.length)
      .replace(/[\uD800-\uDBFF]$/, '').trimEnd()
    const candidate = base + suffix
    if (!names.has(normText(candidate))) return candidate
  }
}

// Build the smallest payload that can be committed. Never include skipped
// definitions or change an id between the preview and the final click.
export function importSelection(review) {
  const { rows, saved } = review
  const { selected, excess } = importSummary(review)
  if (!selected || excess) throw Error('WORKFLOW_IMPORT_SIZE')
  const expected = []
  const selectedItems = []
  const ids = new Set(saved.keys())
  const names = new Set([...saved.values()].map(w => normText(w.name)))
  for (const { next } of rows) {
    ids.add(next.id)
    names.add(normText(next.name))
  }
  for (const { choice, previous, next } of rows) {
    if (choice === 'skip') continue
    if (choice === 'copy') {
      const name = copyName(next.name, names)
      const id = makeWorkflowId(name)
      if (ids.has(id)) throw Error('WORKFLOW_IMPORT_STALE')
      names.add(normText(name))
      ids.add(id)
      const { createdAt, updatedAt, ...fields } = next
      selectedItems.push(validateWorkflow({ ...fields, id, name }))
    } else {
      if (previous) expected.push(previous)
      selectedItems.push(next)
    }
  }
  // Recheck the final names after skips, replacements and numbered copies.
  const occupied = new Set([...saved.values()].filter(w => !expected.includes(w)).map(w => normText(w.name)))
  for (const item of selectedItems) {
    const name = normText(item.name)
    if (occupied.has(name)) throw Error('WORKFLOW_IMPORT_NAME')
    occupied.add(name)
  }
  const json = JSON.stringify(selectedItems)
  importWorkflowJson(json)
  return { json, expected }
}
