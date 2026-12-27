function searchable(value) {
  return String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

export function workflowResults(items, { query = '', filter = '', order = '', locale = 'en' } = {}) {
  const terms = searchable(query).trim().split(/\s+/).filter(Boolean)
  const result = items.filter(item => {
    if (filter === 'parameters' && !item.params?.length) return false
    if (filter === 'fixed' && item.params?.length) return false
    if (['canvas', 'desktop', 'any'].includes(filter) && item.scope !== filter) return false
    if (!terms.length) return true
    const fields = [item.name, item.description, ...(item.params ?? []).map(p => p.name)]
    const haystack = searchable(fields.join(' '))
    return terms.every(term => haystack.includes(term))
  })
  if (order === 'name') {
    const collator = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' })
    result.sort((a, b) => collator.compare(a.name, b.name))
  } else if (order === 'updated') {
    const time = item => Date.parse(item.updatedAt) || 0
    result.sort((a, b) => time(b) - time(a))
  } else if (order === 'steps') {
    result.sort((a, b) => a.steps.length - b.steps.length)
  }
  return result
}

// Saved definitions are canonicalized by the workflow store. Timestamps
// are not the identity of a selection (two saves may share a timestamp,
// and legacy records without timestamps get a fresh value when read).
export function workflowRevision({ createdAt, updatedAt, ...definition }) {
  return JSON.stringify(definition)
}

export function exportMatchesSelection(json, selection) {
  try {
    const items = JSON.parse(json).workflows
    if (!Array.isArray(items) || !selection.size || items.length !== selection.size) return false
    const seen = new Set()
    for (const item of items) {
      if (!selection.has(item.id) || seen.has(item.id) || selection.get(item.id) !== workflowRevision(item)) return false
      seen.add(item.id)
    }
    return true
  } catch {
    return false
  }
}

export function workflowLabels(locale) {
  const tr = (en, zh, es, pt) => ({ en, zh, es, pt })[locale] ?? en
  return {
    library: tr('Find and select workflows', '查找并选择工作流', 'Buscar y seleccionar flujos', 'Buscar e selecionar fluxos'),
    query: tr('Name, description or parameter', '名称、说明或参数', 'Nombre, descripción o parámetro', 'Nome, descrição ou parâmetro'),
    filter: tr('Filter', '筛选', 'Filtrar', 'Filtrar'),
    all: tr('All workflows', '全部工作流', 'Todos los flujos', 'Todos os fluxos'),
    parameters: tr('With parameters', '有参数', 'Con parámetros', 'Com parâmetros'),
    fixed: tr('No parameters', '无参数', 'Sin parámetros', 'Sem parâmetros'),
    canvas: tr('Canvas only', '仅画布', 'Solo lienzo', 'Só tela de prática'),
    desktop: tr('Desktop only', '仅桌面', 'Solo escritorio', 'Só área de trabalho'),
    any: tr('Both modes', '两种模式', 'Ambos modos', 'Ambos os modos'),
    order: tr('Sort by', '排序', 'Ordenar por', 'Ordenar por'),
    original: tr('Original order', '原始顺序', 'Orden original', 'Ordem original'),
    name: tr('Name (A–Z)', '名称（A–Z）', 'Nombre (A–Z)', 'Nome (A–Z)'),
    updated: tr('Last updated', '最近更新', 'Actualización reciente', 'Última atualização'),
    steps: tr('Fewest steps', '步骤最少', 'Menos pasos', 'Menos etapas'),
    reset: tr('Reset filters', '重置筛选', 'Restablecer filtros', 'Redefinir filtros'),
    select: tr('Select', '选择', 'Seleccionar', 'Selecionar'),
    visible: tr('Select visible', '选择可见项', 'Seleccionar visibles', 'Selecionar visíveis'),
    clear: tr('Clear selection', '清空选择', 'Quitar selección', 'Limpar seleção'),
    export: tr('Export selected', '导出所选', 'Exportar selección', 'Exportar seleção'),
    empty: tr('No matches', '无匹配结果', 'Sin resultados', 'Nenhum resultado'),
    hidden: tr('Outside filter', '筛选外', 'Fuera del filtro', 'Fora do filtro'),
    stale: tr('The library changed. Reopen the panel and select again.', '工作流库已更改。请重新打开面板并选择。', 'La biblioteca cambió. Vuelve a abrir el panel y selecciona de nuevo.', 'A biblioteca mudou. Reabra o painel e selecione novamente.'),
  }
}

export function mountWorkflowLibrary(list, { locale, refresh, exportSelected, onExport, onError }) {
  const doc = list.ownerDocument
  const text = workflowLabels(locale)
  const selected = new Map()
  let visible = []
  let current = []
  let generation = 0
  let busy = false
  function create(tag, label) {
    const node = doc.createElement(tag)
    if (label) node.textContent = label
    return node
  }
  const root = create('details')
  root.className = 'wfLibrary'
  const toggle = create('summary', text.library)
  const search = create('input')
  search.type = 'search'
  search.placeholder = text.query
  search.setAttribute('aria-label', text.query)
  search.maxLength = 160
  search.autocomplete = 'off'
  search.spellcheck = false
  search.oninput = refresh
  search.onkeydown = event => {
    if (event.isComposing) return
    if (event.key === 'Escape' && search.value) {
      event.preventDefault()
      event.stopPropagation()
      search.value = ''
      refresh()
    }
  }
  function select(name, keys) {
    const field = create('select')
    field.name = name
    field.setAttribute('aria-label', text[name])
    for (const [i, key] of keys.entries()) {
      const option = create('option', text[key])
      option.value = i === 0 ? '' : key
      field.append(option)
    }
    field.onchange = refresh
    return field
  }
  const filters = create('div')
  filters.className = 'wfLibraryFilters'
  const filter = select('filter', ['all', 'parameters', 'fixed', 'canvas', 'desktop', 'any'])
  const order = select('order', ['original', 'name', 'updated', 'steps'])
  filters.append(filter, order)
  const status = create('div')
  status.setAttribute('role', 'status')
  const actions = create('div')
  actions.className = 'wfLibraryActions'
  function button(key, click) {
    const node = create('button', text[key])
    node.type = 'button'
    node.className = 'outline'
    node.dataset.libraryAction = key
    node.onclick = click
    actions.append(node)
    return node
  }
  const reset = button('reset', () => {
    clearFilters()
    refresh()
    search.focus()
  })
  const selectVisible = button('visible', () => {
    for (const wf of visible) selected.set(wf.id, workflowRevision(wf))
    refresh()
  })
  const clear = button('clear', () => {
    selected.clear()
    refresh()
  })
  const save = button('export', async () => {
    const ids = current.filter(item => selected.has(item.id)).map(item => item.id)
    // The desktop store treats an empty ID list as an export of everything.
    if (!ids.length || busy) return
    const selection = new Map(selected)
    const ticket = ++generation
    busy = true
    sync()
    try {
      const json = await exportSelected(ids)
      if (ticket !== generation) return
      // Export reads current storage; a different tab or desktop update
      // can replace a selected definition before that read.
      if (!exportMatchesSelection(json, selection)) {
        selected.clear()
        refresh()
        onError(Error(text.stale))
        return
      }
      onExport(json)
    } catch (error) {
      if (ticket === generation) onError(error)
    } finally {
      if (ticket === generation) {
        busy = false
        sync()
      }
    }
  })
  root.append(toggle, search, filters, status, actions)
  list.before(root)
  function clearFilters() {
    search.value = filter.value = order.value = ''
  }
  function sync() {
    const n = visible.filter(item => selected.has(item.id)).length
    const hidden = selected.size - n
    status.textContent = [
      visible.length ? visible.length + ' / ' + current.length : text.empty,
      hidden ? text.hidden + ' ' + hidden : '',
    ].filter(Boolean).join(' · ')
    reset.disabled = !(search.value || filter.value || order.value)
    selectVisible.disabled = visible.length === n
    clear.disabled = !selected.size
    save.textContent = text.export + ' (' + selected.size + ')'
    save.disabled = !selected.size || busy
  }
  root.ontoggle = () => {
    if (!root.open) {
      clearFilters()
      selected.clear()
    }
    refresh()
  }
  function update(items) {
    current = items
    generation++
    busy = false
    const revisions = new Map(items.map(item => [item.id, item]))
    for (const [id, revision] of selected) {
      if (!revisions.has(id) || workflowRevision(revisions.get(id)) !== revision) selected.delete(id)
    }
    visible = root.open
      ? workflowResults(items, { query: search.value, filter: filter.value, order: order.value, locale })
      : items
    sync()
    return visible
  }
  function addCheckbox(head, item) {
    if (!root.open) return
    const input = create('input')
    input.type = 'checkbox'
    input.className = 'wfLibrarySelection'
    input.autocomplete = 'off'
    input.checked = selected.has(item.id)
    input.setAttribute('aria-label', text.select + ' ' + item.name)
    input.onchange = () => {
      if (input.checked) selected.set(item.id, workflowRevision(item))
      else selected.delete(item.id)
      generation++
      busy = false
      sync()
    }
    head.prepend(input)
  }
  function invalidate() {
    generation++
    busy = false
    sync()
  }
  function dispose() {
    generation++
    root.ontoggle = null
    root.remove()
    selected.clear()
    clearFilters()
  }
  return { update, addCheckbox, invalidate, dispose }
}
