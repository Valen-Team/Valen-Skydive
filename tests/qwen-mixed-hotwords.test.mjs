import assert from 'node:assert/strict'
import test from 'node:test'
import { Qwen3Speech } from '../desktop/speech.mjs'

test('Qwen mixed hotwords scan every candidate position and preserve unmatched text and repeats', () => {
  const recognized = [], finals = []
  class Vad { acceptWaveform(samples) { this.samples = samples } isEmpty() { return !this.samples } front() { return { samples: this.samples } } pop() { this.samples = null } }
  class Recognizer { createStream() { return { setOption() {}, acceptWaveform() {} } } decode() {} getResult() { return { text: recognized.shift() } } }
  const qwen = new Qwen3Speech('fixture', (text, final) => { assert.ok(final); finals.push(text) }, 'normal', {
    files: {}, sherpa: { Vad, OfflineRecognizer: Recognizer }, language: 'zh', hotwords: '京me, 北京me',
  })
  for (const [input, expected] of [
    ['打开京米看看', '打开京me看看'],
    ['请打开京米看看', '请打开京me看看'],
    ['开京米', '开京me'],
    ['甲乙丙丁戊京米', '甲乙丙丁戊京me'],
    ['北京米! 京米', '北京me! 京me'],
    ['取消', '取消'],
    ['请打开京米再开京末', '请打开京me再开京me'],
    ['精密仪器', '精密仪器'],
    ['请打开北京米看看', '请打开北京me看看'],
    ['京米京米', '京me京me'],
    ['打开京me', '打开京me'],
  ]) {
    recognized.push(input)
    qwen.push(new Float32Array(3200).fill(0.02))
    assert.equal(finals.at(-1), expected, input)
  }
})
