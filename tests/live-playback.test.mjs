import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { setImmediate as tick } from 'node:timers/promises'
import { LiveSession } from '../desktop/live/session.mjs'
import { QwenRealtime } from '../desktop/live/providers/qwen.mjs'
import { LiveAudioPlayer } from '../ui/live-audio.mjs'

// Never open a network connection or an audio device. Only the provider wire
// messages and the renderer completion receipts cross this fake transport.
class FakeSocket extends EventEmitter {
  readyState = 1
  bufferedAmount = 0
  sent = []
  send(data) { this.sent.push(JSON.parse(data)) }
  close() { this.readyState = 3 }
  async deliver(event) {
    this.emit('message', JSON.stringify(event))
    await tick()
  }
}

class FakeAudioContext {
  state = 'running'
  currentTime = 0
  sources = []
  destination = {}
  createBuffer() { return { copyToChannel() {} } }
  createBufferSource() {
    const source = { connect() {}, disconnect() {}, start() {}, stop() {} }
    this.sources.push(source)
    return source
  }
  async close() {}
}

const pcm = Buffer.alloc(4800, 1).toString('base64') // 100ms at 24kHz
const voiced = () => new Float32Array(1600).fill(0.25)

async function fixture(t, provider, { render = true } = {}) {
  const receipts = [], chunks = [], stops = [], proposals = []
  const player = new LiveAudioPlayer(FakeAudioContext, { onIdle: (receipt) => receipts.push(receipt) })
  const protocol = provider === 'qwen'
    ? new QwenRealtime({ inputMode: 'microphone', audioOutput: true, voice: 'fixture' }, () => assert.fail('Unexpected capture'))
    : undefined
  const live = new LiveSession({ apiKey: 'test-only', Socket: FakeSocket, protocol }, {
    ...(render && { onAudioChunk(chunk) { chunks.push(chunk); assert.equal(player.enqueue(chunk), true) } }),
    onStopAudio(reason) { stops.push(reason); player.stop() },
    onProposeActions(entry) { proposals.push(entry); assert.fail('Unexpected proposal') },
  })
  t.after(() => { live.close(); player.close() })
  const ready = live.connect()
  const socket = live.socket
  socket.emit('open')
  await socket.deliver(protocol ? { type: 'session.updated' } : { setupComplete: {} })
  await ready
  live.setMicActive(true)

  let responseId = 0
  const start = async () => {
    if (!protocol) return
    const id = ++responseId
    live.pushAudio(voiced())
    for (let i = 0; i < 8; i++) live.pushAudio(new Float32Array(1600))
    await socket.deliver({ type: 'input_audio_buffer.committed', item_id: `input-${id}` })
    await socket.deliver({ type: 'conversation.item.input_audio_transcription.completed', item_id: `input-${id}`, transcript: 'Tell me the time' })
    await socket.deliver({ type: 'response.created', response: { id: `response-${id}` } })
  }
  const chunk = () => socket.deliver(protocol
    ? { type: 'response.audio.delta', response_id: `response-${responseId}`, delta: pcm }
    : { serverContent: { modelTurn: { parts: [{ inlineData: { data: pcm, mimeType: 'audio/pcm;rate=24000' } }] } } })
  const done = () => socket.deliver(protocol
    ? { type: 'response.done', response: { id: `response-${responseId}`, status: 'completed', output: [] } }
    : { serverContent: { turnComplete: true } })
  const drain = () => {
    player.context.sources.at(-1).onended()
    return receipts.at(-1)
  }
  return { live, socket, player, chunks, stops, proposals, start, chunk, done, drain }
}

for (const provider of ['gemini', 'qwen']) {
  test(`${provider} keeps barge-in available while the renderer is delayed`, async (t) => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 })
    const f = await fixture(t, provider)
    await f.start()
    await f.chunk()
    await f.done()
    assert.equal(f.live.speaking, true)
    assert.equal(f.player.playing, true)
    t.mock.timers.tick(200) // Wall clock exceeds the audio duration, but the renderer has not drained.
    assert.equal(f.player.context.currentTime, 0)
    assert.equal(f.live.speaking, true, 'The renderer still owns the buffered audio')
    const turn = f.live.turnId
    f.live.pushAudio(voiced())
    assert.equal(f.live.speaking, false)
    assert.equal(f.player.playing, false)
    assert.notEqual(f.live.turnId, turn)
    assert.deepEqual(f.stops, ['barge_in'])
    assert.deepEqual(f.proposals, [])
    if (provider === 'qwen') assert.equal(f.socket.sent.filter((e) => e.type === 'response.create').length, 1)
  })

  test(`${provider} ignores an old renderer receipt while newer audio is queued in the same turn`, async (t) => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 })
    const f = await fixture(t, provider)
    await f.start()
    await f.chunk()
    const old = f.drain()
    await f.chunk()
    await f.done()
    assert.equal(f.player.playing, true)
    assert.equal(f.live.notifyPlaybackEnded(old), false, 'The earlier chunk does not own the new queue')
    assert.equal(f.live.speaking, true)
    assert.ok(Number.isInteger(f.chunks[0].playbackSeq))
    assert.ok(f.chunks[1].playbackSeq > f.chunks[0].playbackSeq)
    const current = f.drain()
    assert.equal(f.live.notifyPlaybackEnded({ playbackSeq: current.playbackSeq }), false)
    assert.equal(f.live.notifyPlaybackEnded({ ...current, sessionId: 'old-session' }), false)
    assert.equal(f.live.notifyPlaybackEnded({ ...current, turnId: 'old-turn' }), false)
    assert.equal(f.live.notifyPlaybackEnded(current), true)
    assert.equal(f.live.speaking, false)
    assert.equal(f.live.notifyPlaybackEnded(current), false)
  })

  test(`${provider} a later chunk retires a renderer receipt received before turnComplete`, async (t) => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 })
    const f = await fixture(t, provider)
    await f.start()
    await f.chunk()
    assert.equal(f.live.notifyPlaybackEnded(f.drain()), false)
    await f.chunk()
    await f.done()
    assert.equal(f.live.speaking, true)
    assert.equal(f.player.playing, true)
    assert.equal(f.live.notifyPlaybackEnded(f.drain()), true)
    assert.equal(f.live.speaking, false)
  })

  test(`${provider} disconnect stops playback even when the renderer never acknowledges`, async (t) => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 })
    const f = await fixture(t, provider)
    await f.start()
    await f.chunk()
    await f.done()
    t.mock.timers.tick(200)
    assert.equal(f.live.speaking, true)
    f.socket.emit('close')
    await tick()
    assert.equal(f.live.ready, false)
    assert.equal(f.live.speaking, false)
    assert.equal(f.player.playing, false)
    assert.deepEqual(f.stops, ['disconnected'])
    assert.equal(f.live.notifyPlaybackEnded(f.chunks[0]), false)
    assert.deepEqual(f.proposals, [])
  })

  test(`${provider} remembers the current renderer receipt before turnComplete`, async (t) => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 })
    const f = await fixture(t, provider)
    await f.start()
    await f.chunk()
    const receipt = f.drain()
    assert.equal(f.live.notifyPlaybackEnded(receipt), false, 'Generation is not complete yet')
    assert.equal(f.live.speaking, true)
    await f.done()
    assert.equal(f.live.speaking, false, 'Both generation and playback have completed')
  })
}

test('LiveSession without a renderer retains its bounded playback fallback', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 })
  const f = await fixture(t, 'gemini', { render: false })
  await f.chunk()
  await f.done()
  assert.equal(f.live.speaking, true)
  t.mock.timers.tick(200)
  assert.equal(f.live.speaking, false)
})
