// Settings panel for saved summaries. Saved text is only ever set as textContent.
import { rankSavedSummaries } from '../src/summary-recall.mjs'

export function installTaskMemory({ call, t, $, manage }) {
  let state = null
  let editing = null
  let previewing = null
  let confirmingClear = false
  let busy = false
  let failure = ''
  let searchQuery = ''
  const messages = {
    TASK_MEMORY_INVALID: '无法保存：标题或内容为空、过长，或看起来包含密钥或密码。',
    TASK_MEMORY_FULL: '已达到摘要数量上限，请先删除一项。',
    TASK_MEMORY_CHANGED: '摘要或模型已发生变化，请重新查看后确认。',
    TASK_MEMORY_UNAVAILABLE: '摘要文件无法读取。可以全部删除后重新开始。',
  }
  const destinationText = to => to.model + ' · ' + to.endpoint

  function button(label, action) {
    const el = document.createElement('button')
    el.type = 'button'
    el.className = 'outline'
    el.textContent = t(label)
    el.disabled = busy
    el.onclick = action
    return el
  }

  function render() {
    const box = $('taskMemoryBox')
    box.hidden = !state
    // Items stay on disk while the feature is off, when they are not listed.
    $('taskMemoryResetNote').hidden = !state
    if (!state) return
    $('taskMemoryEnabled').checked = state.enabled
    $('taskMemoryEnabled').disabled = busy
    $('taskMemoryForm').hidden = !state.enabled
    $('taskMemorySave').disabled = busy
    $('taskMemoryCancelEdit').hidden = !editing
    $('taskMemoryClear').disabled = busy
    $('taskMemoryClear').textContent = t(confirmingClear ? '确认全部删除' : '删除全部摘要')
    const searchRow = $('taskMemorySearchRow')
    const searchInput = $('taskMemorySearch')
    if (searchRow) searchRow.hidden = !state.enabled || !state.items.length
    if (!state.enabled && searchQuery) {
      searchQuery = ''
      if (searchInput) searchInput.value = ''
    }
    const activeQuery = searchQuery.trim()
    const visibleItems = activeQuery
      ? rankSavedSummaries(state.items, { query: activeQuery, limit: state.items.length }).map(entry => entry.item)
      : state.items
    $('taskMemoryList').replaceChildren(...visibleItems.map(item => {
      const row = document.createElement('li')
      const title = document.createElement('strong')
      title.textContent = item.title
      const text = document.createElement('p')
      text.textContent = item.summary
      const attach = button('附加到下一个任务', () => {
        previewing = { ...item, shownTo: state.destination }
        failure = ''
        render()
        $('taskMemoryConfirm').focus()
      })
      attach.disabled = busy || !state.destination
      row.append(title, text, attach,
        button('编辑', () => {
          editing = item
          previewing = null
          $('taskMemoryTitle').value = item.title
          $('taskMemorySummary').value = item.summary
          render()
          $('taskMemoryTitle').focus()
        }),
        button('删除', async () => {
          const ok = await run({ action: 'remove', id: item.id })
          // Only a successful delete of the edited item ends that edit; a late reply after the user moved on is ignored.
          if (ok && editing?.id === item.id) resetForm()
        }))
      return row
    }))
    $('taskMemoryPreview').hidden = !previewing
    if (previewing) {
      $('taskMemoryPreviewText').textContent = previewing.title + '\n' + previewing.summary
      $('taskMemoryPreviewTo').textContent = destinationText(previewing.shownTo)
    }
    const attached = state.items.find(item => item.id === state.attached?.id)
    $('taskMemoryAttached').hidden = !attached
    $('taskMemoryAttachedTitle').textContent = attached?.title ?? ''
    $('taskMemoryStatus').textContent = failure ? t(failure)
      : state.warning ? t(messages.TASK_MEMORY_UNAVAILABLE)
        : state.enabled && !state.destination ? t('当前模型模式不支持附加摘要。')
          : activeQuery && !visibleItems.length ? t('没有匹配的已保存摘要。') : ''
  }

  function update(value) {
    state = value ?? null
    // A preview is consent for exactly what is on screen.
    if (previewing) {
      const item = state?.items.find(entry => entry.id === previewing.id)
      const to = state?.destination
      if (item?.revision !== previewing.revision || item.title !== previewing.title ||
          item.summary !== previewing.summary || !to || to.slot !== previewing.shownTo.slot ||
          destinationText(to) !== destinationText(previewing.shownTo))
        previewing = null
    }
    render()
  }

  async function run(data) {
    if (busy) return false
    busy = true
    failure = ''
    confirmingClear = false
    render()
    let ok = false
    try {
      state = await call('taskMemory', data)
      ok = true
    } catch (error) {
      const code = Object.keys(messages).find(key => String(error?.message).includes(key))
      failure = messages[code] ?? messages.TASK_MEMORY_UNAVAILABLE
      state = await call('taskMemory', { action: 'status' }).catch(() => state)
    }
    busy = false
    update(state)
    return ok
  }

  function resetForm() {
    editing = null
    $('taskMemoryTitle').value = ''
    $('taskMemorySummary').value = ''
    render()
  }

  const searchInput = $('taskMemorySearch')
  if (searchInput) {
    searchInput.oninput = () => {
      searchQuery = searchInput.value
      render()
    }
  }
  $('taskMemoryEnabled').onchange = () => {
    previewing = null
    void run({ action: 'setEnabled', enabled: $('taskMemoryEnabled').checked })
  }
  $('taskMemorySave').onclick = async () => {
    const draft = { title: $('taskMemoryTitle').value.trim(), summary: $('taskMemorySummary').value.trim() }
    const data = editing
      ? { action: 'edit', draft: { id: editing.id, revision: editing.revision, ...draft } }
      : { action: 'add', draft }
    if (await run(data)) resetForm()
  }
  $('taskMemoryCancelEdit').onclick = resetForm
  $('taskMemoryClear').onclick = () => {
    if (!confirmingClear) {
      confirmingClear = true
      render()
      return
    }
    void run({ action: 'clearAll' }).then(ok => ok && resetForm())
  }
  $('taskMemoryConfirm').onclick = async () => {
    const { id, revision, title, summary, shownTo } = previewing
    previewing = null
    await run({ action: 'attach', id, revision, title, summary, shownTo })
  }
  $('taskMemoryCancel').onclick = () => { previewing = null; render() }
  $('taskMemoryDetach').onclick = () => void run({ action: 'detach' })
  $('taskMemoryManage').onclick = manage
  return { update }
}
