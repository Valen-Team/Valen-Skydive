import { validateWorkflow } from '../src/workflows.mjs'

// Only these validated numeric / enumerated fields may leave the comparison.
// Everything else, including shortcuts and recipients, is represented by
// presence or absence. No text, parameter names, lengths or hashes are returned.
const numbers = new Set(['dx', 'dy', 'ms', 'width', 'height'])
const points = new Set(['relativePos', 'relativeEnd'])
const stepFields = [
  'target', 'role', 'context', 'canvasTarget', 'relativePos', 'relativeEnd',
  'text', 'key', 'dx', 'dy', 'ms', 'label', 'color', 'shape', 'width', 'height',
  'expectedEffect', 'note', 'recipient', 'message',
]

function readField(step, field) {
  if (field === 'recipient') return step.messageReview?.recipient
  if (field === 'message') return step.messageReview?.text
  return step[field]
}

function sameValue(field, left, right) {
  if (left === right) return true
  if (points.has(field)) return left?.x === right?.x && left?.y === right?.y
  return false
}

function publicValue(field, value) {
  if (value === undefined || value === '') return null
  if (field === 'scope') return value
  if (numbers.has(field)) return value
  if (points.has(field)) return [value.x, value.y]
  return 'hidden'
}

function fieldDiff(before, after, fields) {
  const changes = []
  for (const field of fields) {
    const a = readField(before, field)
    const b = readField(after, field)
    if (!sameValue(field, a, b)) {
      changes.push({ field, before: publicValue(field, a), after: publicValue(field, b) })
    }
  }
  return changes
}

function parameterDiff(previous, next) {
  const left = new Map(previous.map(p => [p.name, p]))
  const right = new Map(next.map(p => [p.name, p]))
  const summary = { added: 0, removed: 0, defaults: 0, labels: 0, required: 0, optional: 0 }
  for (const [name, before] of left) {
    const after = right.get(name)
    if (!after) {
      summary.removed++
      continue
    }
    if (before.defaultValue !== after.defaultValue) summary.defaults++
    if (before.label !== after.label) summary.labels++
    if (before.required !== after.required) summary[after.required ? 'required' : 'optional']++
  }
  for (const name of right.keys()) if (!left.has(name)) summary.added++
  return summary
}

// Bounded by MAX_WORKFLOW_STEPS (40). Prefer exact matches when repeated
// actions surround an insertion, then pair edits of the same action. Distinct
// actions always appear as a removal and addition, never as a field edit.
const gapCost = 4
function pairCost(before, after) {
  if (before.name !== after.name) return Infinity
  let edits = 0
  for (const field of stepFields) {
    if (!sameValue(field, readField(before, field), readField(after, field))) edits++
  }
  return edits ? 2 + Math.min(edits, 5) : 0
}

function alignSteps(previous, next) {
  const rows = previous.length
  const cols = next.length
  const costs = Array.from({ length: rows + 1 }, () => new Uint16Array(cols + 1))
  const choices = Array.from({ length: rows }, () => new Array(cols))
  for (let i = rows; i >= 0; i--) costs[i][cols] = (rows - i) * gapCost
  for (let j = cols; j >= 0; j--) costs[rows][j] = (cols - j) * gapCost
  for (let i = rows - 1; i >= 0; i--) {
    for (let j = cols - 1; j >= 0; j--) {
      const edit = pairCost(previous[i], next[j])
      const pair = edit + costs[i + 1][j + 1]
      const remove = gapCost + costs[i + 1][j]
      const add = gapCost + costs[i][j + 1]
      const best = Math.min(pair, remove, add)
      costs[i][j] = best
      choices[i][j] = best === pair ? (edit ? 'changed' : 'unchanged') : best === remove ? 'removed' : 'added'
    }
  }

  const steps = []
  let i = 0
  let j = 0
  while (i < rows || j < cols) {
    const kind = i === rows ? 'added' : j === cols ? 'removed' : choices[i][j]
    const before = kind === 'added' ? null : previous[i]
    const after = kind === 'removed' ? null : next[j]
    steps.push({
      kind,
      action: (after ?? before).name,
      from: before ? ++i : null,
      to: after ? ++j : null,
      fields: kind === 'unchanged' ? [] : fieldDiff(before ?? {}, after ?? {}, stepFields),
    })
  }
  return steps
}

export function compareWorkflows(previous, next) {
  let left
  let right
  try {
    left = validateWorkflow(previous)
    right = validateWorkflow(next)
  } catch {
    // Validator errors may include user-provided labels.
    return { invalid: true }
  }
  const metadata = fieldDiff(left, right, ['scope', 'name', 'description', 'appHint'])
  const params = parameterDiff(left.params, right.params)
  const steps = alignSteps(left.steps, right.steps)
  const counts = { added: 0, removed: 0, changed: 0, unchanged: 0 }
  for (const step of steps) counts[step.kind]++
  return {
    invalid: false,
    metadata,
    params,
    steps,
    counts,
    identical: !metadata.length && !Object.values(params).some(Boolean) && counts.unchanged === steps.length,
  }
}
