import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { setImmediate as tick } from 'node:timers/promises'
import { OpenAiRealtimeSession } from '../desktop/openai-realtime.mjs'
import { LiveSession } from '../desktop/live/session.mjs'
import { QwenRealtime } from '../desktop/live/providers/qwen.mjs'
import { LIVE_TOOL_NAME } from '../desktop/live/tools.mjs'
import { LiveAudioPlayer } from '../ui/live-audio.mjs'
import { AudioCoordinator } from '../desktop/duplex.mjs'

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

// Exercise the actual main/renderer IPC cases without importing Electron or
// opening a device. The native coordinator and PCM queue stay real.
const mainSource = readFileSync(new URL('../desktop/main.mjs', import.meta.url), 'utf8')
const sharedStart = mainSource.indexOf('const live = (sharedLive = new LiveSession(')
const handlersStart = mainSource.indexOf('onAudioChunk(chunk) {', sharedStart)
const handlersEnd = mainSource.indexOf('onTranscript(entry) {', handlersStart)
const sharedPlaybackHandlers = new Function('audio', 'send', 'live',
  'const sharedLive = live; return {' + mainSource.slice(handlersStart, handlersEnd) + '}')
const openaiStart = mainSource.indexOf('const live = (openaiRealtime = new OpenAiRealtimeSession(')
const openaiHandlersStart = mainSource.indexOf('onAudioChunk(chunk) {', openaiStart)
const openaiHandlersEnd = mainSource.indexOf('onTranscript(entry) {', openaiHandlersStart)
const openaiPlaybackHandlers = new Function('audio', 'send', 'live', 'request',
  'const openaiRealtime = live; return {' + mainSource.slice(openaiHandlersStart, openaiHandlersEnd) + '}')
const appSource = readFileSync(new URL('../ui/app.mjs', import.meta.url), 'utf8')
const uiStart = appSource.indexOf("case 'liveState':")
const uiEnd = appSource.indexOf("case 'liveTranscript':", uiStart)
const dispatchPlayback = new Function('event', 'data', 'liveState', 'liveAudio', 'blockedAudioTurn', 'call',
  'const sanitizeLivePaused = (x) => x, refreshLive = () => {}, report = (err) => { throw err };' +
  'switch (event) {' + appSource.slice(uiStart, uiEnd) + '} return { liveState, blockedAudioTurn };')


async function fixture(t, provider, { render = true, coordinated = false, propose } = {}) {
  const receipts = [], chunks = [], stops = [], proposals = []
  const audio = new AudioCoordinator()
  let playbackHandlers, liveState = {}, blockedAudioTurn = ''
  const player = new LiveAudioPlayer(FakeAudioContext, { onIdle: (receipt) => receipts.push(receipt) })
  const protocol = provider === 'qwen'
    ? new QwenRealtime({ inputMode: 'microphone', audioOutput: true, voice: 'fixture' }, () => assert.fail('Unexpected capture'))
    : undefined
  const send = (event, data) => {
    if (event === 'liveAudioStop') stops.push(data.reason)
    const result = dispatchPlayback(event, data, liveState, player, blockedAudioTurn, async (method, receipt) => {
      assert.equal(method, 'livePlaybackEnded')
      receipts.push(receipt)
      live.notifyPlaybackEnded(receipt)
    })
    ;({ liveState, blockedAudioTurn } = result)
  }
  const live = new LiveSession({ apiKey: 'test-only', Socket: FakeSocket, protocol, tagFrame: (image) => ({ image, scaleY: 1 }) }, {
    ...(render && { onAudioChunk(chunk) {
      chunks.push(chunk)
      if (coordinated) playbackHandlers.onAudioChunk(chunk)
      else assert.equal(player.enqueue(chunk), true)
    } }),
    onState(status) { if (coordinated) send('liveState', status) },
    onStopAudio(reason) {
      if (coordinated) playbackHandlers.onStopAudio(reason)
      else { stops.push(reason); player.stop() }
    },
    onProposeActions(entry) {
      proposals.push(entry)
      if (propose) return propose(entry)
      assert.fail('Unexpected proposal')
    },
  })
  if (coordinated) playbackHandlers = sharedPlaybackHandlers(audio, send, live)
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
  return { live, socket, player, chunks, stops, proposals, start, chunk, done, drain, audio, receipts }
}

for (const provider of ['gemini', 'qwen']) {
  test(`${provider} an explicit output stop after turnComplete retires only that playback`, async (t) => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 })
    const f = await fixture(t, provider, { coordinated: true })
    await f.start()
    await f.chunk()
    await f.done()
    const old = f.chunks[0]
    assert.equal(f.audio.stopOutput('window-hide'), true)
    assert.equal(f.player.playing, false)
    assert.equal(f.audio.outputOwner, null)
    t.mock.timers.tick(200)
    assert.equal(f.live.speaking, false, 'Explicit stop retires the finished playback')
    assert.equal(f.receipts.length, 0, 'No natural drain was forged')
    assert.equal(f.live.notifyPlaybackEnded(old), false)
    assert.deepEqual(f.stops, ['window-hide'])
    assert.deepEqual(f.proposals, [])
  })

  test(`${provider} output stop after turnComplete does not block the next turn`, async (t) => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 })
    const f = await fixture(t, provider, { coordinated: true })
    await f.start()
    await f.chunk()
    await f.done()
    f.audio.stopOutput('window-minimize')
    await f.start()
    await f.chunk()
    assert.equal(f.player.playing, true, 'The next turn must not be mistaken for the stopped one')
    await f.done()
    assert.equal(f.live.notifyPlaybackEnded(f.drain()), true)
    assert.deepEqual(f.proposals, [])
  })

  test(`${provider} output stop during generation discards only the rest of that audio turn`, async (t) => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 })
    const f = await fixture(t, provider, { coordinated: true })
    await f.start()
    await f.chunk()
    assert.equal(f.audio.stopOutput('review'), true)
    assert.equal(f.live.speaking, true, 'Generation can still be interrupted')
    assert.equal(f.player.playing, false)
    await f.chunk()
    assert.equal(f.audio.outputOwner, null, 'Do not claim an audio queue the renderer will discard')
    assert.equal(f.player.playing, false)
    await f.done()
    assert.equal(f.live.speaking, false)
    assert.equal(f.receipts.length, 0)
    assert.deepEqual(f.proposals, [])
  })

  test(`${provider} stopping output during generation still permits user barge-in`, async (t) => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 })
    const f = await fixture(t, provider, { coordinated: true })
    await f.start()
    await f.chunk()
    f.audio.stopOutput('ui-stop')
    const turn = f.live.turnId
    f.live.pushAudio(voiced())
    assert.notEqual(f.live.turnId, turn)
    assert.equal(f.live.speaking, false)
    assert.equal(f.audio.outputOwner, null)
    assert.deepEqual(f.stops, ['ui-stop', 'barge_in'])
    assert.deepEqual(f.proposals, [])
  })

  test(`${provider} a stale coordinator stop cannot cancel newer playback`, async (t) => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 })
    const f = await fixture(t, provider, { coordinated: true })
    await f.start()
    await f.chunk()
    const old = f.audio.outputOwner
    await f.chunk()
    assert.equal(old.stop('obsolete'), false)
    assert.equal(f.player.playing, true)
    assert.equal(f.live.speaking, true)
    f.live.interrupt('cancelled')
    assert.equal(f.player.playing, false)
    assert.equal(f.live.speaking, false)
    assert.equal(f.audio.outputOwner, null)
    assert.deepEqual(f.stops, ['cancelled'])
    assert.deepEqual(f.proposals, [])
  })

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

test('stopping shared playback for review cannot approve or cancel the pending proposal', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 })
  const held = Promise.withResolvers()
  const f = await fixture(t, 'gemini', { coordinated: true, propose: () => held.promise })
  f.live.setScreenSharing(true)
  f.live.sendFrame('data:image/jpeg;base64,' + Buffer.from('synthetic-frame').toString('base64'), { force: true })
  await f.socket.deliver({ serverContent: { inputTranscription: { text: 'Click Apply.', finished: true } } })
  await f.chunk()
  await f.socket.deliver({ toolCall: { functionCalls: [{
    id: 'pending-review', name: LIVE_TOOL_NAME,
    args: { frameId: f.live.frameContext?.frameId, goal: 'Click Apply', actions: [{ name: 'click', x: 500, y: 500 }] },
  }] } })
  assert.equal(f.proposals.length, 1)
  const pending = f.proposals[0]
  assert.equal(f.live.isCallCurrent(pending), true)
  f.audio.stopOutput('review')
  assert.equal(f.live.isCallCurrent(pending), true, 'Audio stop is not a review decision')
  assert.equal(pending.abortController.signal.aborted, false)
  assert.deepEqual(pending.executedActions, [])
  assert.ok(!f.socket.sent.some((msg) => msg.toolResponse?.functionResponses?.some((r) => r.id === pending.callId)))
  f.live.interrupt('escape')
  assert.equal(f.live.isCallCurrent(pending), false)
  assert.equal(pending.abortController.signal.aborted, true)
  held.resolve({ status: 'rejected', reason: 'fixture', executed: false })
  await tick()
  const results = f.socket.sent.flatMap((msg) => msg.toolResponse?.functionResponses ?? []).filter((r) => r.id === pending.callId)
  assert.equal(results.length, 1)
  assert.equal(results[0].response.status, 'cancelled')
  assert.equal(results[0].response.executed, false)
})

test('LiveSession without a renderer retains its bounded playback fallback', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 })
  const f = await fixture(t, 'gemini', { render: false })
  await f.chunk()
  await f.done()
  assert.equal(f.live.speaking, true)
  t.mock.timers.tick(200)
  assert.equal(f.live.speaking, false)
})

for (const when of [
  'during generation', 'after generation', 'before server cancellation',
  'after server cancellation', 'before barge-in',
  'drain before server cancellation', 'drain after server cancellation',
]) {
  test(`openai output stop ${when} retires the queue without blocking the next turn`, async (t) => {
    const audio = new AudioCoordinator()
    const chunks = [], receipts = []
    const player = new LiveAudioPlayer(FakeAudioContext, { onIdle: receipt => receipts.push(receipt) })
    let liveState = {}, blockedAudioTurn = '', handlers
    const send = (event, data) => {
      ;({ liveState, blockedAudioTurn } = dispatchPlayback(event, data, liveState, player, blockedAudioTurn,
        () => assert.fail('Unexpected fallback receipt')))
    }
    const live = new OpenAiRealtimeSession({ apiKey: 'test-only', Socket: FakeSocket }, {
      onState: status => send('liveState', status),
      onAudioChunk(chunk) { chunks.push(chunk); handlers.onAudioChunk(chunk) },
      onStopAudio: (...args) => handlers.onStopAudio(...args),
    })
    handlers = openaiPlaybackHandlers(audio, send, live, async (method, playback) => {
      assert.equal(method, 'stopLiveAudio')
      return player.stopPlayback(playback)
    })
    t.after(() => { live.close(); player.close() })
    const ready = live.connect()
    const socket = live.socket
    socket.emit('open')
    await socket.deliver({ type: 'session.updated' })
    await ready
    const start = id => socket.deliver({ type: 'response.created', response: { id } })
    const chunk = id => socket.deliver({ type: 'response.output_audio.delta', response_id: id, item_id: id, delta: pcm })
    const done = id => socket.deliver({ type: 'response.done', response: { id, status: 'completed', output: [] } })
    const cancel = () => socket.deliver({ type: 'response.cancelled', response_id: 'a' })
    const naturalDrain = () => {
      for (const source of player.context.sources) source.onended?.()
      return live.notifyPlaybackEnded(receipts.at(-1))
    }

    await start('a')
    await chunk('a')
    const stale = audio.outputOwner
    await chunk('a')
    assert.equal(player.playing, true)
    if (when.startsWith('drain')) {
      if (when === 'drain before server cancellation') {
        assert.equal(naturalDrain(), false, 'Still generating')
        await cancel()
      } else {
        await cancel()
        assert.equal(live.speaking, true, 'Cancelled generation can have a queued tail')
        assert.equal(naturalDrain(), true)
      }
      assert.equal(receipts.length, 1)
    } else {
      if (when === 'after generation') await done('a')
      if (when === 'after server cancellation') await cancel()
      assert.equal(audio.stopOutput('review'), true)
      assert.equal(player.playing, false)
      assert.equal(audio.outputOwner, null)
      if (when !== 'after generation' && when !== 'after server cancellation') {
        assert.equal(live.responseActive, true)
        assert.equal(live.speaking, true, 'Generation remains interruptible')
        assert.equal(live.notifyPlaybackEnded(chunks.at(-1)), false)
        await chunk('a')
        assert.equal(audio.outputOwner, null, 'Late audio must not reclaim the output')
        if (when === 'before server cancellation') await cancel()
        else if (when === 'before barge-in') await socket.deliver({ type: 'input_audio_buffer.speech_started', item_id: 'user' })
        else await done('a')
      }
      assert.deepEqual(receipts, [], 'Stopping a queue is not a natural drain')
    }
    assert.equal(live.speaking, false)
    await start('b')
    await chunk('b')
    assert.equal(player.playing, true)
    assert.equal(stale.stop('obsolete'), false)
    const current = chunks.at(-1)
    for (const staleReceipt of [{ ...current, sessionId: 'old' }, { ...current, turnId: 'old' }, { ...current, playbackSeq: 0 }]) {
      assert.equal(live.notifyPlaybackStopped(staleReceipt), false)
    }
    const count = chunks.length
    await cancel()
    assert.equal(live.responseActive, true, 'An obsolete cancellation cannot stop the next response')
    assert.equal(live.speaking, true)
    await chunk('a')
    assert.equal(chunks.length, count, 'Late audio must not be attributed to a different response')
    assert.equal(live.notifyPlaybackEnded(chunks[0]), false)
    await done('b')
    player.context.sources.at(-1).onended()
    assert.equal(live.notifyPlaybackEnded(receipts.at(-1)), true)
    assert.equal(live.speaking, false)
  })
}
