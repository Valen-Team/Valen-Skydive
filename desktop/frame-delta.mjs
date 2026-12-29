import { randomUUID } from 'node:crypto'
import { crc32 } from 'node:zlib'

// Exact comparison deliberately favors a larger payload over overlooking
// changed text or controls. Comparison is not evidence for approving actions.
const MAX_PIXELS = 16 * 1024 * 1024
function validate(frame) {
  const { width, height, pixels } = frame ?? {}
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      width * height > MAX_PIXELS || !Buffer.isBuffer(pixels) || pixels.length !== width * height * 4) {
    throw Error('Invalid RGBA frame')
  }
}
const full = (reason) => ({ kind: 'full', reason, rects: [] })

export function diffFrame(previous, frame, { tileSize = 64, maxAreaRatio = 0.4, maxRects = 24 } = {}) {
  validate(frame)
  if (!Number.isInteger(tileSize) || tileSize < 1 || !Number.isFinite(maxAreaRatio) ||
      maxAreaRatio <= 0 || maxAreaRatio > 1 || !Number.isInteger(maxRects) || maxRects < 1) {
    throw Error('Invalid delta limits')
  }
  if (!previous) return full('no-base')
  validate(previous)
  const { width, height, pixels } = frame
  if (width !== previous.width || height !== previous.height) return full('geometry-changed')
  if (pixels.equals(previous.pixels)) return { kind: 'unchanged', rects: [] }
  const rects = []
  let area = 0
  let active = new Map()
  for (let y = 0; y < height; y += tileSize) {
    const h = Math.min(tileSize, height - y)
    const next = new Map()
    let start = -1
    const flush = (end) => {
      if (start < 0) return
      const w = end - start
      const key = start + ':' + w
      const old = active.get(key)
      if (old) {
        old.height += h
        next.set(key, old)
      } else {
        const rect = { x: start, y, width: w, height: h }
        rects.push(rect)
        next.set(key, rect)
      }
      area += w * h
      start = -1
    }
    for (let x = 0; x < width; x += tileSize) {
      const w = Math.min(tileSize, width - x)
      let changed = false
      for (let dy = 0; dy < h; dy++) {
        const offset = ((y + dy) * width + x) * 4
        if (!pixels.subarray(offset, offset + w * 4).equals(previous.pixels.subarray(offset, offset + w * 4))) {
          changed = true
          break
        }
      }
      if (changed && start < 0) start = x
      if (!changed) flush(x)
    }
    flush(width)
    if (area > width * height * maxAreaRatio || rects.length > maxRects) return full('large-change')
    active = next
  }
  return { kind: 'delta', rects }
}

// Pixel coordinates on the decoded full frame, not normalized OCR coordinates.
export function validateScrollRegion(region, frame) {
  const r = region ?? { x: 0, y: 0, width: frame.width, height: frame.height }
  if (!r || !['x','y','width','height'].every(key => Number.isSafeInteger(r[key])) ||
      r.x < 0 || r.y < 0 || r.width < 1 || r.height < 1 ||
      r.width > frame.width - r.x || r.height > frame.height - r.y) {
    throw Error('Invalid scroll region')
  }
  return { x: r.x, y: r.y, width: r.width, height: r.height }
}

// Fingerprints nominate a possible integer vertical displacement, never prove
// equality. Ignore repeated rows to avoid ambiguous terminal blank/repeated lines.
export function diffScrollFrame(previous, frame, { region, ...limits } = {}) {
  validate(frame)
  const r = validateScrollRegion(region, frame)
  if (!previous) return null
  validate(previous)
  if (previous.width !== frame.width || previous.height !== frame.height ||
      r.width < 32 || r.height < 32 || r.height > 4096) return null
  const stride = frame.width * 4, rowBytes = r.width * 4
  const row = (f, y) => {
    const at = y * stride + r.x * 4
    return f.pixels.subarray(at, at + rowBytes)
  }
  const uniqueRows = f => {
    const map = new Map()
    for (let y = r.y; y < r.y + r.height; y++) {
      const hash = crc32(row(f, y))
      map.set(hash, map.has(hash) ? null : y)
    }
    return map
  }
  const before = uniqueRows(previous), after = uniqueRows(frame)
  const shifts = new Map()
  const maxShift = Math.min(256, Math.floor(r.height * 0.4))
  for (const [hash, y] of before) {
    const next = after.get(hash)
    if (y === null || next == null) continue
    const dy = next - y
    if (!dy || Math.abs(dy) > maxShift || !row(previous, y).equals(row(frame, next))) continue
    let score = shifts.get(dy)
    if (!score) {
      score = { dy, count: 0, min: next, max: next }
      shifts.set(dy, score)
    }
    score.count++
    score.min = Math.min(score.min, next)
    score.max = Math.max(score.max, next)
  }
  const ranked = [...shifts.values()].sort((a,b) => b.count - a.count)
  const best = ranked[0]
  if (!best) return null
  const { dy, count, min, max } = best
  const overlap = r.height - Math.abs(dy)
  if (count < Math.max(8, Math.ceil(overlap * 0.08)) ||
      max - min < overlap * 0.35 || (ranked[1] && ranked[1].count >= count * 0.75)) return null
  const srcY = r.y + Math.max(0, -dy), dstY = srcY + dy
  let equal = 0
  for (let i = 0; i < overlap; i++) {
    if (row(previous, srcY + i).equals(row(frame, dstY + i))) equal++
  }
  // A scroll spanning an occluded or newly changed region should use normal
  // deltas/full frames. JPEG alignment or font changes may also prevent a win.
  if (equal < overlap * 0.75) return null

  // Shift only into the verified overlap; copy from the immutable acknowledged
  // base, not the partially moved result. Compare the entire resulting bitmap,
  // including uncovered bands and regions outside the scroll hint, exactly.
  const moved = { ...previous, pixels: Buffer.from(previous.pixels) }
  for (let i = 0; i < overlap; i++) {
    row(previous, srcY + i).copy(moved.pixels, (dstY + i) * stride + r.x * 4)
  }
  const patches = diffFrame(moved, frame, limits)
  if (patches.kind === 'full') return null
  return { kind: 'scroll', move: {
    source: { x: r.x, y: srcY, width: r.width, height: overlap }, x: r.x, y: dstY,
  }, rects: patches.rects }
}

// Only explicitly acknowledged bases in this session and scope are
// candidates. Memory is bounded by both frame count and byte budget.
export class FrameDeltaSession {
  #history = []
  constructor({ now = Date.now, ttlMs = 120000, maxFrames = 10, maxBytes = 96 * 1024 * 1024, ...limits } = {}) {
    if (!Number.isInteger(maxFrames) || maxFrames < 1 || maxFrames > 100 ||
        !Number.isSafeInteger(maxBytes) || maxBytes < 1 || !Number.isFinite(ttlMs) || ttlMs <= 0) {
      throw Error('Invalid frame history limits')
    }
    this.now = now
    this.ttlMs = ttlMs
    this.maxFrames = maxFrames
    this.maxBytes = maxBytes
    this.limits = limits
  }
  reset() {
    this.#history = []
  }
  observe(frame, { scope, baseFrameId, baseFrameIds = [], forceFull = false, scrollAware = false, scrollRegion } = {}) {
    validate(frame)
    if (typeof scope !== 'string' || !scope.trim()) throw Error('Frame scope required')
    if (!Array.isArray(baseFrameIds) || baseFrameIds.length > 100 ||
        baseFrameIds.some(id => typeof id !== 'string')) throw Error('Invalid base frame IDs')
    if (scrollAware) validateScrollRegion(scrollRegion, frame)
    const now = this.now()
    const ids = new Set([...baseFrameIds, baseFrameId])
    this.#history = this.#history.filter(base => now - base.time >= 0 && now - base.time <= this.ttlMs)
    let best = null
    let score = Infinity
    if (!forceFull) for (const base of [...this.#history].reverse()) {
      if (base.scope !== scope || !ids.has(base.id)) continue
      let result = diffFrame(base.frame, frame, this.limits)
      const area = r => r.rects.reduce((n, p) => n + p.width * p.height, 0)
      if (scrollAware && result.kind !== 'unchanged') {
        const scroll = diffScrollFrame(base.frame, frame, { ...this.limits, region: scrollRegion })
        if (scroll && (result.kind === 'full' || area(scroll) < area(result) * 0.8)) result = scroll
      }
      if (result.kind === 'full') continue
      const cost = area(result)
      if (cost < score) {
        best = { result, baseId: base.id }
        score = cost
      }
      if (score === 0) break
    }
    const frameId = randomUUID()
    // Copy the bitmap so caller mutation cannot change a retained base.
    if (frame.pixels.length <= this.maxBytes) {
      let bytes = this.#history.reduce((n, base) => n + base.frame.pixels.length, 0)
      while (this.#history.length >= this.maxFrames || bytes + frame.pixels.length > this.maxBytes) {
        bytes -= this.#history.shift().frame.pixels.length
      }
      this.#history.push({ id: frameId, time: now, scope,
        frame: {width:frame.width, height:frame.height,pixels:Buffer.from(frame.pixels)} })
    }
    return { ...(best?.result ?? full('no-suitable-base')), frameId, ...(best ? { baseFrameId:best.baseId } : {}) }
  }
}
