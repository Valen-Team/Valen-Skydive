import { ink } from './ink.mjs'
import { lang, pick, t } from './language.mjs'

let captionTimer = null
const captionVerbs = {
  click: () => pick('Clicking', '正在点击', 'Haciendo clic'),
  doubleClick: () => pick('Double-clicking', '正在双击', 'Haciendo doble clic'),
  rightClick: () => pick('Right-clicking', '正在右击', 'Haciendo clic derecho'),
  move: () => pick('Moving the pointer', '正在移动指针', 'Moviendo el puntero'),
  drag: () => pick('Dragging', '正在拖动', 'Arrastrando'),
  scroll: () => pick('Scrolling', '正在滚动', 'Desplazando'),
  type: () => pick('Typing', '正在输入', 'Escribiendo'),
  key: () => pick('Pressing a key', '正在按键', 'Pulsando una tecla'),
}

// Control characters and direction overrides go; the joiners inside emoji stay.
const oneLine = (text) => String(text ?? '').replace(/[\p{Cc}\s\u202a-\u202e\u2066-\u2069]+/gu, ' ').trim()

// Cuts between whole characters, so an emoji is never left in half.
function clip(text, max, fromEnd = false) {
  if (text.length <= max) return text
  const parts = [...new Intl.Segmenter().segment(text)].map((part) => part.segment)
  if (fromEnd) parts.reverse()
  let kept = '', size = 1
  for (const part of parts) {
    if ((size += part.length) > max) break
    kept = fromEnd ? part + kept : kept + part
  }
  return fromEnd ? '…' + kept : kept + '…'
}

// Never includes typed text or key names, only the verb and the control's name.
export function captionText(action) {
  if (action?.action === 'reply') {
    // The app writes its own results in Chinese. What a model said stays as it was said.
    const own = !action.streaming && !action.literal && /\p{Script=Han}/u.test(action.text)
    // A reply still being spoken shows its newest words; a finished one is read from the start.
    return clip(oneLine(own ? t(action.text) : action.text), 90, action.streaming)
  }
  const verb = captionVerbs[action?.action]?.()
  if (!verb) return ''
  // Text recognition reads the border of a button as a bar.
  const target = oneLine(action.target).replace(/^[|\s]+|[|\s]+$/g, '')
  if (!target || action.action === 'type' || action.action === 'key') return verb
  return verb + ' · ' + clip(target, 40)
}

// Above the point it talks about, or below when there is no room. Without a point, at the top.
function placeCaption(captionEl, { x, y } = {}) {
  const { style } = captionEl
  style.left = style.top = style.transform = ''
  if (x == null || y == null) return
  style.left = '0'
  style.transform = 'none'
  const { clientWidth, clientHeight } = document.documentElement
  const { offsetWidth: width, offsetHeight: height } = captionEl
  // The gap leaves the control visible, and the parachute needs 28px over the caption.
  const px = (x / 1000) * clientWidth, py = (y / 1000) * clientHeight, gap = 30
  const above = py - height - gap
  style.left = Math.max(4, Math.min(px - width / 2, clientWidth - width - 4)) + 'px'
  style.top = (above >= 28 ? above : Math.min(py + gap + 28, clientHeight - height - 4)) + 'px'
}

function clearCaption(captionEl) {
  if (captionTimer) {
    clearTimeout(captionTimer)
    captionTimer = null
  }
  showStanding(captionEl)
}

// What stays up when there is nothing momentary to say.
function showStanding(captionEl) {
  if (!captionEl) return
  placeCaption(captionEl)
  captionEl.hidden = !captionEl.standing
  if (captionEl.dataset) delete captionEl.dataset.kind
  if (captionEl.standing) captionEl.textContent = captionEl.standing
}

const standingText = {
  listening: () => pick('Listening', '正在聆听', 'Escuchando'),
}

let clickTimer = null

export function clearVirtualPointer(pointerEl) {
  if (clickTimer) {
    clearTimeout(clickTimer)
    clickTimer = null
  }
  if (!pointerEl) return
  pointerEl.hidden = true
  delete pointerEl.dataset.state
  delete pointerEl.dataset.button
  delete pointerEl.dataset.count
}

function positionPointer(pointerEl, x, y) {
  const clampedX = Math.max(0, Math.min(1000, Number(x) || 0))
  const clampedY = Math.max(0, Math.min(1000, Number(y) || 0))
  pointerEl.style.left = clampedX / 10 + '%'
  pointerEl.style.top = clampedY / 10 + '%'
}

function clampNorm(value) {
  return Math.max(0, Math.min(1000, Number(value) || 0))
}

function ensureNumbersLayer(layer, explicitLayer) {
  if (explicitLayer) return explicitLayer
  const doc = layer?.ownerDocument ?? globalThis.document
  if (!doc) return null
  const existing = doc.getElementById?.('control-numbers')
  if (existing) return existing
  if (!doc.body) return null
  const created = doc.createElement('div')
  created.id = 'control-numbers'
  created.setAttribute('aria-hidden', 'true')
  doc.body.append(created)
  return created
}

export function clearControlNumbers(numbersLayer) {
  if (!numbersLayer) return
  numbersLayer.replaceChildren()
  delete numbersLayer.dataset.mode
}

export function renderControlNumbers(numbersLayer, action) {
  if (!numbersLayer) return
  const items = Array.isArray(action?.items) ? action.items.slice(0, 48) : []
  if (!items.length) {
    clearControlNumbers(numbersLayer)
    return
  }
  const doc = numbersLayer.ownerDocument ?? globalThis.document
  if (action.mode === 'grid') {
    clearControlNumbers(numbersLayer)
    numbersLayer.dataset.mode = 'grid'
    for (const { number, left, top, size } of items) {
      const cell = doc.createElement('div')
      cell.style.cssText = 'position:absolute;box-sizing:border-box;border:1px solid #2774ed;box-shadow:inset 0 0 0 1px #fffd;display:grid;place-items:center;color:white;font:bold 15px system-ui;text-shadow:0 1px 3px #102a51,0 0 4px #102a51'
      cell.style.left = left / 10 + '%'
      cell.style.top = top / 10 + '%'
      cell.style.width = cell.style.height = size / 10 + '%'
      cell.textContent = number
      numbersLayer.append(cell)
    }
    return
  }
  const mode = action.mode === 'disambiguate' ? 'disambiguate' : 'all'
  numbersLayer.replaceChildren()
  numbersLayer.dataset.mode = mode
  const frag = doc.createDocumentFragment ? doc.createDocumentFragment() : null
  for (const item of items) {
    const num = Number(item?.number)
    if (!Number.isInteger(num) || num < 1 || num > 48) continue
    if (mode === 'disambiguate' && item.x != null && item.y != null) {
      const ring = doc.createElement('div')
      ring.className = 'control-number-ring'
      ring.dataset.number = String(num)
      const w = Math.max(12, Math.min(1000, Number(item.width) || 40))
      const h = Math.max(12, Math.min(1000, Number(item.height) || 24))
      const left = clampNorm(item.x - w / 2)
      const top = clampNorm(item.y - h / 2)
      ring.style.left = left / 10 + '%'
      ring.style.top = top / 10 + '%'
      ring.style.width = w / 10 + '%'
      ring.style.height = h / 10 + '%'
      if (frag) frag.append(ring)
      else numbersLayer.append(ring)
    }
    const badge = doc.createElement('div')
    const bx = clampNorm(item.badgeX ?? (item.x != null ? item.x - (item.width || 0) / 2 : 0))
    const by = clampNorm(item.badgeY ?? (item.y != null ? item.y - (item.height || 0) / 2 : 0))
    const classes = ['control-number-badge']
    if (mode === 'disambiguate') classes.push('disambiguate')
    if (by < 26) classes.push('edge-top')
    if (bx < 18) classes.push('edge-left')
    if (bx > 965) classes.push('edge-right')
    badge.className = classes.join(' ')
    badge.dataset.number = String(num)
    if (item.id) badge.dataset.controlId = String(item.id)
    badge.dataset.mode = mode
    badge.textContent = String(num)
    badge.style.left = bx / 10 + '%'
    badge.style.top = by / 10 + '%'
    if (frag) frag.append(badge)
    else numbersLayer.append(badge)
  }
  if (frag) numbersLayer.append(frag)
}

export function applyOverlayAction(
  layer,
  pointerEl,
  action,
  { draw = ink, body = globalThis.document?.body, numbersLayer = null, clickFadeMs = 480, caption = null, captionMs = 2500 } = {},
) {
  if (!action || typeof action !== 'object') return
  if (action.name === 'overlayVisibility') {
    if (body) body.style.visibility = action.hidden ? 'hidden' : ''
    return
  }
  if (action.name === 'controlNumbers') {
    const target = ensureNumbersLayer(layer, numbersLayer)
    renderControlNumbers(target, action)
    return
  }
  if (action.name === 'clearControlNumbers') {
    const target = ensureNumbersLayer(layer, numbersLayer)
    clearControlNumbers(target)
    return
  }
  if (action.name === 'pointer') {
    if (!pointerEl) return
    if (action.state === 'clear') {
      clearVirtualPointer(pointerEl)
      return
    }
    if (clickTimer) {
      clearTimeout(clickTimer)
      clickTimer = null
    }
    if (action.x != null && action.y != null) positionPointer(pointerEl, action.x, action.y)
    pointerEl.hidden = false
    if (action.state === 'click') {
      // Restart click pulse animation cleanly on consecutive clicks.
      pointerEl.dataset.state = ''
      void pointerEl.offsetWidth
      pointerEl.dataset.state = 'click'
      pointerEl.dataset.button = action.button || 'left'
      pointerEl.dataset.count = String(action.count || 1)
      if (clickFadeMs > 0) {
        clickTimer = setTimeout(() => clearVirtualPointer(pointerEl), clickFadeMs)
        clickTimer.unref?.()
      }
    } else {
      pointerEl.dataset.state = 'aim'
      delete pointerEl.dataset.button
      delete pointerEl.dataset.count
    }
    return
  }
  if (action.name === 'caption' && action.action === 'state') {
    if (!caption) return
    caption.standing = standingText[action.state]?.() ?? ''
    if (!captionTimer) showStanding(caption)
    return
  }
  if (action.name === 'caption') {
    const text = captionText(action)
    clearCaption(caption)
    if (!caption || !text) return
    caption.textContent = text
    if (caption.dataset) {
      if (action.action === 'reply') caption.dataset.kind = 'reply'
      else delete caption.dataset.kind
    }
    caption.hidden = false
    placeCaption(caption, action)
    captionTimer = setTimeout(() => clearCaption(caption), action.ms ?? captionMs)
    captionTimer.unref?.()
    return
  }
  if (action.name === 'clear' || action.name === 'clearPreview') {
    clearVirtualPointer(pointerEl)
    clearCaption(caption)
  }
  if (action.name === 'clear') {
    const target = ensureNumbersLayer(layer, numbersLayer)
    clearControlNumbers(target)
  }
  if (layer) draw(layer, action)
}

if (typeof window !== 'undefined' && window.overlay?.listen) {
  // The caption is announced as a status, so a screen reader needs its language.
  document.documentElement.lang = { zh: 'zh-CN', es: 'es-419', pt: 'pt-BR' }[lang] ?? 'en'
  window.overlay.listen((a) =>
    applyOverlayAction(document.getElementById('ink'), document.getElementById('vpointer'), a, {
      numbersLayer: document.getElementById('control-numbers'),
      caption: document.getElementById('caption'),
    }),
  )
}
