import { createHash } from 'node:crypto'
import { parseCorrectionWithContinue } from '../../src/follow-up.mjs'
import { expectsLabel, planLocal, shortcut } from '../../src/local.mjs'
import { changeIntent, hasQuestionEnding, questionKind, requestClauses } from '../../src/paused-questions.mjs'
import { vetoSpeech } from '../voice-flow.mjs'
import { unfinished, voiceIntent, voiceLabel, voicePreview } from '../voice-intent.mjs'

// Live also accepts goals outside the offline grammar ("Use Active instead").
// Require an operation and an object, not just a label from the old request.
const goalVerbs = new Set([
  'use', 'choose', 'select', 'pick', 'switch', 'change', 'set', 'turn', 'open', 'close',
  'drag', 'move', 'search', 'find', 'tap', 'send', 'go', 'create',
])
const goalVerbsZh = ['点击', '点一下', '单击', '双击', '选择', '选中', '选', '切换到', '打开', '关闭', '拖动', '移动', '搜索', '查找', '保存']
// "Abre" is also "it opens" and "no" is also "in the", so accept only a leading
// verb with an object, and nothing that asks, reports, adds a condition or withdraws.
const goalPtEs = new RegExp('^(?:' + [
  'abr(?:a|e|í|ir)|fech(?:a|e|ar)|cierr[ae]|cerr(?:á|ar)|us(?:a|á|e|ar)|tro(?:que|ca|car)|cambi(?:a|á|e|ar)|mud(?:a|e|ar)',
  '(?:clique|clica|clicar|toque|toca|tocá|tocar)(?: em| no| na| en)?|(?:(?:haz|hac[eé]|haga|dê|dá) )?(?:um |un )?clic en|puls(?:a|á|e|ar)',
  'selecion(?:a|e|ar)|seleccion(?:a|á|e|ar)|escolh(?:a|e|er)|elige|eleg(?:í|ir)|elija|arrast(?:a|e|ar|ra|rá|re|rar)',
  '(?:rol(?:a|e|ar)|desplaz(?:a|á|ar)|desliz(?:a|á|e|ar)|baj(?:a|á|ar)|sub(?:e|í|ir)) (?:para|a|hacia)',
  '(?:pesquis(?:a|e|ar)|procur(?:a|e|ar)|busc(?:a|á|ar)|busque)(?: por)?|digit(?:a|e|ar)|escrev(?:a|e|er)|escrib(?:e|í|a|ir)',
  'envi(?:e|a|ar|á)|envía|mand(?:a|á|e|ar)|salv(?:a|e|ar)|guard(?:a|á|e|ar)|cri(?:a|e|ar)|cre(?:a|á|e|ar)',
  '(?:v[áa]|ir) para|(?:ve|andá|ir) a',
].join('|') + ')\\s+(.+)$', 'iu')
const notRequestPtEs = new RegExp('(?<![\\p{L}])(?:' + [
  'n[ãa]o|nunca|jamás|mas|pero|ou|se|si|sem|sin|quando|cuando|antes|depois|después|até|hasta|talvez|quizás?|tal vez',
  'esper[ae]|cancel[ae]|par[ae] tudo|deix[ae]|deja|melhor|mejor|desist[oi]|esque[cç][ea]|olv[ií]d(?:a|al[oa]|ate)|sozinh[oa]|sol[oa]|foi|fue|já|ya|está|estava|estaba|deu|funcion(?:ou|ó|a)|né|verdad|certo',
  'canc[eé]l(?:a|e)(?:l[oa]s?)|mudei de (?:id[eé]ia|opini[ãa]o)|cambi[oée] de (?:idea|opini[oó]n|parecer)',
  '(?:no|o) (?:l[aoe]s?|el|no|me|te|se|era|quiero|envíes|hagas)',
].join('|') + ')(?![\\p{L}])|(?<![\\p{L}])(?:que|quê|qué|qual|quais|cuál(?:es)?|quem|quién|onde|dónde)$', 'iu')
const danglingPtEs = /^(?:o|a|os|as|el|la|los|las|um|uma|un|una|em|en|no|na|nos|nas|de|do|da|dos|das|del|para|por|e|y|com|con|sobre|ao|aos|à|às)$/iu
const ptEsValue = /^(?:pesquis(?:a|e|ar)|procur(?:a|e|ar)|busc(?:a|á|ar)|busque|digit(?:a|e|ar)|escrev(?:a|e|er)|escrib(?:e|í|a|ir)) /iu
const withdrawalTailPtEs = /(?:^| )(?:de jeito nenhum|de ninguna manera|aguard[ae]|pera ?aí|un momento)$/iu
const questionTailPtEs = / (?:o que aconteceu|qu[eé] (?:pas[óo]|hiciste|opci[oó]n elegiste)|(?<! que )voc[eê] (?:abriu|clicou|fechou|tem certeza)|qual (?:é )?a próxima etapa|quanto tempo leva|cu[aá]nto tiempo tarda|est[aá]s segur[oa])$/iu

// Recognize an operation prefix even if the recognizer stopped before a
// required preposition. The actual clause still has to supply its own target.
function startsPtEsOperation(text) {
  return [' label', ' en label', ' para label', ' a label'].some((suffix) => goalPtEs.test(text + suffix))
}

// ASR may join two operations without punctuation. Split only when the
// next words start a known operation, not when the target contains "e/y".
// Treat unquoted text/search values as literal; a complete quoted value
// ends at its quote mask, so a following operation is a separate clause.
function localizedClauses(command) {
  return command.split(', ').flatMap((part) => {
    const [first, ...rest] = part.split(/ ((?:e|y)(?: (?:então|luego))?) /iu)
    const clauses = [first]
    for (let i = 0; i < rest.length; i += 2) {
      const next = rest[i + 1]
      const previous = clauses.at(-1)
      const quotedValue = goalPtEs.exec(previous)?.[1] === '""'
      if ((!ptEsValue.test(previous) || quotedValue) && startsPtEsOperation(next)) clauses.push(next)
      else clauses[clauses.length - 1] += ' ' + rest[i] + ' ' + next
    }
    return clauses
  })
}
const auxiliaries = new Set(['was', 'were', 'is', 'has', 'had'])
const questionAuxiliaries = new Set([...auxiliaries, 'do', 'does', 'did', 'are', 'can', 'could', 'will', 'would', 'have'])
const subjects = new Set(['i', 'you', 'it', 'we', 'they', 'this', 'that'])
const questionWords = new Set(['what', 'which', 'who', 'whose', 'whether'])
const indefiniteTargets = new Set(['any', 'anything', 'anywhere', 'everything', 'nothing', 'something', 'now', 'yet', 'again'])

export function isIndefiniteTarget(label) {
  return indefiniteTargets.has(label.toLowerCase())
}

function explicitRequest(command, quoteMaskedCommand = command) {
  if (unfinished(command) || /(?<![\p{L}\d])(?:the|a|an|and|to|for|or)$|切换到$/iu.test(command)) return false
  // For a text field the value itself can be a complete sentence. In a
  // report, the aspect marker follows the verb before the value.
  const field = /^(?:在.+?框)?输入(.*)$/.exec(command)
  if (field) return Boolean(field[1].trim()) && !/^\s*[了过]/.test(field[1])
  if (command === '保存') return true
  const operation = goalVerbsZh.find((v) => command.startsWith(v))
  if (operation) {
    const target = command.slice(operation.length).trim()
    if (!target || /^(?:了|过|好了|的是)/.test(target)) return false
    // Unquoted first-person button text can itself end in 了.
    return !target.endsWith('了') || (expectsLabel(operation) && target.startsWith('我'))
  }
  if (/^(?:把|将).+(?:切换到|保存|关闭|关掉)|^用.+代替/.test(command)) return !command.endsWith('了')
  // Reports like "Save was clicked" can start with the same words as
  // instructions. Do not interpret dictated text as a report.
  const [verb, object, predicate] = command.toLowerCase().split(' ', 3)
  if (verb !== 'type' && verb !== 'search' && (auxiliaries.has(object) || auxiliaries.has(predicate))) return false
  if (verb === 'save') return true
  if (goalVerbs.has(verb)) return Boolean(object && (object !== 'on' || predicate))
  if (verb === 'look' && object === 'up') return Boolean(predicate)
  // "Take a look" and "make sure" can be requests for information.
  if (verb === 'take' || verb === 'make') {
    const target = command.toLowerCase().replace(/^\w+ (?:a |the )?(?:new )?/, '').split(' ', 1)[0]
    return verb === 'take' ? target === 'screenshot' : ['folder', 'file', 'document'].includes(target)
  }
  // Every clause must be a complete request, not just the first.
  if (goalPtEs.test(command)) return localizedClauses(quoteMaskedCommand).every((maskedClause) => {
    const clause = clickPreposition(maskedClause.replaceAll('""', 'label'))
    const target = goalPtEs.exec(clause)?.[1].trim()
    return !!target && !unfinished(clause) && !danglingPtEs.test(target.split(' ').at(-1)) && !notRequestPtEs.test(clause) &&
      !spokenQuestion(clause, 0) &&
      (ptEsValue.test(clause) || !withdrawalTailPtEs.test(target))
  })
  if (voicePreview(command)) return true
  // Reuse the offline grammar for gestures, coordinates and key sequences.
  // Live never dispatches the resulting plan.
  try {
    return planLocal(command, null, { voice: true })[0].name !== 'wait'
  } catch {
    return false
  }
}

function spokenQuestion(part, index) {
  if (hasQuestionEnding(part) || (index > 0 && part.toLowerCase() === 'right')) return true
  // Keep the shared parser's distinction between a question about a search
  // and the search term itself. Only mask a leading interrogative in a value.
  const subject = part.replace(/^(?:tell me |告诉我|(?:please )?do not )/i, '')
    .replace(/^((?:search(?: for)? |look up |type |(?:在\S+框)?(?:输入|搜索|查找)\s*))(?:what|which|where|who|how)(?= \S)/i, '$1""')
    .replace(/^((?:在\S+框)?(?:输入|搜索|查找)\s*)什么是(?=\s*\S)|^(输入\s*)(?:为什么|怎么)(?=\S)/, '$1$2""')
  // Bare question tails after an action can lose their punctuation. Do not
  // mistake a search term, dictated value or relative target for a question.
  const ptEsTarget = goalPtEs.exec(subject)?.[1].trim()
  if (ptEsTarget && !ptEsValue.test(subject)) {
    if (questionTailPtEs.test(ptEsTarget)) return true
    // A spoken question can start with an infinitive and end with a report
    // about its effect ("Clicar em Salvar abre o menu").
    if (/^(?:clicar|abrir|fechar|tocar|selecionar|pulsar|cerrar|seleccionar) /iu.test(subject) &&
        / (?:abre|fecha|cierra) (?:o|a|os|as|el|la|los|las) .+$/iu.test(ptEsTarget)) return true
  }
  if (questionKind(subject) || /啥|哪[里儿项]|第几|还是|对吧|(?:对不对|了吧|[哪谁][啊呀]?)$/.test(subject)) return true
  // ASR often drops the break before a follow-up ("Click Save did it work").
  const words = subject.toLowerCase().match(/[a-z]+/g) ?? []
  return ['was', 'were', 'if'].includes(words[0]) || words.some((word, i) =>
    questionWords.has(word) || (questionAuxiliaries.has(word) && subjects.has(words[i + 1])))
}

// A negative clause may constrain a selection, but only when it names a
// second, distinct control. A pronoun or an unfinished veto is not a label.
function selectionLabel(value) {
  if (!value) return
  const target = value.trim().normalize('NFKC')
  if (isIndefiniteTarget(target)) return
  const label = /^[a-z]+$/i.test(target) ? voiceLabel('click ' + target) : voiceIntent('点击' + target)
  return label?.label.toLowerCase()
}

function selectionRequest(text) {
  // Re-read only the two candidate labels. Two identical quote masks cannot
  // establish that a positive and a negative refer to different controls.
  const parts = requestClauses(text, (label) => label.slice(1, -1))
  if (parts.length !== 2) return
  const selected = selectionLabel(/^(?:选择|选中|choose |select )(.+)$/i.exec(parts[0])?.[1])
  const excluded = selectionLabel(/^(?:不要点击?|别点击?|do not click |don['’]t click )(.+)$/i.exec(parts[1])?.[1])
  if (selected && excluded && selected !== excluded) return parts[0]
}

function maskControlLabel(clause) {
  // "Click Cancel" names a control. "Click Save, cancel" withdraws it.
  const part = clause.replace(/^点(?:击)?(?:一下)?/, '点击').replace(/\bbutton that (says|reads)\b/i, 'button $1')
  const masked = part.replace(/(?:\b(?:no|cancel|pause|stop|resume|undo)(?: button)?|(?:取消|暂停|停止|继续|撤销)(?:按钮)?吧?)$/i,
    (word, offset) => expectsLabel(part.slice(0, offset)) ? '""' : word)
  return expectsLabel(masked.split(' ', 1)[0]) ? masked.replaceAll('""', 'label') : masked
}

function clickPreposition(command) {
  return command.replace(/(^|, )((?:cli(?:que|ca|car)|to(?:que|ca|car)) )no (?=\S)/gi, '$1$2em ')
}

function classifySpeech(text, paused, { final = false } = {}) {
  // Canonically equivalent speech must have the same authorization result.
  text = text.normalize('NFC')
  // Only a completed final utterance may release a paused Live turn via one-breath
  // correction + continue; unmarked fragments can still end in a question.
  if (paused && final) {
    const combined = parseCorrectionWithContinue(text)
    if (combined) {
      const inner = classifySpeech(combined.rawCorrection, true)
      if (inner === 'correction' || inner === 'request') return 'correction'
    }
  }
  // A polite wrapper can be a question even when the request inside it
  // is an imperative. Only strip its ending when there is such a wrapper.
  const phrase = text.trim().replace(/\s+/g, ' ')
    .replace(/^(?:wait\b|hold on\b|actually\b|等等|等一下|不对)[\s,，.。!！…]*/i, '')
  const withoutCourtesy = phrase.replace(/^por favor[ ,]+/i, '')
  const withoutModal = withoutCourtesy.replace(/^(?:(?:can|could|would|will) you |¿?(?:puedes|pod[eé]s|podrías) (?:hacer )?|(?:voc[eê] )?(?:pode|poderia) |你?(?:可不可以|能不能|能否|可以|能))/i, '')
  // Courtesy alone is not a modal request: "por favor, clicar abre o menu?"
  // is still an information question, not authorization to click.
  if (withoutModal === withoutCourtesy && /[?？]$/.test(phrase) &&
      (/^por favor[ ,]+/i.test(phrase) || / por favor[?？]$/i.test(phrase))) return 'question'
  const body = withoutModal
    .replace(/^(?:please[ ,]+|por favor[ ,]+|help me |请你?|麻烦你?)?(?:帮我)?\s*/i, '')
    .replace(/(?:,? please|,? por favor|好吗|可以吗)[?？.!。！]?$/i, '')
  // Preserve a spoken key for validation by planLocal before masking
  // arbitrary quoted labels and dictation.
  const normalized = body.replace(/^(?:now|agora|ahora) /i, '').replace(/^(在.+?框)[里中](?=输入)/, '$1')
    .replace(/^按(?:一下|下)?(.+?)键?([。.!！?？]?)$/, '按下$1$2')
    .replace(/^(press |key |按下)["“「]([\p{L}\d+ ]+)["”」](?=[。.!！?？]?$)/iu, '$1$2')
  const parts = requestClauses(normalized)
  if (body !== phrase && parts.length === 1) parts[0] = parts[0].replace(/吗?[?？]?$/, '')
  // A restriction can itself contain a question. Check every clause
  // before changeIntent removes restrictions such as "do not send".
  const clauses = parts.map(maskControlLabel)
  if (clauses.some(spokenQuestion)) return 'question'
  const intent = changeIntent(clauses.join(', '))
  if (!intent) return
  // Keep ordinary, free-form voice goals on their existing review path.
  if (!paused && !questionKind(text)) return 'request'
  const selection = clauses.length === 2 ? selectionRequest(normalized) : null
  const quoteMaskedGoal = selection ?? intent
  const goal = quoteMaskedGoal.replaceAll('""', 'label')
  // Parse both sides of "instead of" before considering the replacement.
  // The provider still receives the entire request including constraints.
  const [maskedRequestPart, maskedRestriction, ...extra] = quoteMaskedGoal.split(/ instead\b/i)
  const requestPart = maskedRequestPart.replaceAll('""', 'label')
  const restriction = maskedRestriction?.replaceAll('""', 'label')
  if (extra.length || (restriction && (!/^ of \S/i.test(restriction) || vetoSpeech(restriction)))) return
  // Keep 换用 inside labels like 点击切换用户 and dictated text literal.
  const command = requestPart.replace(/^(?:换为|改用|换用)|换成|改成|改为/, '切换到')
  try {
    if (shortcut(command)) return 'request'
  } catch {
    return
  }
  // "Clique no botão" is "click on the button", not a refusal.
  const spoken = clickPreposition(command)
  if (vetoSpeech(spoken) || !explicitRequest(spoken, maskedRequestPart)) return
  return selection || goal !== command ? 'correction' : 'request'
}

// Gemini can repeat an input without its punctuation or capitalization. Keep
// only a short-lived comparison key, never the transcript or proposed goal.
function inputKey(text) {
  const normalized = text.normalize('NFKC').toLowerCase().replace(/[\p{P}\s]/gu, '')
  return createHash('sha256').update(normalized).digest('hex')
}

// A fresh frame or tool ID says nothing about the user's intent. After an
// interruption, fail closed while transcription is pending. Once a question
// is heard, later fragments of the same turn cannot turn it into a command.
export class LiveFollowUpGuard {
  #state = 'idle'
  #interruption = null
  #interruptedInput = null

  interrupt(source = 'local') {
    // Neither an acknowledgement of local barge-in nor a repeated server
    // interruption can clear a question by itself.
    if (source === 'local' || !this.interrupted) this.#interruption = source
    else if (this.#interruption === 'server' && this.#state === 'question') this.#interruption = 'repeated'
    this.waitForInput()
  }

  // Gemini can finish the interrupted model turn after the next question
  // was transcribed. That boundary belongs to the old response.
  finishModelTurn() {
    const question = this.#state === 'question'
    if (!this.interrupted || !question) this.#interruptedInput = null
    if (question && (!this.interrupted || this.#interruptedInput)) this.#state = 'waiting'
    this.#interruption = null
  }

  // A committed OpenAI item or a time-bound Gemini utterance identifies
  // new input independently of the model's response.
  beginInput() {
    this.#interruption = null
    this.#interruptedInput = null
    this.#state = this.#state === 'idle' || this.#state === 'pending' ? 'pending' : 'waiting'
  }

  waitForInput() {
    if (this.#state === 'idle' || this.#state === 'pending') this.#state = 'waiting'
  }

  waitForTranscript() {
    if (this.#state === 'idle') this.#state = 'pending'
  }

  transcript(text, { final = false } = {}) {
    const intent = classifySpeech(text, this.#state === 'waiting' || this.#state === 'question', { final })
    this.#observeIntent(intent, text)
    return intent
  }

  #observeIntent(intent, text) {
    if (this.#state === 'question' && !this.interrupted) return
    if (!intent || intent === 'question') {
      this.#state = 'question'
      if (this.#interruption === 'repeated') this.#interruption = 'server'
      return
    }
    if (this.interrupted) {
      // Only a correction after a second server barge-in can be repeated
      // after turnComplete. An ordinary command may be an old transcript.
      if (this.#interruption === 'repeated' && intent === 'correction') this.#state = 'waiting'
      // Remember at most one candidate for a replay across turnComplete.
      // Multiple different candidates have no unambiguous attribution.
      const key = inputKey(text)
      this.#interruptedInput = this.#interruptedInput && this.#interruptedInput !== key ? 'ambiguous' : key
      return
    }
    if (this.#interruptedInput && (this.#interruptedInput === 'ambiguous' || this.#interruptedInput === inputKey(text))) return
    this.#interruptedInput = null
    this.#state = 'idle'
  }

  get readOnly() {
    return this.#state !== 'idle'
  }

  get interrupted() {
    return this.#interruption !== null
  }
}
