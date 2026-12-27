import test from 'node:test'
import assert from 'node:assert/strict'
import { bindInsertion } from '../desktop/ax-macos.mjs'
import { dictionary } from '../desktop/dictation.mjs'
import { PttSession } from '../desktop/ptt.mjs'
import { createGlobalPttController } from '../desktop/global-ptt.mjs'

function setup() {
  const env = { pid: 42, focus: 3, cursor: 2, selected: 0, subrole: 'AXStandardTextField', writes: [] }
  const api = {
    isTrusted: () => true,
    createApplication: () => 1,
    setTimeout() {},
    close() {},
    release() {},
    equal: (a, b) => a === b,
    copyAttribute(_, name) {
      if (name === 'AXSelectedText' && env.original) return { err: 0, kind: 'string', value: env.original }
      const attr = {
        AXFocusedUIElement: { kind: 'element', ref: env.focus },
        AXRole: { kind: 'string', value: 'AXTextField' },
        AXSubrole: { kind: 'string', value: env.subrole },
        AXHidden: { kind: 'boolean', value: false },
        AXEnabled: { kind: 'boolean', value: true },
        AXPosition: { kind: 'point', x: 20, y: 30 },
        AXSize: { kind: 'size', width: 180, height: 25 },
        AXSelectedTextRange: { kind: 'range', location: env.cursor, length: env.selected },
      }[name]
      assert.ok(attr, 'unexpected read: ' + name)
      return { err: 0, ...attr }
    },
    insertAtSelection: (ref, text) => env.writes.push([ref, text]) > 0,
  }
  env.bind = () =>
    bindInsertion(() => ({ pid: env.pid, area: { x: 0, y: 0, width: 300, height: 200 }, panel: env.panel }), api)
  env.bindSelection = () =>
    bindInsertion(() => ({ pid: env.pid, area: { x: 0, y: 0, width: 400, height: 300 } }), api, true)
  return env
}

test('replacement rechecks exact original and range, even inside the same field', () => {
  const env = setup()
  env.selected = 3
  env.original = 'old'
  const field = env.bindSelection()
  assert.equal(field.original, 'old')
  env.original = 'new'
  assert.equal(field.insert('overwrite'), false)
  env.original = 'old'
  env.cursor++
  assert.equal(field.insert('overwrite'), false)
  assert.deepEqual(env.writes, [])
  field.close()
})

test('literal PTT bypasses command interpretation and performs one non-cascading local edit', async () => {
  const env = setup()
  const field = env.bind()
  const words = dictionary([
    ['open', 'bad'],
    ['open sky dive', 'Open Skydive'],
    ['Open Skydive', 'other'],
    ['c++', 'C++'],
  ])
  assert.equal(words('Open Sky Dive c++'), 'Open Skydive C++')
  for (const text of ['点击发送', 'stop', 'run workflow export']) {
    const ptt = new PttSession({ onCommit: assert.fail, onPartial: assert.fail })
    ptt.begin(1, null, (text) => field.insert(words(text)))
    ptt.onTranscript(text, true)
    assert.deepEqual(await ptt.commit(1), { committed: true })
  }
  assert.deepEqual(env.writes, [
    [3, '点击发送'],
    [3, 'stop'],
    [3, 'run workflow export'],
  ])
  field.close()
  assert.equal(field.current(), false)
})
test('dictionary matches Latin terms at word edges', () => {
  const words = dictionary([
    ['ai', 'AI'],
    ['čaj', 'tea'],
    ['až', 'later'],
  ])
  assert.equal(words('said the main email about ai'), 'said the main email about AI')
  assert.equal(words('用ai写，ài 和 žai'), '用AI写，ài 和 žai')
  assert.equal(words('ČAJ čajový, až vážně'), 'tea čajový, later vážně')
  assert.equal(words('a\u0301ai ai\u0301'), 'a\u0301ai ai\u0301')
})

test('dictionary matches alongside other scripts and numbers', () => {
  const words = dictionary([
    ['ai', 'AI'],
    ['গিট', 'Git'],
    ['ギットハブ', 'GitHub'],
    ['깃허브', 'GitHub'],
    ['gpt', 'GPT'],
    ['v', 'V'],
    ['iphone', 'iPhone'],
  ])
  assert.equal(words('aiを使う、ギットハブに、깃허브에、গিটে'), 'AIを使う、GitHubに、GitHub에、Gitে')
  assert.equal(words('gpt4 v2 iphone16 2ai aiⅢ'), 'GPT4 V2 iPhone16 2AI AIⅢ')
  assert.equal(words('ai゙'), 'AI゙')
})

test('dictionary preserves literal punctuation, Chinese phrases and replacement priority', () => {
  const words = dictionary([
    ['open', 'short'],
    ['open sky dive', 'Open Skydive'],
    ['sky dive now', 'overlap'],
    ['Open Skydive', 'cascade'],
    ['c++', 'C++'],
    ['听写', '語音'],
    ['用ai', '用 AI'],
  ])
  assert.equal(words('Open Sky Dive now; open sky diver'), 'Open Skydive now; short sky diver')
  assert.equal(words('learn c++17; abc++'), 'learn C++17; abc++')
  assert.equal(words('用听写写字，用ai写字'), '用語音写字，用 AI写字')
})

test('refuse switched fields, caret moves, selected ranges, secure or covered inputs', () => {
  for (const change of [
    { pid: 44 },
    { focus: 4 },
    { cursor: 5 },
    { selected: 2 },
    { subrole: 'AXSecureTextField' },
    { panel: { x: 20, y: 30, width: 100, height: 40 } },
  ]) {
    const env = setup()
    const field = env.bind()
    Object.assign(env, change)
    assert.equal(field.insert('hello'), false)
    assert.deepEqual(env.writes, [])
    field.close()
  }
})
test('cancel, late decode and incomplete speech cannot deliver a literal or an action', async () => {
  const ptt = new PttSession({ onCommit: assert.fail })
  ptt.begin(1, null, assert.fail)
  ptt.onTranscript('click', true)
  assert.equal((await ptt.commit(1, { drain: async () => false })).committed, false)
  ptt.begin(2, null, assert.fail)
  ptt.cancel()
  assert.equal(ptt.onTranscript('hello', true), false)
  assert.equal((await ptt.commit(2)).committed, false)
})
test('the separate chord is polled without enabling the command shortcut', async () => {
  let poll, held
  const ctrl = createGlobalPttController({
    platform: 'darwin',
    enabled: false,
    createReader: () => ({
      checkChord(keys) {
        held = keys.key
        return { held: true }
      },
    }),
    onStart: (_, opts) => opts.dictation,
    setTimer: (fn, ms) => {
      if (ms < 100) poll = fn
      return 1
    },
    clearTimer() {},
  })
  assert.equal((await ctrl.trigger()).reason, 'disabled')
  assert.equal((await ctrl.trigger('Control+Alt+V')).started, true)
  poll()
  assert.equal(held, 'V')
  await ctrl.cancel()
  assert.equal((await ctrl.trigger()).reason, 'disabled')
})

test('literal dictation keeps sentence and number boundaries across ASR segments', async () => {
  for (const [segments, expected] of [
    [['Bom dia.', 'Tudo bem?'], 'Bom dia. Tudo bem?'],
    [['Olá', ',', 'mundo!'], 'Olá, mundo!'],
    [['Wait!', '2027 already?'], 'Wait! 2027 already?'],
    [['Mr.', 'Smith'], 'Mr. Smith'],
    [['U.', 'S.', 'office'], 'U.S. office'],
    [['U.', 'S.A. office'], 'U.S.A. office'],
    [['U.S.', 'A. office'], 'U.S.A. office'],
    [['The U.', 'S.A., he said'], 'The U.S.A., he said'],
    [['In “U.', 'S.A.”'], 'In “U.S.A.”'],
    [['U.', 'S. company'], 'U.S. company'],
    [['I.', 'Am here'], 'I. Am here'],
    [['Backup to https://docs.', 'example.com'], 'Backup to https://docs.example.com'],
    [['www.', 'example.com'], 'www.example.com'],
    [['See https://example.', 'com for details'], 'See https://example.com for details'],
    [['Visit https://example.com.', 'Thanks for reading'], 'Visit https://example.com. Thanks for reading'],
    [['Open https://docs.example.', 'com/help'], 'Open https://docs.example.com/help'],
    [['http://localhost:', '3000/api'], 'http://localhost:3000/api'],
    [['https://example.com:', '8443'], 'https://example.com:8443'],
    [['Open “http://localhost:', '3000”'], 'Open “http://localhost:3000”'],
    [['The limit is:', '3000 requests'], 'The limit is: 3000 requests'],
    [['Visit https://example.com:', 'Then continue'], 'Visit https://example.com: Then continue'],
    [['Use https://example.com/path:', '3000 samples'], 'Use https://example.com/path: 3000 samples'],
    [['See “https://example.', 'com/help”'], 'See “https://example.com/help”'],
    [['See "https://example.', 'com"'], 'See "https://example.com"'],
    [['See «https://example.', 'com»'], 'See «https://example.com»'],
    [['Open “https://example.', 'COM”'], 'Open “https://example.COM”'],
    [['Open https://example.', 'com:8080/api'], 'Open https://example.com:8080/api'],
    [['Open https://example.', 'com, then wait'], 'Open https://example.com, then wait'],
    [['Open (https://example.', 'com/help)'], 'Open (https://example.com/help)'],
    [['Send “first.', 'last@example.com”'], 'Send “first.last@example.com”'],
    [['Email user@docs.', 'example.com'], 'Email user@docs.example.com'],
    [['Send to a.', 'b@example.com'], 'Send to a.b@example.com'],
    [['first.', 'last@example.com'], 'first.last@example.com'],
    [['Hello!', 'contact@example.com'], 'Hello! contact@example.com'],
    [['Visit https://example.com.', 'Thanks!'], 'Visit https://example.com. Thanks!'],
    [['“Hello!”', 'Next'], '“Hello!” Next'],
    [['हैलो।', 'दुनिया'], 'हैलो। दुनिया'],
    [['বাংলা।', 'ভাষা'], 'বাংলা। ভাষা'],
    [['3.', '14'], '3.14'],
    [['R$ 1,', '50'], 'R$ 1,50'],
    [['12:', '30'], '12:30'],
    [['Hello', ', world'], 'Hello, world'],
    [['你好。', '世界'], '你好。世界'],
    [['你好。', 'Open Skydive'], '你好。Open Skydive'],
  ]) {
    const ptt = new PttSession()
    let inserted
    ptt.begin(1, null, text => { inserted = text; return true })
    for (const segment of segments) ptt.onTranscript(segment, true)
    assert.equal(ptt.previewText(), expected, JSON.stringify(segments))
    assert.deepEqual(await ptt.commit(1), { committed: true })
    assert.equal(inserted, expected)
  }
})
