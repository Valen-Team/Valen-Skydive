// Single, opt-in, data-only checkpoint. Task summaries never enter this schema.
// Callers must independently establish permission to persist the current task.
import { containsSecretOrSensitive, isSensitiveWorkflowStep } from './workflows.mjs'
import { isSensitiveLabel, isSensitiveRole } from './safety-floor.mjs'

export const MAX_SESSION_MEMORY_BYTES = 256 * 1024
export const SESSION_MEMORY_TTL_MS = 24 * 60 * 60 * 1000
const MAX_GOAL = 2500
const MAX_REVISIONS = 32
const MAX_HISTORY = 180
const MAX_ROUNDS = 60
const MAX_STEPS = 180
const encoder = new TextEncoder()
const names = new Set([
  'move', 'click', 'doubleClick', 'rightClick', 'clear', 'drag', 'arrow',
  'draw', 'mark', 'scroll', 'key', 'wait', 'movePanel',
])
const controlChars = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/
const privateWords = /\b(?:senha|senhas|contrase(?:ñ|n)a|contrase(?:ñ|n)as|credenciais|credenciales|c[oó]digo\s+(?:de\s+)?(?:verifica[cç][aã]o|seguran[cç]a|seguridad|verificaci[oó]n|autentica[cç][aã]o)|chave\s+(?:da\s+)?api|clave\s+(?:de\s+)?api|cart[aã]o\s+(?:de\s+)?(?:cr[eé]dito|d[eé]bito)|tarjeta\s+(?:de\s+)?(?:cr[eé]dito|d[eé]bito)|conta\s+banc[aá]ria|cuenta\s+bancaria|cpf|cvv|cvc|token|secret)\b/i
const urlCredentials = /\b(?:https?|ftp):\/\/[^\s/]+:[^\s/]+@/i
const screenPayload = /(?:\bdata:image\/|\b(?:screenshot|snapshot|frame)\s*[:=]\s*[A-Za-z0-9+/=]{32,})/i
const coordinateText = /(?:\bx\s*[:=]\s*-?\d+[,;\s]+y\s*[:=]\s*-?\d+|\(\s*-?\d+\s*,\s*-?\d+\s*\))/i
const loneSurrogate = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/

function invalid() { throw Error('SESSION_MEMORY_INVALID') }
// Match the disk writer's trailing newline as part of the byte limit.
function bytes(value) { return encoder.encode(JSON.stringify(value) + '\n').length }
function safeInt(value, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) invalid()
  return value
}
function time(value, now) { return safeInt(value, 0, now) }
function clock(now) { return safeInt(now, 0, Number.MAX_SAFE_INTEGER) }

// No getters, symbols, extra fields, custom prototypes, or sparse arrays.
// Inspect only the schema-shaped tree; never traverse arbitrary/cyclic JSON.
function record(raw, keys) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(raw))) invalid()
  const own = Reflect.ownKeys(raw)
  if (own.length !== keys.length || own.some(key => !keys.includes(key))) invalid()
  const value = Object.create(null)
  for (const key of keys) {
    const d = Object.getOwnPropertyDescriptor(raw, key)
    if (!d || !Object.hasOwn(d, 'value') || !d.enumerable) invalid()
    value[key] = d.value
  }
  return value
}
function array(raw, max, map) {
  if (!Array.isArray(raw) || Object.getPrototypeOf(raw) !== Array.prototype ||
      raw.length > max || Reflect.ownKeys(raw).length !== raw.length + 1) invalid()
  const result = []
  for (let i = 0; i < raw.length; i++) {
    const d = Object.getOwnPropertyDescriptor(raw, String(i))
    if (!d || !Object.hasOwn(d, 'value') || !d.enumerable) invalid()
    result.push(map(d.value))
  }
  return result
}
function sensitiveText(value) {
  return typeof value === 'string' &&
    (containsSecretOrSensitive(value) || isSensitiveLabel(value) || privateWords.test(value) ||
      urlCredentials.test(value) || screenPayload.test(value) || coordinateText.test(value))
}
function text(value, max = MAX_GOAL) {
  if (typeof value !== 'string' || !value.trim() || value.length > max ||
      controlChars.test(value) || loneSurrogate.test(value) || sensitiveText(value)) invalid()
  return value
}
function revisions(value) { return array(value, MAX_REVISIONS, item => text(item)) }
function goalWithRevisions(goal, edits) {
  const originalRequest = text(goal)
  const list = revisions(edits)
  if (!list.length) return originalRequest
  const result = { originalRequest, revisions: list }
  if (JSON.stringify(result).length > MAX_GOAL) invalid()
  return result
}
function actionName(value) {
  if (!names.has(value)) invalid()
  return value
}
function checkpointEntry(raw, now) {
  if (raw === null) return null
  const value = record(raw, [
    'scope', 'goal', 'revisions', 'historyLabel', 'history', 'rounds', 'spentRounds',
    'spentSteps', 'roundLimit', 'stepLimit', 'checkpoint', 'savedAt',
  ])
  if (!['desktop', 'canvas'].includes(value.scope) ||
      ![null, 'rounds', 'steps'].includes(value.checkpoint)) invalid()
  const goal = text(value.goal)
  const edits = revisions(value.revisions)
  goalWithRevisions(goal, edits)
  if (value.historyLabel !== null) invalid() // Quick-action labels are never checkpointed.
  const historyLabel = null
  const rounds = safeInt(value.rounds, 0, MAX_ROUNDS)
  const roundLimit = safeInt(value.roundLimit, 1, MAX_ROUNDS)
  const stepLimit = safeInt(value.stepLimit, 1, MAX_STEPS)
  const spentRounds = safeInt(value.spentRounds, rounds, roundLimit)
  const spentSteps = safeInt(value.spentSteps, 0, stepLimit)
  const history = array(value.history, MAX_HISTORY, item => ({
    name: actionName(record(item, ['name']).name),
  }))
  if (history.length > spentSteps) invalid()
  return {
    scope: value.scope, goal, revisions: edits, historyLabel, history,
    rounds, spentRounds, spentSteps, roundLimit, stepLimit,
    checkpoint: value.checkpoint, savedAt: time(value.savedAt, now),
  }
}
export function emptySessionMemory() {
  return { version: 1, checkpoint: null }
}

// Expiry is inclusive at the boundary: a 24-hour-old checkpoint is gone.
export function normalizeSessionMemory(value, { now = Date.now() } = {}) {
  clock(now)
  try {
    const raw = record(value, ['version', 'checkpoint'])
    if (raw.version !== 1) invalid()
    const checkpoint = checkpointEntry(raw.checkpoint, now)
    const canonical = { version: 1, checkpoint }
    if (bytes(canonical) > MAX_SESSION_MEMORY_BYTES) invalid()
    return checkpoint && now - checkpoint.savedAt >= SESSION_MEMORY_TTL_MS
      ? emptySessionMemory() : canonical
  } catch { return invalid() }
}

export function setSessionCheckpoint(state, checkpoint, { now = Date.now() } = {}) {
  const canonical = normalizeSessionMemory(state, { now })
  return normalizeSessionMemory({ ...canonical, checkpoint }, { now })
}

const deniedFlags = [
  'skipMemory', 'external', 'workflow', 'live', 'walkthrough', 'navigation',
  'sensitive', 'excluded', 'protectedHit', 'sensitiveFocused', 'memorySensitive',
  'memoryExcluded', 'persistenceBlocked', 'memoryBlocked',
]
const rawTextFields = ['text', 'expectedEffect', 'review', 'label', 'target',
  'context', 'note', 'role', 'subrole', 'key']

function inspectTask(task, policyAllowed) {
  if (!task || policyAllowed !== true || deniedFlags.some(flag => task[flag]) ||
      task.flow ||
      // Quick-action labels are paired with rendered templates that can contain
      // arbitrary selected/clipboard text, even if no type step occurred.
      task.historyLabel != null || task.displayGoal != null ||
      task.axContext?.sensitiveFocused || task.axContext?.protectedHit) invalid()
  const goal = text(task.goal)
  const edits = revisions(task.revisions ?? [])
  // Earlier carried steps are bounded. A revision after typing could repeat
  // a discarded raw input value; exclude it instead of retaining a hash/value.
  if (task.memoryHadType && edits.length) invalid()
  goalWithRevisions(goal, edits)
  const historyLabel = task.historyLabel == null ? null : text(task.historyLabel, 120)
  const persistedText = [goal, ...edits, ...(historyLabel === null ? [] : [historyLabel])]
  // Even ordinary typed values are never persisted in a summary's user prose.
  // Likewise, don't retain control labels captured from the current screen.
  const embedded = value => typeof value === 'string' && value.trim() &&
    persistedText.some(item => item.normalize('NFKC').includes(value.normalize('NFKC')))
  if (task.axLabels instanceof Set) {
    if (task.axLabels.size > 2000) invalid()
    for (const label of task.axLabels) {
      if (typeof label === 'string' && label.length >= 2 && embedded(label)) invalid()
    }
  }
  const history = task.history ?? []
  const recorded = task.recordedSteps ?? []
  const pending = task.pending ?? []
  for (const steps of [history, recorded, pending]) {
    if (!Array.isArray(steps) || steps.length > MAX_HISTORY) invalid()
    for (const step of steps) {
      if (!step || typeof step !== 'object' || isSensitiveWorkflowStep(step) ||
          step.excluded || step.skipMemory || step.protectedHit || step.sensitiveFocused ||
          (Array.isArray(step.protectedRects) && step.protectedRects.length) ||
          isSensitiveRole(step.role, step.subrole) ||
          rawTextFields.some(field => sensitiveText(step[field]))) invalid()
      if (step.name === 'type' && embedded(step.text)) invalid()
      // Draft recipient/body belongs neither in memory nor crash recovery.
      if (step.messageReview) invalid()
    }
  }
  return { goal, edits, historyLabel, history, recorded, pending }
}

export function projectCheckpoint(task, {
  scope, now = Date.now(), policyAllowed = false,
} = {}) {
  try {
    const { goal, edits, historyLabel, history, recorded, pending } = inspectTask(task, policyAllowed)
    clock(now)
    // A task that typed text cannot reconstruct its duplicate-input guard
    // without saving that text. Leave it non-resumable across restarts.
    if (task.local || task.voice || task.awaitingRevision || task.inputInFlight || task.interruptedInput ||
        task.unresolvedInput || task.inputRecoveryToken || task.inputRecoveryAuth ||
        task.dispatchedAction || task.recovering || task.memoryUncertain || task.memoryHadType ||
        task.progress?.uncertain || task.activity?.budget ||
        [...history, ...recorded, ...pending].some(step => step.name === 'type')) invalid()
    return checkpointEntry({
      scope, goal, revisions: edits, historyLabel,
      history: history.map(step => ({ name: actionName(step.name) })),
      rounds: task.rounds ?? 0, spentRounds: task.spentRounds ?? task.rounds ?? 0,
      spentSteps: task.spentSteps ?? history.length,
      roundLimit: task.roundLimit, stepLimit: task.stepLimit,
      checkpoint: task.checkpoint ?? null, savedAt: now,
    }, now)
  } catch { return null }
}
