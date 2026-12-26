import test from 'node:test'
import assert from 'node:assert/strict'
import { shellText, standardTerm, termHints, termPairs } from '../src/terms.mjs'
import { requestText } from '../desktop/vision.mjs'
import { defaults } from '../src/session.mjs'

test('standardTerm maps a colloquial Windows app name and leaves real names alone', () => {
  assert.equal(standardTerm('画板', 'win32'), '画图')
  assert.equal(standardTerm(' 黑窗口 ', 'win32'), '命令提示符')
  assert.equal(standardTerm('我的电脑', 'win32'), '此电脑')
  assert.equal(standardTerm('画图', 'win32'), undefined)
  assert.equal(standardTerm('不存在的东西', 'win32'), undefined)
})

test('termHints surfaces colloquial words present in the goal, with notes', () => {
  const hints = termHints('打开画板，在黑窗口里看 ipconfig', 'win32')
  assert.ok(hints.some((h) => h.startsWith('画图')))
  assert.ok(hints.some((h) => h.startsWith('命令提示符')))
  assert.match(hints.find((h) => h.startsWith('画图')), /mspaint/)
})

test('termHints is suppressed when the goal already uses the standard name', () => {
  assert.deepEqual(termHints('打开画图', 'win32'), [])
  assert.deepEqual(termHints(''), [])
})

test('termHints is a no-op off Windows and capped to stay cheap', () => {
  assert.deepEqual(termHints('打开画板', 'darwin'), [])
  assert.deepEqual(termHints('打开画板', 'linux'), [])
  assert.equal(termHints('画板 便签 邮箱 壁纸 计划任务 黑窗口', 'win32').length, 4)
})

test('shellText rewrites only whole colloquial names landing on the Start/search host', () => {
  assert.equal(shellText('画板', 'SearchHost.exe', 'win32'), '画图')
  assert.equal(shellText('便签', 'startmenuexperiencehost.exe', 'win32'), '便笺')
  assert.equal(shellText('画板怎么打开', 'SearchHost.exe', 'win32'), undefined)
  assert.equal(shellText('画图', 'SearchHost.exe', 'win32'), undefined)
  assert.equal(shellText('画板', 'chrome.exe', 'win32'), undefined)
  assert.equal(shellText('画板', 'SearchHost.exe', 'darwin'), undefined)
})

test('termPairs gives compact colloquial-to-standard pairs for fast paths', () => {
  assert.deepEqual(termPairs('打开画板', 'win32'), ['画板→画图'])
  assert.deepEqual(termPairs('打开画图', 'win32'), [])
})

test('requestText injects termHints for the normal planner only, never reviewers or goal checks', () => {
  const base = { config: defaults, history: [], memory: [], rounds: 1 }
  const winOnly = process.platform === 'win32'
  const normal = JSON.parse(requestText({ ...base, goal: '打开画板' }))
  assert.equal(Array.isArray(normal.termHints), winOnly)
  if (winOnly) assert.ok(normal.termHints.some((h) => h.startsWith('画图')))

  const reviewer = JSON.parse(requestText({ ...base, goal: '打开画板', reviewing: true }))
  assert.equal(reviewer.termHints, undefined)
  const goalCheck = JSON.parse(requestText({ ...base, goal: '打开画板', verifyingGoal: true }))
  assert.equal(goalCheck.termHints, undefined)
  const walk = JSON.parse(requestText({ ...base, goal: '打开画板', walkthrough: {} }))
  assert.equal(walk.termHints, undefined)
})
