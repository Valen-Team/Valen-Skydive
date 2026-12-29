import {
  DEFAULT_GEMINI_DUPLEX_MODEL,
  GEMINI_LIVE_INTERACTIONS_CREATE_URL,
  GEMINI_LIVE_INTERACTIONS_ENDPOINT,
  isGeminiLiveDuplexModel,
  normalizeGeminiLiveModel,
} from './gemini.mjs'

export const DUPLEX_KEEPALIVE_INTERVAL_MS = 200
export const DUPLEX_KEEPALIVE_CHUNK_BYTES = 3200 // 100 ms of 16 kHz 16-bit LE mono PCM silence
export const DUPLEX_SILENCE_CHUNK_B64 = Buffer.alloc(DUPLEX_KEEPALIVE_CHUNK_BYTES).toString('base64')
const VALID_THINKING_LEVELS = new Set(['minimal', 'low', 'medium', 'high'])
const DUPLEX_THINKING_LEVELS = new Set(['low', 'medium', 'high'])

function normalizeSchemaTypes(node) {
  if (Array.isArray(node)) return node.map(normalizeSchemaTypes)
  if (!node || typeof node !== 'object') return node
  const out = {}
  for (const [k, v] of Object.entries(node)) {
    if (k === 'type' && typeof v === 'string') out[k] = v.toLowerCase()
    else out[k] = normalizeSchemaTypes(v)
  }
  return out
}

export function liveInteractionsTools(declarations) {
  const tools = []
  for (const group of Array.isArray(declarations) ? declarations : []) {
    for (const fn of Array.isArray(group?.functionDeclarations) ? group.functionDeclarations : []) {
      tools.push({
        type: 'function',
        name: fn.name,
        description: fn.description || '',
        parameters: normalizeSchemaTypes(fn.parameters || { type: 'object', properties: {} }),
      })
    }
  }
  return tools
}

export function interactionsCreateUrl(endpoint = GEMINI_LIVE_INTERACTIONS_ENDPOINT) {
  try {
    const u = new URL(String(endpoint || GEMINI_LIVE_INTERACTIONS_ENDPOINT))
    const scheme = u.protocol === 'ws:' || u.protocol === 'http:' ? 'http:' : 'https:'
    const parts = u.pathname.split('/').filter(Boolean)
    const version = parts[0]?.startsWith('v') ? parts[0] : 'v1beta'
    return `${scheme}//${u.host}/${version}/interactions`
  } catch {
    return GEMINI_LIVE_INTERACTIONS_CREATE_URL
  }
}

export function isLeadingZeroPcm(base64Data) {
  if (typeof base64Data !== 'string' || !base64Data) return true
  const buf = Buffer.from(base64Data, 'base64')
  if (!buf.length) return true
  if (buf.length > 4) return false
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] !== 0) return false
  }
  return true
}

export function buildInteractionsCreatePayload({
  model = DEFAULT_GEMINI_DUPLEX_MODEL,
  systemInstruction = '',
  tools = [],
  thinkingLevel,
  voice,
  language,
  inputSampleRate = 16000,
} = {}) {
  const bareModel = normalizeGeminiLiveModel(model)
  const duplex = isGeminiLiveDuplexModel(bareModel)
  const audioConfig = { input_stream: `audio/pcm;rate=${inputSampleRate}` }
  const generationConfig = { audio_config: audioConfig }

  if (thinkingLevel !== undefined && thinkingLevel !== null && String(thinkingLevel).trim() !== '') {
    const level = String(thinkingLevel).trim().toLowerCase()
    const allowed = duplex ? DUPLEX_THINKING_LEVELS : VALID_THINKING_LEVELS
    if (!allowed.has(level)) {
      throw Error(
        `Gemini Live Interactions thinking_level 无效: ${thinkingLevel} (允许: ${[...allowed].join(', ')})`,
      )
    }
    generationConfig.thinking_level = level
  } else if (duplex) {
    generationConfig.thinking_level = 'low'
  }

  if (voice || language) {
    const entry = {}
    if (voice) entry.voice = String(voice)
    if (language) entry.language = String(language)
    generationConfig.speech_config = [entry]
  }

  const payload = {
    model: bareModel,
    store: false,
    generation_config: generationConfig,
  }
  if (systemInstruction) payload.system_instruction = systemInstruction
  if (tools.length) payload.tools = tools
  return payload
}

// Protocol adapter for Google's Live Interactions API (v1beta), used by
// `gemini-live-duplex-1` (full-duplex audio+video, not supported on
// BidiGenerateContent) as well as Live Interactions `gemini-live-1`.
export class GeminiLiveDuplex {
  id = 'gemini-duplex'
  name = 'Gemini Live Duplex'
  inputMode = 'microphone'
  usesLiveGoal = true

  constructor({
    model = DEFAULT_GEMINI_DUPLEX_MODEL,
    thinkingLevel,
    voice,
    language,
    createUrl,
    keepaliveIntervalMs = DUPLEX_KEEPALIVE_INTERVAL_MS,
    maxReconnects = 100,
    fetchImpl = globalThis.fetch,
  } = {}) {
    this.model = normalizeGeminiLiveModel(model)
    this.isDuplex = isGeminiLiveDuplexModel(this.model)
    this.id = this.isDuplex ? 'gemini-duplex' : 'gemini'
    this.nativeDuplex = this.isDuplex
    this.supportsTextTurn = !this.isDuplex
    this.thinkingLevel = thinkingLevel
    this.voice = voice
    this.language = language
    this.createUrl = createUrl || ''
    this.keepaliveIntervalMs = keepaliveIntervalMs
    this.maxReconnects = maxReconnects
    this.fetchImpl = fetchImpl

    if (thinkingLevel !== undefined && thinkingLevel !== null && String(thinkingLevel).trim() !== '') {
      const level = String(thinkingLevel).trim().toLowerCase()
      const allowed = this.isDuplex ? DUPLEX_THINKING_LEVELS : VALID_THINKING_LEVELS
      if (!allowed.has(level)) {
        throw Error(
          `Gemini Live Interactions thinking_level 无效: ${thinkingLevel} (允许: ${[...allowed].join(', ')})`,
        )
      }
    }

    this.interactionId = ''
    this.reconnects = 0
    this.audioSeconds = 0
    this.audioVideoSeconds = 0
    this.standbySeconds = 0
    this.#resetState()
  }

  #live = null
  #write = null
  #fail = null
  #writeFinal = null
  #transcripts = new Map()
  #keepaliveTimer = null
  #keepaliveError = null
  #lastAudioAt = 0
  #seenAudioOut = false
  #terminal = false
  #reconnecting = false

  #resetState() {
    this.#transcripts.clear()
    this.#stopKeepalive()
    this.#keepaliveError = null
    this.#lastAudioAt = 0
    this.#seenAudioOut = false
    this.#terminal = false
    this.#reconnecting = false
  }

  headers(apiKey) {
    return { 'x-goog-api-key': apiKey }
  }

  bind(live, write, fail, writeFinal = write) {
    this.#live = live
    this.#write = write
    this.#fail = fail
    this.#writeFinal = writeFinal
    this.#resetState()
  }

  async prepare({ apiKey, endpoint, systemInstruction, tools, inputSampleRate = 16000, signal } = {}) {
    if (typeof this.fetchImpl !== 'function') {
      throw Error('当前运行环境不支持 fetch，无法创建 Gemini Live Duplex 会话')
    }
    const url = this.createUrl || interactionsCreateUrl(endpoint)
    const body = buildInteractionsCreatePayload({
      model: this.model,
      systemInstruction,
      tools: liveInteractionsTools(tools),
      thinkingLevel: this.thinkingLevel,
      voice: this.voice,
      language: this.language,
      inputSampleRate,
    })
    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers: {
        'x-goog-api-key': apiKey,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
      signal,
    })
    if (!res.ok) {
      throw Error(`Gemini Live Duplex 创建会话失败 (HTTP ${res.status})`)
    }
    let data
    try {
      data = await res.json()
    } catch {
      throw Error('Gemini Live Duplex 返回了无效的会话响应')
    }
    const id = typeof data?.id === 'string' ? data.id.trim() : ''
    if (!id) throw Error('Gemini Live Duplex 响应缺少 interaction id')
    this.interactionId = id
    this.reconnects = 0
    return id
  }

  #startKeepalive() {
    this.#stopKeepalive()
    if (!this.isDuplex || !this.keepaliveIntervalMs || this.keepaliveIntervalMs <= 0) return
    this.#lastAudioAt = Date.now()
    this.#keepaliveTimer = setInterval(() => {
      if (this.#terminal || this.#reconnecting || !this.#live?.ready || this.#live?.closed) return
      if (Date.now() - this.#lastAudioAt < this.keepaliveIntervalMs) return
      try {
        const ok = this.#write?.({ event_type: 'input.audio.append', data: DUPLEX_SILENCE_CHUNK_B64 })
        if (!ok) {
          this.#keepaliveError = Error('keepalive send failed')
          this.#stopKeepalive()
          return
        }
        this.#lastAudioAt = Date.now()
      } catch (err) {
        this.#keepaliveError = err
        this.#stopKeepalive()
      }
    }, this.keepaliveIntervalMs)
    this.#keepaliveTimer.unref?.()
  }

  #stopKeepalive() {
    if (this.#keepaliveTimer) {
      clearInterval(this.#keepaliveTimer)
      this.#keepaliveTimer = null
    }
  }

  acceptsFrame() {
    return !this.#terminal && !this.#reconnecting
  }

  interrupt() {
    // Duplex 1 handles barge-in natively without client-side cancellation frames.
  }

  send(payload) {
    if (!payload || typeof payload !== 'object' || this.#terminal) return false
    if (payload.setup) {
      if (!this.interactionId) return false
      return Boolean(this.#write?.({ event_type: 'interaction.connect', id: this.interactionId }))
    }
    if (this.#reconnecting) return false
    if (payload.realtimeInput?.audio?.data) {
      const ok = Boolean(
        this.#write?.({
          event_type: 'input.audio.append',
          data: payload.realtimeInput.audio.data,
        }),
      )
      if (ok) this.#lastAudioAt = Date.now()
      return ok
    }
    if (payload.realtimeInput?.video?.data) {
      return Boolean(
        this.#write?.({
          event_type: 'input.video.append',
          mime_type: payload.realtimeInput.video.mimeType || 'image/jpeg',
          data: payload.realtimeInput.video.data,
        }),
      )
    }
    if (typeof payload.realtimeInput?.text === 'string' && payload.realtimeInput.text) {
      if (!this.supportsTextTurn) return false
      return Boolean(
        this.#write?.({
          event_type: 'input',
          content: [{ type: 'text', text: payload.realtimeInput.text }],
          mode: 'immediate',
        }),
      )
    }
    if (Array.isArray(payload.toolResponse?.functionResponses)) {
      let allOk = true
      for (const fn of payload.toolResponse.functionResponses) {
        const status = fn?.response?.status
        const ok = Boolean(
          this.#write?.({
            event_type: 'function_result',
            call_id: fn.id,
            name: fn.name,
            is_error: status === 'failed' || status === 'rejected',
            result: fn.response,
          }),
        )
        if (!ok) allOk = false
      }
      return allOk
    }
    return false
  }

  #recordUsage(usage) {
    if (!usage || typeof usage !== 'object') return
    if (typeof usage.total_audio_seconds === 'number') this.audioSeconds = usage.total_audio_seconds
    if (typeof usage.total_audio_video_seconds === 'number') this.audioVideoSeconds = usage.total_audio_video_seconds
    if (typeof usage.total_standby_seconds === 'number') this.standbySeconds = usage.total_standby_seconds
  }

  receiveMany(frame) {
    if (!frame || typeof frame !== 'object') return []
    const events = Array.isArray(frame.events) ? frame.events : [frame]
    const out = []
    for (const ev of events) {
      if (!ev || typeof ev !== 'object') continue
      const mapped = this.#translateEvent(ev)
      if (mapped) out.push(mapped)
    }
    return out
  }

  receive(frame) {
    const items = this.receiveMany(frame)
    return items[0] ?? null
  }

  #translateEvent(ev) {
    const type = typeof ev.event_type === 'string' ? ev.event_type : ''

    if (type === 'interaction.connected' || type === 'interaction.created') {
      if (typeof ev.interaction_id === 'string' && ev.interaction_id) {
        this.interactionId = ev.interaction_id
      }
      this.#reconnecting = false
      this.#startKeepalive()
      return { setupComplete: true }
    }

    if (type === 'output.audio.append') {
      const data = ev.data
      if (typeof data !== 'string' || !data) return null
      if (!this.#seenAudioOut && isLeadingZeroPcm(data)) return null
      this.#seenAudioOut = true
      return {
        serverContent: {
          modelTurn: {
            parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data } }],
          },
        },
      }
    }

    if (type === 'output.transcript.start') {
      const tid = typeof ev.transcript_id === 'string' ? ev.transcript_id : ''
      const source = typeof ev.source === 'string' ? ev.source.toLowerCase() : 'model'
      if (tid) this.#transcripts.set(tid, { source, parts: [] })
      return null
    }

    if (type === 'output.transcript.delta') {
      const text = typeof ev.text === 'string' ? ev.text : ''
      if (!text) return null
      const tid = typeof ev.transcript_id === 'string' ? ev.transcript_id : ''
      let entry = tid ? this.#transcripts.get(tid) : null
      const source = entry?.source || (typeof ev.source === 'string' ? ev.source.toLowerCase() : 'model')
      const interim = typeof ev.transcription_type === 'string' && ev.transcription_type.toLowerCase() === 'interim'
      if (interim) {
        return source === 'user' ? { serverContent: { interimInputTranscription: { text } } } : null
      }
      if (!entry && tid) {
        entry = { source, parts: [] }
        this.#transcripts.set(tid, entry)
      }
      if (source === 'user') {
        entry?.parts.push(text)
        return null
      }
      entry?.parts.push(text)
      return { serverContent: { outputTranscription: { text } } }
    }

    if (type === 'output.transcript.stop') {
      const tid = typeof ev.transcript_id === 'string' ? ev.transcript_id : ''
      const entry = tid ? this.#transcripts.get(tid) : null
      if (tid) this.#transcripts.delete(tid)
      if (!entry) return null
      const joined = entry.parts.join('').trim()
      if (!joined) return null
      if (entry.source === 'user') {
        return { serverContent: { inputTranscription: { text: joined, finished: true } } }
      }
      if (this.isDuplex) {
        return { serverContent: { turnComplete: true } }
      }
      return null
    }

    if (type === 'function_call') {
      const callId = typeof ev.call_id === 'string' ? ev.call_id.trim() : ''
      const name = typeof ev.name === 'string' ? ev.name.trim() : ''
      const args = ev.arguments && typeof ev.arguments === 'object' ? ev.arguments : {}
      if (!callId || !name) return null
      return { toolCall: { functionCalls: [{ id: callId, name, args }] } }
    }

    if (type === 'output.interrupted') {
      return { serverContent: { interrupted: true } }
    }

    if (type === 'interaction.status_update') {
      this.#recordUsage(ev.usage)
      const status = typeof ev.status === 'string' ? ev.status.toLowerCase() : ''
      if (status === 'idle') return { serverContent: { turnComplete: true } }
      if (status === 'failed') {
        this.#terminal = true
        this.#stopKeepalive()
        return { error: true }
      }
      if (status === 'completed' || status === 'cancelled' || status === 'canceled') {
        this.#terminal = true
        this.#stopKeepalive()
        this.#fail?.(this.name + ' 会话已结束')
      }
      return null
    }

    if (type === 'interaction.requires_reconnection') {
      if (this.reconnects >= this.maxReconnects || !this.interactionId) {
        this.#terminal = true
        this.#stopKeepalive()
        this.#fail?.(this.name + ' 连接已断开')
        return null
      }
      this.#reconnecting = true
      this.#stopKeepalive()
      try {
        this.#write?.({ event_type: 'interaction.disconnect' })
      } catch {}
      this.reconnects += 1
      return { reconnectRequired: true }
    }

    if (type === 'interaction.completed' || type === 'interaction.cancelled' || type === 'interaction.canceled') {
      this.#recordUsage(ev.usage)
      this.#terminal = true
      this.#stopKeepalive()
      this.#fail?.(this.name + ' 会话已结束')
      return null
    }

    if (type === 'error') {
      return { error: true }
    }

    // Safely ignore step.*, media.standby/active, output.audio.start/stop, usage_update.
    return null
  }

  dispose() {
    this.#stopKeepalive()
    if (!this.#terminal && !this.#keepaliveError && this.interactionId) {
      try {
        this.#writeFinal?.({ event_type: 'interaction.complete' })
      } catch {}
    }
    this.#terminal = true
    this.#transcripts.clear()
  }
}
