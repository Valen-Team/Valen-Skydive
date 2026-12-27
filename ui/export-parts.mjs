import { exportParts } from '../src/workflow-export.mjs'
import { lang } from './language.mjs'

const copy = {
  en: {
    previous: 'Previous', next: 'Next', part: 'Part', saved: 'Copied',
    hint: 'Copy and import each part separately. Each workflow appears once.',
    manual: 'JSON selected. Copy it manually.',
    tooLarge: 'This export cannot be imported in full. Export smaller workflows.',
    copied: 'JSON copied',
  },
  pt: {
    previous: 'Anterior', next: 'Próxima', part: 'Parte', saved: 'Copiadas',
    hint: 'Copie e importe cada parte separadamente. Cada fluxo aparece uma vez.',
    manual: 'JSON selecionado. Copie manualmente.',
    tooLarge: 'Não foi possível dividir a exportação. Exporte fluxos menores.',
    copied: 'JSON copiado',
  },
  es: {
    previous: 'Anterior', next: 'Siguiente', part: 'Parte', saved: 'Copiadas',
    hint: 'Copia e importa cada parte por separado. Cada flujo aparece una vez.',
    manual: 'JSON seleccionado. Cópialo manualmente.',
    tooLarge: 'No se pudo dividir la exportación. Exporta flujos más pequeños.',
    copied: 'JSON copiado',
  },
  zh: {
    previous: '上一部分', next: '下一部分', part: '部分', saved: '已复制',
    hint: '请分别复制并导入每个部分。每个工作流只出现一次。',
    manual: '已选中 JSON，请手动复制。',
    tooLarge: '无法拆分导出，请导出较小的工作流。',
    copied: '已复制无敏工作流 JSON',
  },
}[lang]

export function installExportParts({ area, button, controls, notice, clear }) {
  let parts = []
  let index = 0
  let revision = 0
  const copied = new Set()
  const hint = document.createElement('p')
  hint.className = 'wfMuted'
  hint.textContent = copy.hint
  const nav = document.createElement('div')
  nav.className = 'between'
  const previous = document.createElement('button')
  const next = document.createElement('button')
  const position = document.createElement('span')
  position.setAttribute('role', 'status')
  previous.type = next.type = 'button'
  previous.textContent = copy.previous
  next.textContent = copy.next
  nav.append(previous, position, next)
  controls.append(hint, nav)

  function reset() {
    revision++
    parts = []
    index = 0
    copied.clear()
    controls.hidden = true
    button.disabled = false
    position.textContent = ''
    if (area.readOnly) area.value = ''
  }

  function update() {
    position.textContent = copy.part + ' ' + (index + 1) + '/' + parts.length +
      ' · ' + copy.saved + ' ' + copied.size + '/' + parts.length
    previous.disabled = index === 0
    next.disabled = index + 1 === parts.length
  }

  function show(n) {
    if (n < 0 || n >= parts.length) return
    revision++
    index = n
    button.disabled = false
    clear()
    area.value = parts[n]
    area.scrollTop = 0
    area.setSelectionRange(0, 0)
    update()
  }

  function open(json) {
    reset()
    try {
      parts = exportParts(json)
    } catch {
      throw Error(copy.tooLarge)
    }
    controls.hidden = parts.length < 2
    show(0)
  }

  previous.onclick = () => {
    show(index - 1)
    if (previous.disabled) next.focus()
  }
  next.onclick = () => {
    show(index + 1)
    if (next.disabled) previous.focus()
  }

  button.onclick = async () => {
    if (!parts.length || button.disabled) return
    const token = revision
    button.disabled = true
    try {
      await navigator.clipboard.writeText(parts[index])
      if (token !== revision) return
      copied.add(index)
      update()
      notice(copy.copied)
    } catch {
      if (token !== revision) return
      area.focus()
      area.select()
      notice(copy.manual)
    } finally {
      if (token === revision) button.disabled = false
    }
  }

  return { open, reset }
}
