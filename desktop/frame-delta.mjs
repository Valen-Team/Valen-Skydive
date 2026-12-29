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
function rankShifts(previous, frame, r, maxShift) {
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
  for (const [hash, y] of before) {
    const next = after.get(hash)
    if (y === null || next == null) continue
    const dy = next - y
    if (!dy || Math.abs(dy) > maxShift || !row(previous, y).equals(row(frame, next))) continue
    let score = shifts.get(dy)
    if (!score) {
      score = { dy, count: 0, min: next, max: next, rows: [] }
      shifts.set(dy, score)
    }
    score.count++
    score.min = Math.min(score.min, next)
    score.max = Math.max(score.max, next)
    score.rows.push(next)
  }
  return { ranked: [...shifts.values()].sort((a,b) => b.count - a.count), row, stride }
}

export function diffScrollFrame(previous, frame, { region, ...limits } = {}) {
  validate(frame)
  const r = validateScrollRegion(region, frame)
  if (!previous) return null
  validate(previous)
  if (previous.width !== frame.width || previous.height !== frame.height ||
      r.width < 32 || r.height < 32 || r.height > 4096) return null
  const {ranked, row, stride} = rankShifts(previous, frame, r, Math.min(256, Math.floor(r.height * 0.4)))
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

// The auto hint is inferred from pixels, not app/window identity. Each
// horizontal band supplies unique row votes; adjacent bands must agree on
// vertical displacement and a common vertical run. This can ignore fixed
// menus/sidebars and even a separate window. Only exact move+patch verification
// below can decide to use the hint. The candidate budget bounds work on large
// or unrelated screenshots; unknown geometry always uses ordinary frames.
const MAX_AUTO_PIXELS = 4 * 1024 * 1024
function autoScrollRegions(previous, frame) {
  if (frame.width * frame.height > MAX_AUTO_PIXELS || frame.height > 4096 ||
      frame.width < 64 || frame.height < 64) return []
  const bands = []
  // Use 64 pixel bands for small terminals. A last narrow edge cannot
  // contribute reliable evidence; the exact global patch accounts for it.
  for (let x = 0; x + 64 <= frame.width; x += 64) {
    const r={x,y:0,width:64,height:frame.height}
    const {ranked} = rankShifts(previous,frame,r,Math.min(256,Math.floor(frame.height*.4)))
    const best=ranked[0]
    if (!best || best.count < 8 || (ranked[1] && ranked[1].count >= best.count*.75)) continue
    const dy=best.dy
    // Split distant supports rather than bridge across separate stacked
    // windows. Blank glyph rows may interrupt a run but not by dozens of pixels.
    const gapLimit=Math.min(96,Math.max(32,Math.abs(dy)*2))
    const rows=best.rows.sort((a,b)=>a-b), runs=[]
    let run=[]
    for (const y of rows) {
      if (run.length && y-run.at(-1)>gapLimit) {runs.push(run);run=[]}
      run.push(y)
    }
    if (run.length) runs.push(run)
    for(const ys of runs){
      const top=ys[0], bottom=ys.at(-1)+1
      const y=Math.min(top,top-dy), end=Math.max(bottom,bottom-dy)
      const height=end-y
      if (ys.length<8 || bottom-top<24 || Math.abs(dy)>height*.4 ||
          ys.length<Math.ceil((bottom-top)*.08)) continue
      bands.push({x,y,width:64,height,dy})
    }
  }
  const grouped=[]
  for(const band of bands) {
    // Multiple vertical runs per band are possible; keep distinct candidates.
    const compatible=grouped.find(c => c.x+c.width===band.x && c.dy===band.dy &&
      Math.min(c.y+c.height,band.y+band.height)-Math.max(c.y,band.y)>=Math.min(c.height,band.height)*.6)
    if(compatible) {
      const y=Math.max(compatible.y,band.y), end=Math.min(compatible.y+compatible.height,band.y+band.height)
      compatible.y=y;compatible.height=end-y;compatible.width+=64
    } else grouped.push({...band})
  }
  // Prefer substantial moved regions. A single narrow band is too weak to
  // justify autonomous scrolling. At most three full verification attempts.
  return grouped.filter(c=>c.width>=128&&c.height>=64&&Math.abs(c.dy)<=c.height*.4)
    .sort((a,b)=>b.width*(b.height-Math.abs(b.dy))-a.width*(a.height-Math.abs(a.dy))).slice(0,3)
}

// Refine a voted candidate in narrow horizontal strips. Static strips
// provide no evidence even if a blank background happens to match at dy.
// This can recover partially covered text columns without crossing a fixed
// sidebar merely because its pixels are uniformly blank.
function expandScrollRegion(previous, frame, candidate) {
  const {dy,y,height}=candidate
  const overlap=height-Math.abs(dy), srcY=y+Math.max(0,-dy), dstY=srcY+dy
  const stride=frame.width*4
  function supports(x,width) {
    const bytes=width*4
    let equal=0, changed=0
    for(let i=0;i<overlap;i++){
      const src=(srcY+i)*stride+x*4, dst=(dstY+i)*stride+x*4
      const current=frame.pixels.subarray(dst,dst+bytes)
      if(previous.pixels.subarray(src,src+bytes).equals(current)){
        equal++
        if(!previous.pixels.subarray(dst,dst+bytes).equals(current))changed++
      }
    }
    return { matches:equal>=overlap*.75, changed:changed>=8 }
  }
  let left=candidate.x,right=left+candidate.width
  // Permit a short static word/space between two changing columns, but
  // never extend the returned region past the last verified changing strip.
  for(let probe=left;probe>0&&left-probe<64;){
    const width=Math.min(16,probe), s=supports(probe-width,width)
    if(!s.matches)break
    probe-=width
    if(s.changed)left=probe
  }
  for(let probe=right;probe<frame.width&&probe-right<64;){
    const width=Math.min(16,frame.width-probe), s=supports(probe,width)
    if(!s.matches)break
    probe+=width
    if(s.changed)right=probe
  }
  return {x:left,y,width:right-left,height}
}

export function diffAutoScrollFrame(previous, frame, limits={}) {
  validate(frame)
  if (!previous) return null
  validate(previous)
  if (previous.width!==frame.width||previous.height!==frame.height) return null
  // Preserve the simple whole-frame fast path; local ROI nomination is only
  // necessary if the full-width row matcher cannot establish the move.
  const whole=diffScrollFrame(previous,frame,limits)
  if(whole)return whole
  let best=null, score=Infinity
  for(const candidate of autoScrollRegions(previous,frame)){
    const {dy}=candidate
    const region=expandScrollRegion(previous,frame,candidate)
    const d=diffScrollFrame(previous,frame,{...limits,region})
    if(!d||d.move.y-d.move.source.y!==dy)continue
    const area=d.rects.reduce((n,r)=>n+r.width*r.height,0)
    if(area<score){best=d;score=area}
  }
  return best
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
    let autoAttempts=0
    if (!forceFull) for (const base of [...this.#history].reverse()) {
      if (base.scope !== scope || !ids.has(base.id)) continue
      let result = diffFrame(base.frame, frame, this.limits)
      const area = r => r.rects.reduce((n, p) => n + p.width * p.height, 0)
      if (scrollAware && result.kind !== 'unchanged' && (scrollRegion !== undefined || result.kind === 'full' || area(result) >= 8192)) {
        const scroll = scrollRegion !== undefined
          ? diffScrollFrame(base.frame, frame, { ...this.limits, region: scrollRegion })
          : autoAttempts++ < 2 ? diffAutoScrollFrame(base.frame, frame, this.limits) : null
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
