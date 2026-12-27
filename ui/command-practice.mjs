import { comparePhrases, practiceLimit } from '../src/command-practice.mjs'
import { examples } from './command-examples.mjs'
import { practiceCopy } from './command-copy.mjs'

const languages = { pt: 'Português', en: 'English', es: 'Español', zh: '中文' }

function element(tag, text, className) {
  const node = document.createElement(tag)
  if (text) node.textContent = text
  if (className) node.className = className
  return node
}

function button(text, onClick) {
  const control = element('button', text)
  control.type = 'button'
  control.addEventListener('click', onClick)
  return control
}

function actionText(action, copy) {
  switch (action.name) {
    case 'scroll':
      return copy.axes + ' · ' + (action.dx !== undefined ? 'X ' + action.dx : 'Y ' + action.dy)
    case 'key':
      return copy.key + ' · ' + action.key
    case 'done':
    case 'type':
      return copy[action.name] + ' · ' + action.text
    case 'clear':
      return copy.clear
    case 'controlNumbers':
      return action.name + ' · ' + action.action
    case 'controlNumber':
      return action.gesture + ' · #' + action.number
    default:
      return action.name + ' · ' + action.x + ', ' + action.y
  }
}

function resultView(result, copy) {
  const block = element('div', '', 'cp-result')
  block.dataset.route = result.route
  block.append(element('strong', copy[result.route]))
  if (result.actions) {
    const steps = element('ol')
    steps.setAttribute('aria-label', copy.steps)
    for (const action of result.actions) steps.append(element('li', actionText(action, copy)))
    block.append(steps)
  } else if (result.route !== 'empty') {
    block.append(element('p', copy[result.route + 'Detail']))
  }
  return block
}

export function installCommandPractice(trigger, locale) {
  const copy = practiceCopy[locale] ?? practiceCopy.en
  trigger.textContent = copy.title
  trigger.hidden = false
  trigger.setAttribute('aria-haspopup', 'dialog')
  trigger.addEventListener('click', () => {
    const dialog = element('dialog')
    dialog.id = 'commandPractice'
    dialog.setAttribute('aria-labelledby', 'cp-title')
    dialog.setAttribute('aria-describedby', 'cp-intro')
    const heading = element('div', '', 'cp-row')
    const title = element('h2', copy.title)
    title.id = 'cp-title'
    const close = button(copy.close, () => dialog.close())
    heading.append(title, close)
    const intro = element('p', copy.intro)
    intro.id = 'cp-intro'

    const filters = element('div', '', 'cp-pair')
    const language = element('select')
    const lesson = element('select')
    for (const [code, label] of Object.entries(languages)) language.add(new Option(label, code))
    language.value = Object.hasOwn(languages, locale) ? locale : 'en'
    for (const [control, label] of [[language, copy.language], [lesson, copy.lesson]]) {
      const group = element('label', label)
      group.append(control)
      filters.append(group)
    }

    const pair = element('div', '', 'cp-pair')
    const fields = [copy.first, copy.second].map((label, index) => {
      const column = element('div')
      const group = element('label', label)
      const field = element('textarea')
      field.id = 'cp-phrase-' + index
      field.maxLength = practiceLimit
      field.rows = 2
      field.spellcheck = false
      field.autocomplete = 'off'
      field.setAttribute('autocorrect', 'off')
      field.addEventListener('input', clearResult)
      const output = element('div')
      group.append(field)
      column.append(group, output)
      pair.append(column)
      return { field, output }
    })
    const question = element('fieldset')
    question.append(element('legend', copy.guess))
    const choices = ['shortcut', 'planner', 'address', 'withdrawn', 'invalid'].map(route => {
      const group = element('label')
      const input = element('input')
      input.type = 'radio'
      input.name = 'cp-guess'
      input.value = route
      input.addEventListener('change', () => {
        clearResult()
        input.checked = true
      })
      group.append(input, copy[route])
      question.append(group)
      return input
    })
    const summary = element('div', '', 'cp-summary')
    summary.setAttribute('role', 'status')
    summary.setAttribute('aria-atomic', 'true')
    const toolbar = element('div', '', 'cp-row')
    const reset = button(copy.reset, loadLesson)
    const compare = button(copy.compare, showResult)
    compare.className = 'cp-primary'
    const next = button(copy.next, () => {
      lesson.selectedIndex = (lesson.selectedIndex + 1) % lesson.length
      loadLesson()
      lesson.focus()
    })
    toolbar.append(reset, compare, next)

    function current() {
      return examples[language.value][lesson.selectedIndex]
    }

    function clearResult() {
      for (const { output } of fields) output.replaceChildren()
      for (const input of choices) input.checked = false
      summary.replaceChildren()
    }

    function loadLesson() {
      clearResult()
      const { first, second } = current()
      fields[0].field.value = first
      fields[1].field.value = second
      for (const { field } of fields) field.lang = language.value
      next.textContent = lesson.selectedIndex === lesson.length - 1 ? copy.start : copy.next
      dialog.scrollTop = 0
    }

    function switchLanguage() {
      const list = examples[language.value]
      lesson.replaceChildren()
      lesson.lang = language.value
      for (const [index, exercise] of list.entries()) {
        lesson.add(new Option((index + 1) + '/' + list.length + ' · ' + exercise.name, String(index)))
      }
      loadLesson()
    }

    function showResult() {
      const [a, b] = fields.map(({ field }) => field.value)
      const { left, right, comparison } = comparePhrases(a, b)
      fields[0].output.replaceChildren(resultView(left, copy))
      fields[1].output.replaceChildren(resultView(right, copy))
      const guess = choices.find(input => input.checked)?.value
      const feedback = guess && right.route !== 'empty' ? (guess === right.route ? copy.correct : copy.retry) + ' ' : ''
      const headline = element('strong', feedback + copy[comparison])
      const exercise = current()
      const edited = a !== exercise.first || b !== exercise.second
      const detail = element('p', edited ? copy.custom : exercise.note)
      if (!edited) detail.lang = language.value
      summary.replaceChildren(headline, detail)
      if (comparison === 'incomplete') fields[left.route === 'empty' ? 0 : 1].field.focus()
      else summary.scrollIntoView({ block: 'nearest' })
    }

    language.onchange = switchLanguage
    lesson.onchange = loadLesson
    dialog.addEventListener('keydown', event => {
      event.stopPropagation()
      if (event.key === 'Enter' && !event.isComposing && event.target.tagName === 'TEXTAREA' && !event.shiftKey) {
        event.preventDefault()
        showResult()
      }
    })
    dialog.addEventListener('close', () => {
      dialog.remove()
      trigger.focus({ preventScroll: true })
    }, { once: true })
    dialog.append(heading, intro, filters, pair, question, toolbar, summary, element('p', copy.scope, 'cp-scope'))
    document.body.append(dialog)
    switchLanguage()
    dialog.showModal()
    language.focus()
  })
}
