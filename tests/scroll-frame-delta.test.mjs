import assert from 'node:assert/strict'
import test from 'node:test'
import { diffFrame, diffScrollFrame, FrameDeltaSession } from '../desktop/frame-delta.mjs'

const frame = (width = 160, height = 240) => ({
  width, height, pixels: Buffer.alloc(width * height * 4, 255),
})
const clone = f => ({ ...f, pixels: Buffer.from(f.pixels) })
const rect = f => ({ x: 0, y: 0, width: f.width, height: f.height })
function line(f, y, seed, x = 0, width = f.width) {
  // Deterministic, non-flat, varying glyph-like row patterns.
  for (let col = x; col < x + width; col++) {
    const n = ((seed + 13) * 2654435761 ^ (col + 5) * 2246822519) >>> 0
    const ix = (y * f.width + col) * 4
    f.pixels[ix] = n & 255
    f.pixels[ix + 1] = (n >>> 8) & 255
    f.pixels[ix + 2] = (n >>> 16) & 255
  }
}
function fixture(f = frame()) {
  for (let y = 0; y < f.height; y++) line(f, y, y)
  return f
}
function shift(f, dy, region = rect(f)) {
  const out = clone(f)
  const { x, y, width, height } = region
  for (let row = y; row < y + height; row++) {
    const from = row - dy
    if (from >= y && from < y + height) {
      const at = (from * f.width + x) * 4
      f.pixels.copy(out.pixels, (row * f.width + x) * 4, at, at + width * 4)
    } else {
      line(out, row, 10000 + row, x, width)
    }
  }
  return out
}
function reconstruct(base, current, decision) {
  const out = clone(base)
  if (decision.move) {
    const { source, x, y } = decision.move
    for (let row = 0; row < source.height; row++) {
      const from = ((source.y + row) * base.width + source.x) * 4
      base.pixels.copy(out.pixels, ((y + row) * base.width + x) * 4, from, from + source.width * 4)
    }
  }
  for (const r of decision.rects) {
    for (let row = r.y; row < r.y + r.height; row++) {
      const at = (row * current.width + r.x) * 4
      current.pixels.copy(out.pixels, at, at, at + r.width * 4)
    }
  }
  assert.deepEqual(out.pixels, current.pixels)
}
test('scrolls both directions with immutable base, exact new-band reconstruction', () => {
  for (const dy of [-16, 16, -27, 27]) {
    const old = fixture(), next = shift(old, dy)
    assert.equal(diffFrame(old, next).kind, 'full')
    const d = diffScrollFrame(old, next)
    assert.equal(d.kind, 'scroll')
    assert.equal(d.move.y - d.move.source.y, dy)
    assert.equal(d.move.source.height, old.height - Math.abs(dy))
    reconstruct(old, next, d)
  }
})
test('keeps fixed margins and includes cursor/overlay edits in exact patch coverage', () => {
  const old = fixture(frame(320, 320)), region = {x: 32, y: 40, width: 240, height: 240}
  const next = shift(old, -24, region)
  next.pixels[(160 * next.width + 60) * 4] ^= 255
  next.pixels[(10 * next.width + 1) * 4] ^= 255
  const d = diffScrollFrame(old, next, {region, tileSize: 16})
  assert.equal(d.kind, 'scroll')
  assert.equal(d.move.source.x, region.x)
  assert.equal(d.move.source.width, region.width)
  reconstruct(old, next, d)
})
test('matching is conservative for repeated lines, wrong region, horizontal movement, excessive shift, overlay takeover and geometry', () => {
  const old = fixture()
  const repeated = frame()
  for (let y=0;y<repeated.height;y++) line(repeated,y,y%16)
  assert.equal(diffScrollFrame(repeated, shift(repeated, -16)), null)
  assert.equal(diffScrollFrame(old, shift(old, -110)), null)
  assert.equal(diffScrollFrame(old, frame()), null)
  assert.equal(diffScrollFrame(old, frame(161)), null)
  const horizontal = clone(old)
  for (let y = 0; y < old.height; y++) {
    const at = y * old.width * 4
    old.pixels.copy(horizontal.pixels, at + 4, at, at + (old.width - 1) * 4)
  }
  assert.equal(diffScrollFrame(old, horizontal), null)
  const taken = shift(old, -16)
  for (let y=0;y<150;y++) line(taken,y,90000+y)
  assert.equal(diffScrollFrame(old,taken),null)
  assert.throws(()=>diffScrollFrame(old,shift(old,-16),{region:{x:1,y:0,width:160,height:240}}),/region/i)
})
test('history sends scroll only for explicit same-scope acknowledged base, respects forceFull and old clients', () => {
  const s = new FrameDeltaSession({maxFrames:3})
  const old = fixture(), next = shift(old,-24)
  const full = s.observe(old,{scope:'native:1'})
  assert.equal(s.observe(next,{scope:'native:1',baseFrameId:full.frameId}).kind,'full')
  const result = s.observe(next,{scope:'native:1',baseFrameId:full.frameId,scrollAware:true})
  assert.equal(result.kind,'scroll')
  assert.equal(result.baseFrameId,full.frameId)
  reconstruct(old,next,result)
  assert.equal(s.observe(next,{scope:'native:2',baseFrameId:full.frameId,scrollAware:true}).kind,'full')
  assert.equal(s.observe(next,{scope:'native:1',baseFrameId:full.frameId,scrollAware:true,forceFull:true}).kind,'full')
})
