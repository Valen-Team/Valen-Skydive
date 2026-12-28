import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { mountMicStatus } from '../ui/media.mjs'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n')
function source(text, pattern) {
  const match = text.match(pattern)
  assert.ok(match, String(pattern))
  return match[0]
}
const app = read('../ui/app.mjs')
const main = read('../desktop/main.mjs')
const uiSource = ['bindMicStatus', 'listen', 'endListening']
  .map((name) => source(app, new RegExp('^(?:async )?function ' + name + '\\([\\s\\S]*?^\\}', 'm')))
  .join('\n')
const micHandler = source(main, /^    async mic\(data\) \{[\s\S]*?^    \}/m)

function element(doc) {
  const events = {}
  return {
    ownerDocument: doc, children: [], dataset: {}, hidden: false,
    append(...nodes) { this.children.push(...nodes) }, setAttribute() {}, removeEventListener() {},
    addEventListener(name, fn) { events[name] = fn }, click() { events.click?.() },
  }
}

function fixture({ pttState = 'idle' } = {}) {
  const doc = { createElement: () => element(doc) }
  const elements = { micStatusHost: element(doc), launch: { hidden: true }, mic: {}, home: {}, micDevice: {} }
  const native = [], opened = [], errors = []
  const host = vm.createContext({
    mic: true, ptt: { isActive: () => false },
    stopMic(reason, options) { native.push(['stop', options?.mute === true]); host.mic = false; ui.endListening() },
    async startMic(studio) { native.push(['start', studio]); host.mic = true; return 16000 },
  })
  const handler = vm.runInContext('({' + micHandler + '})', host)
  const ui = vm.createContext({
    settingsOpen: false, globalPttState: 'idle', pttState, native: true, en: true, micOn: true, voiceReady: true,
    retryHint: '', micStatusUi: null, micDeviceId: 'chosen', cfg: {}, studio: { active: false }, caps: { voice: true },
    $: (id) => elements[id], mountMicStatus, t: (s) => s, report: (error) => errors.push(error),
    saveMicDeviceId() {}, refresh() {}, refreshMicDevices() {}, endMic() {}, clearVoiceHints() {},
    openMic: async (rate, options) => { opened.push(options.deviceId); return true },
    call: async (op, data) => { await null; return handler[op](data) },
  })
  vm.runInContext(uiSource + '\nbindMicStatus()', ui)
  const buttons = elements.micStatusHost.children[0].children[2].children
  return { ui, host, native, opened, errors, click: (label) => buttons.find((b) => b.textContent === label).click() }
}
const flush = () => new Promise(setImmediate)

test('Reconnect and Use default mic reopen a stuck microphone in one click', async () => {
  for (const [label, device] of [['Reconnect', 'chosen'], ['Use default mic', '']]) {
    const f = fixture()
    f.click(label)
    await flush()
    assert.deepEqual(f.errors, [])
    // Muting first keeps a task that already has its whole spoken command.
    assert.deepEqual(f.native, [['stop', true], ['start', false]])
    assert.deepEqual(f.opened, [device])
    assert.equal(f.ui.micOn, true)
  }
})

test('a second click while the microphone reopens is ignored', async () => {
  const f = fixture()
  const device = Promise.withResolvers()
  f.ui.openMic = (rate, options) => { f.opened.push(options.deviceId); return device.promise }
  f.click('Reconnect')
  f.click('Reconnect')
  await flush()
  f.click('Reconnect')
  device.resolve(true)
  await flush()
  assert.deepEqual(f.native, [['stop', true], ['start', false]])
  assert.deepEqual(f.opened, ['chosen'])
})

test('a device that cannot reopen is closed without cancelling the running task', async () => {
  const f = fixture()
  f.ui.openMic = async () => { throw Object.assign(Error('Device busy'), { name: 'NotReadableError' }) }
  f.click('Reconnect')
  await flush()
  assert.deepEqual(f.native, [['stop', true], ['start', false], ['stop', true]])
  assert.equal(f.errors.length, 1)
  assert.equal(f.ui.micOn, false)
})

test('Reconnect also starts a microphone that was already closed', async () => {
  const f = fixture()
  f.host.mic = f.ui.micOn = false
  f.click('Reconnect')
  await flush()
  assert.deepEqual(f.native, [['start', false]])
  assert.deepEqual(f.opened, ['chosen'])
})

test('Stop still only stops, and Reconnect leaves an active hold-to-talk alone', async () => {
  const stopped = fixture()
  stopped.click('Stop')
  await flush()
  assert.deepEqual(stopped.native, [['stop', true]])
  assert.deepEqual(stopped.opened, [])
  const held = fixture({ pttState: 'recording' })
  held.click('Reconnect')
  await flush()
  assert.deepEqual(held.native, [])
})
