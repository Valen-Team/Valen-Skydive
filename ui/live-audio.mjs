// Exclusive PCM16 playback queue for Live / Realtime downlink audio (24 kHz default).
export function decodePcm16Base64(base64) {
  if (typeof base64 !== 'string' || !base64) return new Float32Array(0)
  let bytes
  if (typeof atob === 'function') {
    const binary = atob(base64)
    bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  } else {
    bytes = Uint8Array.from(Buffer.from(base64, 'base64'))
  }
  const count = Math.floor(bytes.length / 2)
  const out = new Float32Array(count)
  const view = new DataView(bytes.buffer, bytes.byteOffset, count * 2)
  for (let i = 0; i < count; i++) {
    out[i] = view.getInt16(i * 2, true) / 32768
  }
  return out
}

export class LiveAudioPlayer {
  constructor(AudioContextCtor = globalThis.AudioContext || globalThis.webkitAudioContext, options = {}) {
    this.AudioContextCtor = AudioContextCtor
    this.onIdle = typeof options?.onIdle === 'function' ? options.onIdle : null
    this.context = null
    this.sampleRate = 24000
    this.nextTime = 0
    this.itemId = ''
    this.contentIndex = 0
    this.itemBufferedSamples = 0
    this.parts = new Map()
    this.activePart = null
    this.sessionId = ''
    this.turnId = ''
    this.sources = new Set()
    this.playing = false
  }

  enqueue({ data, sampleRate = 24000, sessionId = '', turnId = '', itemId = '', contentIndex = 0, playbackSeq } = {}) {
    const samples = decodePcm16Base64(data)
    if (!samples.length || typeof this.AudioContextCtor !== 'function') return false
    if (sessionId !== this.sessionId || turnId !== this.turnId) {
      this.stop()
      this.sessionId = sessionId
      this.turnId = turnId
    }
    if (!this.context || this.sampleRate !== sampleRate) {
      this.close()
      this.sessionId = sessionId
      this.turnId = turnId
      this.sampleRate = sampleRate
      this.context = new this.AudioContextCtor({ sampleRate })
    }
    if (this.context.state === 'suspended') {
      this.context.resume?.().catch?.(() => {})
    }
    const buffer = this.context.createBuffer(1, samples.length, sampleRate)
    if (typeof buffer.copyToChannel === 'function') {
      buffer.copyToChannel(samples, 0)
    } else {
      buffer.getChannelData(0).set(samples)
    }
    const source = this.context.createBufferSource()
    source.buffer = buffer
    source.connect(this.context.destination)
    const now = this.context.currentTime ?? 0
    const startAt = Math.max(now, this.nextTime)
    // A conversation item can contain multiple audio content parts. Their
    // clocks are independent, even if chunks from two parts are interleaved.
    const key = JSON.stringify([itemId, contentIndex])
    let part = this.parts.get(key)
    if (!part) {
      part = { itemId, contentIndex, completed: 0, buffered: 0, pending: new Map() }
      this.parts.set(key, part)
    }
    this.itemId = itemId
    this.contentIndex = contentIndex
    this.activePart = part
    part.buffered += samples.length
    this.itemBufferedSamples = part.buffered
    part.pending.set(source, { startAt, samples: samples.length })
    this.nextTime = startAt + samples.length / sampleRate
    this.playbackSeq = playbackSeq
    this.sources.add(source)
    this.playing = true
    source.onended = () => {
      if (!this.sources.delete(source)) return
      part.pending.delete(source)
      part.completed += samples.length
      if (!this.sources.size) {
        this.playing = false
        this.onIdle?.({ sessionId: this.sessionId, turnId: this.turnId, playbackSeq: this.playbackSeq })
      }
      try {
        source.disconnect?.()
      } catch {}
    }
    source.start(startAt)
    return true
  }

  playedMs(part = this.activePart, now = this.context?.currentTime ?? 0) {
    if (!this.context || !part) return 0
    const { completed, pending } = part
    // Only scheduled samples from this part count, not silence or samples
    // from another item/content part in the same WebAudio queue.
    let playedSamples = completed
    for (const { startAt, samples } of pending.values()) {
      playedSamples += Math.min(samples, Math.max(0, (now - startAt) * this.sampleRate))
    }
    return Math.floor(playedSamples * 1000 / this.sampleRate + 1e-6)
  }

  stopPlayback({ sessionId, turnId, itemId, contentIndex = 0, playbackSeq, allParts = false }) {
    if (allParts && playbackSeq == null) return null
    if (playbackSeq != null) {
      // A stale stop cannot take a measurement from (or stop) another
      // item or a newer chunk. null means no trustworthy clock reading.
      if (sessionId !== this.sessionId || turnId !== this.turnId ||
          playbackSeq !== this.playbackSeq || itemId !== this.itemId ||
          contentIndex !== this.contentIndex || !this.itemBufferedSamples) return null
    } else if (sessionId !== this.sessionId || turnId !== this.turnId) return 0
    // A tool follow-up can queue another item before the previous one
    // drains. Return one snapshot of every part before stopping the queue.
    const now = this.context?.currentTime ?? 0
    const played = allParts
      ? [...this.parts.values()].map(part => ({
        itemId: part.itemId, contentIndex: part.contentIndex, playedMs: this.playedMs(part, now),
      }))
      : itemId === this.itemId && contentIndex === this.contentIndex ? this.playedMs() : 0
    this.stop()
    return played
  }

  stop() {
    for (const source of [...this.sources]) {
      this.sources.delete(source)
      try {
        source.onended = null
        source.stop?.()
        source.disconnect?.()
      } catch {}
    }
    this.nextTime = 0
    this.itemId = ''
    this.contentIndex = 0
    this.itemBufferedSamples = 0
    this.parts.clear()
    this.activePart = null
    this.playing = false
  }

  close() {
    this.stop()
    const ctx = this.context
    this.context = null
    if (ctx && typeof ctx.close === 'function') {
      Promise.resolve(ctx.close()).catch(() => {})
    }
  }
}
