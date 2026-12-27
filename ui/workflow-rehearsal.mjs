import { MAX_PARAM_VALUE_LEN } from '../src/workflows.mjs'
import { rehearsalCopy } from './workflow-rehearsal-copy.mjs'
import { planRehearsal, rehearsalTemplate, sampleValues } from './workflow-rehearsal-plan.mjs'

function element(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text != null) node.textContent = text
  return node
}

function button(title, action, className = 'outline') {
  const node = element('button', className, title)
  node.type = 'button'
  node.onclick = action
  return node
}

function field(list, label, value) {
  if (value == null || value === '') return
  list.append(element('dt', '', label), element('dd', '', value))
}

function details(preview, copy) {
  const list = element('dl', 'wfr-data')
  field(list, copy.target, preview.target || preview.canvasTarget)
  field(list, copy.role, preview.role)
  field(list, copy.context, preview.context)
  field(list, copy.text, preview.text)
  field(list, copy.key, preview.key)
  field(list, copy.label, preview.label)
  if (preview.ms) field(list, copy.wait, preview.ms + ' ms')
  if (preview.name === 'scroll') {
    field(list, copy.scroll, 'X ' + (preview.dx ?? 0) + ' · Y ' + (preview.dy ?? 0))
  }
  if (preview.messageReview) {
    field(list, copy.recipient, preview.messageReview.recipient)
    field(list, copy.text, preview.messageReview.text)
  }
  field(list, copy.expectedEffect, preview.expectedEffect)
  field(list, copy.comment, preview.note)
  return list
}

// Normalized coordinates are a hint, never a screenshot or a resolved target.
function positionMap({ relativePos, relativeEnd }, copy) {
  const map = element('figure', 'wfr-map')
  const grid = element('div', 'wfr-grid')
  grid.setAttribute('aria-hidden', 'true')
  const points = [relativePos, relativeEnd].filter(Boolean)
  for (const [index, point] of points.entries()) {
    const dot = element('span', '', index + 1)
    dot.style.left = point.x / 10 + '%'
    dot.style.top = point.y / 10 + '%'
    grid.append(dot)
  }
  const positions = points.map(p => 'X ' + p.x / 10 + '% · Y ' + p.y / 10 + '%')
  map.append(grid, element('figcaption', '', copy.coordinates + ' · ' + positions.join(' → ')))
  return map
}

function stepCard(item, copy, edit) {
  const card = element('section', 'wfr-step')
  card.append(element('h3', '', copy[item.name]))
  if (item.problem) {
    const names = item.pending.length ? ' · ' + item.pending.join(', ') : ''
    card.append(element('p', 'wfr-warning', copy[item.problem] + names))
  } else {
    const list = details(item.preview, copy)
    if (list.childElementCount) card.append(list)
    if (item.preview.relativePos) card.append(positionMap(item.preview, copy))
    if (item.checks.length) {
      card.append(element('h4', '', copy.check))
      for (const check of item.checks) card.append(element('p', '', copy[check]))
    }
  }
  if (item.names.length) {
    const name = item.pending[0] ?? item.names[0]
    card.append(button(copy.edit, () => edit(name), 'wfr-link'))
  }
  return card
}

function summary(plan, copy, navigate, edit) {
  const section = element('section', 'wfr-step')
  const stats = element('dl', 'wfr-data')
  field(stats, copy.steps, plan.steps.length)
  field(stats, copy.required, plan.required)
  field(stats, copy.blocked, plan.pending)
  field(stats, copy.review, plan.review)
  field(stats, copy.waitMs, plan.waitMs + ' ms')
  section.append(stats)
  const badInputs = plan.params.filter(param => param.problem)
  for (const param of badInputs) {
    section.append(button(copy.edit + ' · ' + param.label, () => edit(param.name), 'wfr-link'))
  }
  if (!badInputs.length && !plan.pending) section.append(element('p', '', copy.ready))
  const items = plan.steps.filter(item => item.problem || item.checks.length)
  if (items.length) section.append(element('h4', '', copy.check))
  for (const item of items) {
    const label = (item.index + 1) + ' · ' + copy[item.name]
    const description = item.problem ? copy[item.problem] : item.checks.map(check => copy[check]).join(' ')
    const link = button(label, () => navigate(item.index), 'wfr-link')
    section.append(link, element('p', '', description))
  }
  return section
}

function openRehearsal(workflow, copy, desktop) {
  const template = rehearsalTemplate(workflow)
  const values = sampleValues(template, copy.sample)
  const dialog = element('dialog', 'wfr')
  dialog.id = 'wfRehearsal'
  dialog.setAttribute('aria-labelledby', 'wfrTitle')
  dialog.setAttribute('aria-describedby', 'wfrIntro')
  const heading = element('h2', '', template.name)
  heading.id = 'wfrTitle'
  const intro = element('p', 'wfr-intro', copy.note)
  intro.id = 'wfrIntro'
  const header = element('div', 'wfr-head')
  const titles = element('div')
  titles.append(element('strong', '', copy.title), heading)
  const close = button(copy.close, () => dialog.close())
  close.autofocus = true
  header.append(titles, close)
  const body = element('div', 'wfr-scroll')
  const scope = element('p', 'wfr-scope', copy.scope + ' · ' + copy[template.scope])
  body.append(intro, scope)
  const content = element('div', 'wfr-content')
  const progress = element('progress')
  progress.max = template.steps.length
  progress.setAttribute('aria-label', copy.steps)
  const status = element('p', 'wfr-status')
  status.setAttribute('role', 'status')
  status.tabIndex = -1
  const select = element('select')
  select.setAttribute('aria-label', copy.step)
  select.onchange = () => navigate(select.selectedIndex)
  const footer = element('div', 'wfr-foot')
  const back = button(copy.back, () => navigate(index - 1))
  const next = button(copy.next, () => navigate(index === template.steps.length ? 0 : index + 1), 'solid')
  const overview = button(copy.summary, () => navigate(template.steps.length))
  footer.append(back, overview, next)
  let index = 0
  const fields = new Map()
  const examples = element('details', 'wfr-examples')
  if (template.params.length) {
    examples.append(element('summary', '', copy.samples + ' (' + template.params.length + ')'))
    const hint = element('p', '', copy.hint)
    hint.id = 'wfrHint'
    examples.append(hint)
    for (const [number, param] of template.params.entries()) {
      const label = element('label')
      const input = element('input')
      input.type = 'text'
      input.maxLength = MAX_PARAM_VALUE_LEN
      input.autocomplete = 'off'
      input.spellcheck = false
      input.value = values[param.name]
      input.oninput = () => {
        values[param.name] = input.value
        render()
      }
      const note = element('small')
      note.id = 'wfrInfo' + number
      input.setAttribute('aria-describedby', 'wfrHint ' + note.id)
      label.append(element('span', '', param.label + (param.required ? ' *' : '')), input)
      examples.append(label, note)
      fields.set(param.name, { input, note })
    }
    examples.append(button(copy.reset, () => {
      Object.assign(values, sampleValues(template, copy.sample))
      for (const [name, { input }] of fields) input.value = values[name]
      render()
    }))
    body.append(examples)
  }
  body.append(select, progress, status, content)
  dialog.append(header, body, footer)

  function navigate(to) {
    if (to < 0 || to > template.steps.length) return
    index = to
    render()
    status.focus({ preventScroll: true })
    status.scrollIntoView({ block: 'nearest' })
  }

  function edit(name) {
    examples.open = true
    const { input } = fields.get(name)
    input.focus()
    input.select()
  }

  function render() {
    const plan = planRehearsal(template, values, desktop)
    const total = plan.steps.length
    const last = index === total
    const current = plan.steps[index]
    scope.textContent = copy.scope + ' · ' + copy[template.scope] + (plan.scopeMismatch ? ' · ' + copy.mismatch : '')
    scope.classList.toggle('wfr-warning', plan.scopeMismatch)
    for (const param of plan.params) {
      const { input, note } = fields.get(param.name)
      const usage = param.usedBy.length ? copy.steps + ' ' + param.usedBy.map(i => i + 1).join(', ') : copy.unused
      note.textContent = param.problem ? copy[param.problem] : usage
      input.setAttribute('aria-invalid', String(Boolean(param.problem)))
      note.classList.toggle('wfr-warning', Boolean(param.problem))
    }
    select.replaceChildren()
    for (const item of plan.steps) {
      const prefix = item.problem ? '! ' : ''
      select.append(element('option', '', prefix + (item.index + 1) + ' · ' + copy[item.name]))
    }
    select.append(element('option', '', copy.summary))
    select.selectedIndex = index
    progress.value = Math.min(index + 1, total)
    const title = last ? copy.summary : copy.step + ' ' + (index + 1) + ' / ' + total
    status.textContent = title + (plan.pending ? ' · ' + copy.blocked + ' ' + plan.pending : '')
    content.replaceChildren(last ? summary(plan, copy, navigate, edit) : stepCard(current, copy, edit))
    back.disabled = index === 0
    next.textContent = last ? copy.restart : index === total - 1 ? copy.summary : copy.next
    overview.hidden = index >= total - 1
  }

  render()
  dialog.addEventListener('close', () => dialog.remove(), { once: true })
  document.getElementById('workflowsPanel').append(dialog)
  dialog.showModal()
}

export function createRehearsalButton(workflow, lang, isDesktop, report) {
  const copy = rehearsalCopy(lang)
  const open = button(copy.open, () => {
    try {
      openRehearsal(workflow, copy, isDesktop())
    } catch (error) {
      report(error)
    }
  })
  open.dataset.wfAction = 'rehearse'
  open.setAttribute('aria-haspopup', 'dialog')
  open.setAttribute('aria-label', copy.open + ' · ' + workflow.name)
  return open
}
