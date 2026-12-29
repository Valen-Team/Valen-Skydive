import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import {
  DEFAULT_GEMINI_DUPLEX_MODEL,
  DUPLEX_SILENCE_CHUNK_B64,
  GEMINI_LIVE_INTERACTIONS_CREATE_URL,
  GEMINI_LIVE_INTERACTIONS_ENDPOINT,
  GeminiLiveDuplex,
  GeminiLiveSession,
  LIVE_TOOL_NAME,
  buildInteractionsCreatePayload,
  interactionsCreateUrl,
  isGeminiLiveDuplexModel,
  isLeadingZeroPcm,
  liveInteractionsTools,
  liveToolDeclarations,
} from '../desktop/gemini-live.mjs'
import { liveOptions } from '../desktop/live/index.mjs'
import { loadConfig } from '../desktop/config.mjs'

const SAMPLE_JPEG = 'data:image/jpeg;base64,' + Buffer.from('duplex-jpeg-frame-1').toString('base64')
const tagFrame = (image) => ({ image, scaleY: 1 })

function encodeWsFrame(opcode, payloadBuf) {
  const len = payloadBuf.length
  let header
  if (len < 126) {
    header = Buffer.from([0x80 | opcode, len])
  } else if (len < 65536) {
    header = Buffer.alloc(4)
    header[0] = 0x80 | opcode
    header[1] = 126
    header.writeUInt16BE(len, 2)
  } else {
    header = Buffer.alloc(10)
    header[0] = 0x80 | opcode
    header[1] = 127
    header.writeBigUInt64BE(BigInt(len), 2)
  }
  return Buffer.concat([header, payloadBuf])
}

async function createMockInteractionsServer({ interactionId = 'int_duplex_test_1', createStatus = 200 } = {}) {
  const restRequests = []
  const connections = []
  const connWaiters = []

  const server = createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/v1beta/interactions') {
      const chunks = []
      req.on('data', (c) => chunks.push(c))
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8')
        let body = null
        try {
          body = JSON.parse(raw)
        } catch {}
        restRequests.push({ url: req.url, headers: { ...req.headers }, body })
        res.writeHead(createStatus, { 'content-type': 'application/json' })
        if (createStatus >= 200 && createStatus < 300) {
          res.end(JSON.stringify({ id: interactionId }))
        } else {
          res.end(JSON.stringify({ error: { code: createStatus, message: 'rejected' } }))
        }
      })
      return
    }
    res.writeHead(404)
    res.end()
  })

  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key']
    const accept = createHash('sha1')
      .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
      .digest('base64')
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        'Sec-WebSocket-Accept: ' +
        accept +
        '\r\n\r\n',
    )

    const conn = {
      url: req.url,
      headers: { ...req.headers },
      socket,
      received: [],
      msgWaiters: [],
      closed: false,
      sendJson(obj) {
        if (this.closed) return
        socket.write(encodeWsFrame(0x1, Buffer.from(JSON.stringify(obj), 'utf8')))
      },
      waitMessage(predicate = () => true, timeoutMs = 2000) {
        const existing = this.received.find(predicate)
        if (existing) return Promise.resolve(existing)
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(Error('timed out waiting for WS message')), timeoutMs)
          this.msgWaiters.push({
            predicate,
            resolve: (msg) => {
              clearTimeout(timer)
              resolve(msg)
            },
          })
        })
      },
    }

    let buf = Buffer.alloc(0)
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk])
      while (buf.length >= 2) {
        const opcode = buf[0] & 0x0f
        const masked = Boolean(buf[1] & 0x80)
        let payloadLen = buf[1] & 0x7f
        let offset = 2
        if (payloadLen === 126) {
          if (buf.length < 4) return
          payloadLen = buf.readUInt16BE(2)
          offset = 4
        } else if (payloadLen === 127) {
          if (buf.length < 10) return
          payloadLen = Number(buf.readBigUInt64BE(2))
          offset = 10
        }
        const maskLen = masked ? 4 : 0
        if (buf.length < offset + maskLen + payloadLen) return
        const mask = masked ? buf.subarray(offset, offset + 4) : null
        const payload = Buffer.from(buf.subarray(offset + maskLen, offset + maskLen + payloadLen))
        if (mask) {
          for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4]
        }
        buf = buf.subarray(offset + maskLen + payloadLen)
        if (opcode === 0x8) {
          conn.closed = true
          socket.end()
          return
        }
        if (opcode === 0x1) {
          const msg = JSON.parse(payload.toString('utf8'))
          conn.received.push(msg)
          for (let i = conn.msgWaiters.length - 1; i >= 0; i--) {
            if (conn.msgWaiters[i].predicate(msg)) {
              const waiter = conn.msgWaiters.splice(i, 1)[0]
              waiter.resolve(msg)
            }
          }
        }
      }
    })
    socket.on('close', () => {
      conn.closed = true
    })

    connections.push(conn)
    const waiter = connWaiters.shift()
    if (waiter) waiter(conn)
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  return {
    endpoint: `ws://127.0.0.1:${port}/v1beta/interactions/live`,
    createUrl: `http://127.0.0.1:${port}/v1beta/interactions`,
    restRequests,
    connections,
    waitConnection(index = 0, timeoutMs = 2000) {
      if (connections[index]) return Promise.resolve(connections[index])
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('timed out waiting for WS connection')), timeoutMs)
        connWaiters.push((conn) => {
          clearTimeout(timer)
          resolve(conn)
        })
      })
    },
    close() {
      for (const c of connections) c.socket.destroy()
      return new Promise((resolve) => server.close(resolve))
    },
  }
}

test('Duplex model detection, URL mapping, schema normalization, and payload validation', () => {
  assert.equal(isGeminiLiveDuplexModel('gemini-live-duplex-1'), true)
  assert.equal(isGeminiLiveDuplexModel('models/gemini-live-duplex-1'), true)
  assert.equal(isGeminiLiveDuplexModel('gemini-live-1'), false)

  assert.equal(interactionsCreateUrl(GEMINI_LIVE_INTERACTIONS_ENDPOINT), GEMINI_LIVE_INTERACTIONS_CREATE_URL)
  assert.equal(
    interactionsCreateUrl('ws://127.0.0.1:9001/v1beta/interactions/live'),
    'http://127.0.0.1:9001/v1beta/interactions',
  )

  const tools = liveInteractionsTools(liveToolDeclarations({ blocking: false }))
  assert.equal(tools.length, 1)
  assert.equal(tools[0].type, 'function')
  assert.equal(tools[0].name, LIVE_TOOL_NAME)
  assert.equal(tools[0].parameters.type, 'object')
  assert.equal(tools[0].parameters.properties.actions.type, 'array')
  assert.equal(tools[0].parameters.properties.actions.items.properties.x.type, 'integer')

  const payload = buildInteractionsCreatePayload({
    model: 'models/gemini-live-duplex-1',
    systemInstruction: 'Be concise.',
    tools,
    voice: 'Fola',
    language: 'en-US',
  })
  assert.equal(payload.model, 'gemini-live-duplex-1')
  assert.equal(payload.store, false)
  assert.equal(payload.generation_config.thinking_level, 'low')
  assert.deepEqual(payload.generation_config.speech_config, [{ voice: 'Fola', language: 'en-US' }])
  assert.deepEqual(payload.generation_config.audio_config, { input_stream: 'audio/pcm;rate=16000' })

  assert.throws(
    () => buildInteractionsCreatePayload({ model: 'gemini-live-duplex-1', thinkingLevel: 'minimal' }),
    /thinking_level/,
  )
  assert.throws(() => new GeminiLiveDuplex({ model: 'gemini-live-duplex-1', thinkingLevel: 'MINIMAL' }), /thinking_level/)

  const live1 = buildInteractionsCreatePayload({ model: 'gemini-live-1', thinkingLevel: 'MINIMAL' })
  assert.equal(live1.generation_config.thinking_level, 'minimal')

  assert.equal(isLeadingZeroPcm(''), true)
  assert.equal(isLeadingZeroPcm(Buffer.alloc(4).toString('base64')), true)
  assert.equal(isLeadingZeroPcm(Buffer.from([0, 1, 0, 0]).toString('base64')), false)
  assert.equal(isLeadingZeroPcm(Buffer.alloc(8).toString('base64')), false)
})

test('liveOptions routes gemini-duplex provider and GEMINI_LIVE_MODEL=gemini-live-duplex-1 to Live Interactions', () => {
  const duplexViaProvider = liveOptions(
    { geminiKey: 'test-key', geminiLiveModel: 'gemini-live-1', geminiLiveThinkingLevel: 'medium' },
    { provider: 'gemini-duplex' },
  )
  assert.equal(duplexViaProvider.model, DEFAULT_GEMINI_DUPLEX_MODEL)
  assert.equal(duplexViaProvider.endpoint, GEMINI_LIVE_INTERACTIONS_ENDPOINT)
  assert.ok(duplexViaProvider.protocol instanceof GeminiLiveDuplex)
  assert.equal(duplexViaProvider.protocol.id, 'gemini-duplex')
  assert.equal(duplexViaProvider.protocol.thinkingLevel, 'medium')

  const duplexViaModel = liveOptions(
    { geminiKey: 'test-key', geminiLiveModel: 'gemini-live-duplex-1', geminiLiveThinkingLevel: 'high' },
    { provider: 'gemini' },
  )
  assert.equal(duplexViaModel.model, 'gemini-live-duplex-1')
  assert.equal(duplexViaModel.endpoint, GEMINI_LIVE_INTERACTIONS_ENDPOINT)
  assert.ok(duplexViaModel.protocol instanceof GeminiLiveDuplex)
  assert.equal(duplexViaModel.protocol.thinkingLevel, 'high')

  const cfg = loadConfig('nonexistent.env', {
    GEMINI_API_KEY: 'test-key',
    GEMINI_LIVE_MODEL: 'gemini-live-duplex-1',
    GEMINI_LIVE_THINKING_LEVEL: 'medium',
  })
  assert.equal(cfg.geminiLiveModel, 'gemini-live-duplex-1')
  assert.equal(cfg.geminiLiveThinkingLevel, 'medium')

  const live1Protocol = new GeminiLiveDuplex({ model: 'gemini-live-1' })
  assert.equal(live1Protocol.id, 'gemini')

  const html = readFileSync(new URL('../ui/index.html', import.meta.url), 'utf8')
  assert.match(html, /<option value="gemini-duplex">Gemini Live Duplex<\/option>/)

  const standardGemini = liveOptions(
    { geminiKey: 'test-key', geminiLiveModel: 'gemini-live-1' },
    { provider: 'gemini' },
  )
  assert.equal(standardGemini.protocol, undefined)
  assert.equal(standardGemini.model, 'gemini-live-1')
})

test('GeminiLiveDuplex full handshake, keepalive, 1 FPS video, tool call safety gate, audio, and clean close', async () => {
  const mock = await createMockInteractionsServer({ interactionId: 'int_full_1' })
  const transcripts = []
  const audioChunks = []
  const proposals = []
  let live
  try {
    const protocol = new GeminiLiveDuplex({
      model: 'gemini-live-duplex-1',
      keepaliveIntervalMs: 30,
    })
    live = new GeminiLiveSession(
      {
        apiKey: 'secret-gemini-key',
        model: 'gemini-live-duplex-1',
        endpoint: mock.endpoint,
        protocol,
        tagFrame,
      },
      {
        onTranscript: (t) => transcripts.push(t),
        onAudioChunk: (c) => audioChunks.push(c),
        onProposeActions: (entry) => {
          proposals.push(entry)
          return { status: 'executed', executed: true, verified: true, executedActions: entry.actions }
        },
      },
    )

    const connectPromise = live.connect()
    const conn = await mock.waitConnection(0)
    const firstMsg = await conn.waitMessage()

    assert.equal(mock.restRequests.length, 1)
    assert.equal(mock.restRequests[0].headers['x-goog-api-key'], 'secret-gemini-key')
    assert.equal(mock.restRequests[0].body.model, 'gemini-live-duplex-1')
    assert.equal(mock.restRequests[0].body.store, false)
    assert.equal(conn.headers['x-goog-api-key'], 'secret-gemini-key')
    assert.deepEqual(firstMsg, { event_type: 'interaction.connect', id: 'int_full_1' })

    conn.sendJson({ event_type: 'interaction.connected' })
    const status = await connectPromise
    assert.equal(status.ready, true)
    assert.equal(status.model, 'gemini-live-duplex-1')

    // Keepalive streams zero-PCM chunks automatically when idle
    const keepaliveMsg = await conn.waitMessage((m) => m.event_type === 'input.audio.append', 1000)
    assert.equal(keepaliveMsg.data, DUPLEX_SILENCE_CHUNK_B64)

    // Enable mic + opt-in screen share and push a tagged frame
    live.setMicActive(true)
    live.setScreenSharing(true)
    const frameCtx = live.sendFrame(SAMPLE_JPEG, { now: Date.now() })
    assert.ok(frameCtx?.frameId)
    const videoMsg = await conn.waitMessage((m) => m.event_type === 'input.video.append')
    assert.equal(videoMsg.mime_type, 'image/jpeg')

    // Batched ServerEventBatch: leading 4-byte zero PCM dropped, real 24kHz PCM emitted,
    // user transcript buffered until stop, then function_call goes through LiveSession approval gate.
    const realAudioB64 = Buffer.from([1, 2, 3, 4, 5, 6]).toString('base64')
    conn.sendJson({
      events: [
        { event_type: 'output.audio.start', mime_type: 'audio/pcm;rate=24000' },
        { event_type: 'output.audio.append', data: Buffer.alloc(4).toString('base64') },
        { event_type: 'output.audio.append', data: realAudioB64 },
        { event_type: 'output.transcript.start', transcript_id: 'u1', source: 'user' },
        { event_type: 'output.transcript.delta', transcript_id: 'u1', text: 'Click ', transcription_type: 'final' },
        { event_type: 'output.transcript.delta', transcript_id: 'u1', text: 'Save', transcription_type: 'final' },
        { event_type: 'output.transcript.stop', transcript_id: 'u1' },
        {
          event_type: 'function_call',
          call_id: 'call_duplex_1',
          name: LIVE_TOOL_NAME,
          arguments: {
            goal: 'Click Save',
            frameId: frameCtx.frameId,
            actions: [{ name: 'click', x: 500, y: 400 }],
          },
        },
        {
          event_type: 'interaction.status_update',
          status: 'in_progress',
          usage: { total_audio_seconds: 12, total_audio_video_seconds: 8, total_standby_seconds: 0 },
        },
      ],
    })

    const toolResp = await conn.waitMessage((m) => m.event_type === 'function_result')
    assert.equal(toolResp.call_id, 'call_duplex_1')
    assert.equal(toolResp.name, LIVE_TOOL_NAME)
    assert.equal(toolResp.is_error, false)
    assert.equal(toolResp.result.status, 'executed')
    assert.equal(proposals.length, 1)
    assert.equal(audioChunks.length, 1)
    assert.equal(audioChunks[0].data, realAudioB64)
    assert.equal(audioChunks[0].sampleRate, 24000)
    assert.ok(transcripts.some((t) => t.role === 'user' && t.text === 'Click Save'))
    assert.equal(protocol.audioSeconds, 12)
    assert.equal(protocol.audioVideoSeconds, 8)

    // Backchannel audio while model is speaking (no pending calls) must NOT hard-cut Duplex 1 playback
    let stoppedAudio = false
    live.handlers.onStopAudio = () => {
      stoppedAudio = true
    }
    const loud = new Float32Array(2000).fill(0.25)
    assert.equal(live.pushAudio(loud), true)
    assert.equal(stoppedAudio, false)

    // Clean close flushes interaction.complete before closing socket
    live.close()
    const completeMsg = await conn.waitMessage((m) => m.event_type === 'interaction.complete')
    assert.deepEqual(completeMsg, { event_type: 'interaction.complete' })
  } finally {
    live?.close()
    await mock.close()
  }
})

test('GeminiLiveDuplex seamlessly reconnects on interaction.requires_reconnection using same interaction id', async () => {
  const mock = await createMockInteractionsServer({ interactionId: 'int_reconn_42' })
  const transcripts = []
  let live
  try {
    const protocol = new GeminiLiveDuplex({
      model: 'gemini-live-duplex-1',
      keepaliveIntervalMs: 0,
    })
    live = new GeminiLiveSession(
      {
        apiKey: 'secret-key',
        model: 'gemini-live-duplex-1',
        endpoint: mock.endpoint,
        protocol,
        tagFrame,
      },
      {
        onTranscript: (t) => transcripts.push(t),
      },
    )

    const connectPromise = live.connect()
    const conn1 = await mock.waitConnection(0)
    await conn1.waitMessage((m) => m.event_type === 'interaction.connect')
    conn1.sendJson({ event_type: 'interaction.connected' })
    await connectPromise

    // Server drains stream leg and requests reconnection
    conn1.sendJson({ event_type: 'interaction.requires_reconnection' })
    const disconnectMsg = await conn1.waitMessage((m) => m.event_type === 'interaction.disconnect')
    assert.deepEqual(disconnectMsg, { event_type: 'interaction.disconnect' })

    const conn2 = await mock.waitConnection(1)
    const reconnectMsg = await conn2.waitMessage((m) => m.event_type === 'interaction.connect')
    assert.deepEqual(reconnectMsg, { event_type: 'interaction.connect', id: 'int_reconn_42' })
    conn2.sendJson({ event_type: 'interaction.connected' })
    conn2.sendJson({
      events: [
        { event_type: 'output.transcript.start', transcript_id: 'm2', source: 'model' },
        { event_type: 'output.transcript.delta', transcript_id: 'm2', text: 'Still here.' },
        { event_type: 'output.transcript.stop', transcript_id: 'm2' },
      ],
    })
    await delay(40)

    assert.equal(protocol.reconnects, 1)
    assert.equal(live.ready, true)
    assert.ok(transcripts.some((t) => t.role === 'model' && t.text === 'Still here.'))
  } finally {
    live?.close()
    await mock.close()
  }
})

test('GeminiLiveDuplex rejects mid-session text continuePaused and handles REST creation failure cleanly', async () => {
  const failingMock = await createMockInteractionsServer({ createStatus: 403 })
  try {
    const live = new GeminiLiveSession({
      apiKey: 'bad-key',
      model: 'gemini-live-duplex-1',
      endpoint: failingMock.endpoint,
      protocol: new GeminiLiveDuplex({ model: 'gemini-live-duplex-1', keepaliveIntervalMs: 0 }),
      tagFrame,
    })
    await assert.rejects(() => live.connect(), /HTTP 403/)
    assert.equal(live.state, 'disconnected')
  } finally {
    await failingMock.close()
  }

  const okMock = await createMockInteractionsServer({ interactionId: 'int_text_guard' })
  let live
  try {
    live = new GeminiLiveSession({
      apiKey: 'good-key',
      model: 'gemini-live-duplex-1',
      endpoint: okMock.endpoint,
      protocol: new GeminiLiveDuplex({ model: 'gemini-live-duplex-1', keepaliveIntervalMs: 0 }),
      tagFrame,
    })
    const p = live.connect()
    const conn = await okMock.waitConnection(0)
    await conn.waitMessage((m) => m.event_type === 'interaction.connect')
    conn.sendJson({ event_type: 'interaction.connected' })
    await p
    await assert.rejects(() => live.continuePaused({}), /不支持会话中文本续接/)
  } finally {
    live?.close()
    await okMock.close()
  }
})
