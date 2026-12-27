import {
  MAX_PARAM_VALUE_LEN,
  containsSecretOrSensitive,
  extractPlaceholders,
  renderWorkflowSteps,
  resolveWorkflowParams,
  validateWorkflow,
} from '../src/workflows.mjs'

// No session, IPC, observation or storage. Saved defaults are deliberately
// excluded so a preview never substitutes a real value for a missing example.
export function rehearsalTemplate(raw) {
  const workflow = validateWorkflow(raw)
  const { missing } = resolveWorkflowParams(workflow)
  const required = new Set(missing.map(param => param.name))
  const params = workflow.params.map(({ name, label, required: declaredRequired, defaultValue }) => ({
    name,
    label,
    required: required.has(name),
    allowEmpty: !declaredRequired && !defaultValue,
    usedBy: [],
  }))
  const byName = new Map(params.map(param => [param.name, param]))
  const steps = workflow.steps.map((step, index) => {
    const names = extractPlaceholders({ steps: [step] })
    for (const name of names) byName.get(name).usedBy.push(index)
    return { step, names }
  })
  return { name: workflow.name, scope: workflow.scope, params, steps }
}

export function sampleValues(template, prefix) {
  return Object.fromEntries(template.params.map(({ name }, index) => [name, prefix + ' ' + (index + 1)]))
}

function valueProblem(value) {
  if (typeof value !== 'string' || !value.trim()) return 'empty'
  if (value.length > MAX_PARAM_VALUE_LEN || /[\u0000-\u001f\u007f]/u.test(value)) return 'invalid'
  if (containsSecretOrSensitive(value)) return 'sensitive'
  return null
}

function checkStep(step) {
  const checks = []
  if (step.messageReview) checks.push('message')
  if (step.parameterizedTarget) checks.push('variable')
  if (step.relativePos && !step.target && !step.canvasTarget) checks.push('position')
  if (step.name === 'type' || step.name === 'key') checks.push('focus')
  return checks
}

export function planRehearsal(template, values = {}, desktop = false) {
  const params = template.params.map(param => {
    const value = Object.hasOwn(values, param.name) ? values[param.name] : ''
    return { ...param, problem: value === '' && param.allowEmpty ? null : valueProblem(value) }
  })
  const allowEmpty = new Set(params.filter(p => p.allowEmpty).map(p => p.name))
  const invalid = new Set(params.filter(p => p.problem).map(p => p.name))
  const steps = template.steps.map(({ step, names }, index) => {
    const pending = names.filter(name => invalid.has(name))
    const base = { index, name: step.name, names, pending, checks: [], preview: null }
    if (pending.length) return { ...base, problem: 'pending' }
    try {
      // A bad substitution in one step must not hide unrelated steps.
      const args = Object.fromEntries(names.filter(name => Object.hasOwn(values, name)).map(name => [name, values[name]]))
      const stepParams = names.map(name => ({ name, required: !allowEmpty.has(name) }))
      const [preview] = renderWorkflowSteps({ name: template.name, id: 'rehearsal', params: stepParams, steps: [step] }, args)
      // Individually harmless examples can assemble a sensitive payload.
      if (containsSecretOrSensitive(JSON.stringify(preview))) return { ...base, problem: 'sensitive' }
      return { ...base, problem: null, checks: checkStep(preview), preview }
    } catch {
      return { ...base, problem: 'substitution' }
    }
  })
  const mode = desktop ? 'desktop' : 'canvas'
  return {
    mode,
    scopeMismatch: template.scope !== 'any' && template.scope !== mode,
    params,
    steps,
    pending: steps.filter(step => step.problem).length,
    review: steps.filter(step => step.checks.length).length,
    required: params.filter(param => param.required).length,
    waitMs: steps.reduce((ms, item) => ms + (item.preview?.ms ?? 0), 0),
  }
}
