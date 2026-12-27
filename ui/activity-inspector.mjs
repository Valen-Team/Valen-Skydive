import { actionKindLabel } from '../src/activity.mjs'
import { activityTrace, inspectSteps, stepSelection } from './activity-trace.mjs'

function messages(locale) {
  const tr = (en, zh, es, pt) => ({ en, zh, es, pt })[locale] ?? en
  return {
    open: tr('Inspect steps', '查看步骤详情', 'Inspeccionar pasos', 'Inspecionar etapas'),
    title: tr('Run details', '执行详情', 'Detalles de ejecución', 'Detalhes da execução'),
    close: tr('Close', '关闭', 'Cerrar', 'Fechar'),
    elapsed: tr('Total time', '总时长', 'Duración total', 'Tempo total'),
    shown: tr('Steps shown', '显示步骤', 'Pasos visibles', 'Etapas exibidas'),
    longest: tr('Longest step', '最长耗时', 'Paso más largo', 'Etapa mais longa'),
    verified: tr('Verified', '已核实', 'Verificados', 'Verificadas'),
    kind: tr('Action', '动作', 'Acción', 'Ação'),
    outcome: tr('Result', '结果', 'Resultado', 'Resultado'),
    order: tr('Order', '排序', 'Orden', 'Ordem'),
    time: tr('First to last', '从最早开始', 'Más antiguos', 'Mais antigas'),
    recent: tr('Latest first', '最近优先', 'Más recientes', 'Mais recentes'),
    slow: tr('Longest first', '耗时最长优先', 'Mayor duración', 'Mais demoradas'),
    all: tr('All', '全部', 'Todos', 'Todas'),
    reset: tr('Reset filters', '重置筛选', 'Restablecer filtros', 'Redefinir filtros'),
    empty: tr('No matching steps', '没有匹配的步骤', 'No hay pasos coincidentes', 'Nenhuma etapa encontrada'),
    start: tr('Proposed at', '提议时间', 'Propuesta en', 'Proposta em'),
    duration: tr('Duration', '耗时', 'Duración', 'Duração'),
    steps: tr('Steps', '步骤', 'Pasos', 'Etapas'),
    keyboard: tr('↑ ↓ to move between steps', '↑ ↓ 切换步骤', '↑ ↓ para recorrer los pasos', '↑ ↓ para navegar pelas etapas'),
    save: tr('Export visible steps', '导出可见步骤', 'Exportar pasos visibles', 'Exportar etapas exibidas'),
    privacy: tr('Practice only: local JSON with action kinds, results and timings.', '仅限练习：本地 JSON 仅含动作类型、结果和时间。',
      'Solo práctica: JSON local con tipos de acción, resultados y tiempos.', 'Só na prática: JSON local com tipos de ação, resultados e tempos.'),
    failed: tr('Could not create the file.', '无法创建文件。', 'No se pudo crear el archivo.', 'Não foi possível criar o arquivo.'),
    results: {
      proposed: tr('Proposed', '已提议', 'Propuesto', 'Proposta'),
      cancelled: tr('Cancelled', '已取消', 'Cancelado', 'Cancelada'),
      uncertain: tr('Uncertain', '结果不确定', 'Incierto', 'Incerta'),
      executed: tr('Sent · unverified', '已发起 · 未核实', 'Enviado · sin verificar', 'Enviada · não verificada'),
      verified: tr('Verified', '已核实', 'Verificado', 'Verificada'),
      previewed: tr('Preview only', '仅预演', 'Solo vista previa', 'Só prévia'),
      failed: tr('Failed', '失败', 'Fallido', 'Falhou'),
      unknown: tr('Unknown', '未知', 'Desconocido', 'Desconhecido'),
    },
  }
}

function download(doc, elapsedMs, visible) {
  const json = JSON.stringify({ version: 1, elapsedMs, steps: visible }, null, 2)
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
  const link = doc.createElement('a')
  try {
    link.href = url
    link.download = 'open-skydive-steps.json'
    doc.body.append(link)
    link.click()
  } finally {
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}

export function addInspector(container, report, locale, formatDuration) {
  const doc = container.ownerDocument
  if (!doc?.defaultView || doc.defaultView.sky) return
  const trace = activityTrace(report)
  if (!trace.steps.length) return
  const copy = messages(locale)
  const button = doc.createElement('button')
  button.type = 'button'
  button.className = 'traceOpen'
  button.textContent = copy.open
  button.setAttribute('aria-haspopup', 'dialog')
  button.onclick = () => openInspector(doc, trace, copy, locale, formatDuration)
  container.prepend(button)
}

function openInspector(doc, trace, copy, locale, formatDuration) {
  if (doc.querySelector('.traceInspector')) return
  const duration = ms => ms === null ? '—' : formatDuration(ms)
  const kindLabel = value => actionKindLabel(value, locale)
  function el(tag, className, text) {
    const node = doc.createElement(tag)
    if (className) node.className = className
    if (text !== undefined) node.textContent = text
    if (tag === 'button') node.type = 'button'
    return node
  }
  const dialog = el('dialog', 'traceInspector')
  dialog.setAttribute('aria-labelledby', 'traceHeading')
  const header = el('header')
  const title = el('h2', '', copy.title)
  title.id = 'traceHeading'
  const close = el('button', 'traceClose', copy.close)
  close.onclick = () => dialog.close()
  header.append(title, close)
  const summary = el('dl', 'traceStats')
  function stat(label) {
    const group = el('div')
    const value = el('dd')
    group.append(el('dt', '', label), value)
    summary.append(group)
    return value
  }
  stat(copy.elapsed).textContent = duration(trace.elapsedMs)
  const shown = stat(copy.shown)
  const verified = stat(copy.verified)
  const longest = stat(copy.longest)

  const controls = el('div', 'traceControls')
  function select(name, values, label) {
    const wrapper = el('label', '', copy[name])
    const field = el('select')
    field.name = name
    for (const value of values) {
      const option = el('option', '', value ? label(value) : copy.all)
      option.value = value
      field.append(option)
    }
    field.onchange = render
    wrapper.append(field)
    controls.append(wrapper)
    return field
  }
  const kind = select('kind', ['', ...new Set(trace.steps.map(step => step.kind))], kindLabel)
  const outcome = select('outcome', ['', ...new Set(trace.steps.map(step => step.outcome))], value => copy.results[value])
  const order = select('order', ['time', 'recent', 'slow'], value => copy[value])
  const reset = el('button', 'traceReset', copy.reset)
  reset.onclick = () => {
    kind.value = outcome.value = ''
    order.value = 'time'
    render()
    kind.focus()
  }
  controls.append(reset)

  const hint = el('p', 'traceHint', copy.keyboard)
  hint.id = 'traceHint'
  const list = el('div', 'traceList')
  list.setAttribute('role', 'listbox')
  list.setAttribute('aria-label', copy.steps)
  list.setAttribute('aria-describedby', hint.id)
  const empty = el('p', 'traceEmpty', copy.empty)
  empty.setAttribute('role', 'status')
  const detail = el('div', 'traceDetail')
  detail.setAttribute('role', 'status')
  const footer = el('footer')
  const note = el('small', '', copy.privacy)
  const save = el('button', 'traceSave', copy.save)
  footer.append(note, save)
  dialog.append(header, summary, controls, hint, list, empty, detail, footer)

  let visible = []
  let selected = null
  function choose(index, focus) {
    selected = visible[index]
    for (const [i, option] of Array.from(list.children).entries()) {
      option.tabIndex = i === index ? 0 : -1
      option.setAttribute('aria-selected', String(i === index))
    }
    if (!selected) return
    detail.textContent = [
      '#' + selected.index + ' ' + kindLabel(selected.kind),
      copy.start + ' ' + duration(selected.atMs),
      copy.duration + ' ' + duration(selected.durationMs),
    ].join(' · ')
    const active = list.children[index]
    if (focus) active.focus({ preventScroll: true })
    active.scrollIntoView({ block: 'nearest' })
  }
  list.onkeydown = event => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return
    const next = stepSelection(event.key, visible.indexOf(selected), visible.length)
    if (next === null) return
    event.preventDefault()
    choose(next, true)
  }
  list.onclick = event => {
    const row = event.target.closest('[role="option"]')
    if (row) choose(Array.from(list.children).indexOf(row), true)
  }
  function render() {
    const result = inspectSteps(trace.steps, { kind: kind.value, outcome: outcome.value, order: order.value })
    visible = result.visible
    shown.textContent = visible.length + ' / ' + trace.steps.length
    verified.textContent = String(result.verified)
    longest.textContent = duration(result.longest)
    list.replaceChildren()
    list.hidden = hint.hidden = save.disabled = !visible.length
    empty.hidden = !!visible.length
    detail.hidden = !visible.length
    note.textContent = copy.privacy
    for (const step of visible) {
      const row = el('div', 'traceRow')
      row.setAttribute('role', 'option')
      row.dataset.outcome = step.outcome
      const meter = el('span', 'traceMeter')
      meter.setAttribute('aria-hidden', 'true')
      const percent = result.longest ? 100 * step.durationMs / result.longest : 0
      meter.style.setProperty('--trace-width', percent + '%')
      row.append(el('span', 'traceIndex', '#' + step.index), el('strong', '', kindLabel(step.kind)),
        el('span', 'traceOutcome', copy.results[step.outcome]), meter, el('span', 'traceMs', duration(step.durationMs)))
      list.append(row)
    }
    choose(Math.max(0, visible.indexOf(selected)), false)
  }
  save.onclick = () => {
    if (!visible.length) return
    try {
      download(doc, trace.elapsedMs, visible)
    } catch {
      note.textContent = copy.failed
    }
  }
  dialog.onclose = () => dialog.remove()
  doc.body.append(dialog)
  render()
  dialog.showModal()
}
