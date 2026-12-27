import { sanitizeActionKind } from '../src/activity.mjs'

const outcomes = new Set(['proposed', 'cancelled', 'uncertain', 'executed', 'previewed', 'verified', 'failed'])
const millis = value => Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER
  ? Math.round(value)
  : null

// Match the in-memory history cap in Activity.propose. Never serialize the source object.
export function activityTrace(report) {
  const input = Array.isArray(report?.history) && report.history.length ? report.history : report?.timeline
  const source = Array.isArray(input) ? input : []
  const steps = []
  for (let i = Math.max(0, source.length - 180); i < source.length; i++) {
    const raw = source[i]
    steps.push({
      index: steps.length + 1,
      kind: sanitizeActionKind(raw?.kind),
      outcome: outcomes.has(raw?.outcome) ? raw.outcome : 'unknown',
      atMs: millis(raw?.atMs),
      durationMs: millis(raw?.durationMs),
    })
  }
  return {
    version: 1,
    elapsedMs: millis(report?.elapsedMs),
    steps,
  }
}

export function inspectSteps(steps, { kind = '', outcome = '', order = 'time' } = {}) {
  const visible = steps.filter(step =>
    (!kind || step.kind === kind) && (!outcome || step.outcome === outcome))
  if (order === 'slow') {
    visible.sort((a, b) => (b.durationMs ?? -1) - (a.durationMs ?? -1) || a.index - b.index)
  } else if (order === 'recent') {
    visible.reverse()
  }
  let longest = null
  let verified = 0
  for (const step of visible) {
    if (step.durationMs !== null && (longest === null || step.durationMs > longest)) {
      longest = step.durationMs
    }
    if (step.outcome === 'verified') verified++
  }
  return { visible, verified, longest }
}

export function stepSelection(key, current, length) {
  if (!length) return null
  switch (key) {
    case 'Home': return 0
    case 'End': return length - 1
    case 'ArrowDown': return Math.min(length - 1, current + 1)
    case 'ArrowUp': return Math.max(0, current - 1)
    default: return null
  }
}
