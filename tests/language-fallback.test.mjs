import { test } from 'node:test'
import assert from 'node:assert/strict'
import { policyModeLabel } from '../ui/app-policy.mjs'
import { capsuleStrings } from '../ui/capsule.mjs'
import { stateLabels } from '../ui/companion.mjs'
import { mountQuickActionsCapsule } from '../ui/quick-actions.mjs'

// Only the toolbar chrome: the starter actions themselves are still Chinese.
function quickActionsText(language) {
  const element = () => ({
    children: [],
    dataset: {},
    attributes: {},
    setAttribute(name, value) {
      this.attributes[name] = value
    },
    append(child) {
      this.children.push(child)
    },
    replaceChildren() {
      this.children = []
    },
  })
  const root = { ...element(), ownerDocument: { getElementById: () => null, createElement: element } }
  mountQuickActionsCapsule(root, { onOpenManager() {} }).update({ language })
  const bar = root.children[0]
  return [bar.attributes['aria-label'], ...bar.children.map((child) => child.textContent)].join(' ')
}

const surfaces = (language) =>
  JSON.stringify([
    capsuleStrings(language),
    stateLabels(language),
    quickActionsText(language),
    ['allow', 'observe-only', 'exclude'].map((mode) => policyModeLabel(mode, language)),
  ])

for (const language of ['en', 'es-419', 'pt', 'pt-BR']) {
  test(`no Chinese interface text in ${language}`, () => {
    assert.deepEqual(surfaces(language).match(/\p{Script=Han}+/gu), null)
  })
}

test('English shows runtime errors and fallback messages without Chinese', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { language: 'en-US' } })
  const { t } = await import(`../ui/language.mjs?fallback-test=${Math.random()}`)
  if (previous) Object.defineProperty(globalThis, 'navigator', previous)
  else delete globalThis.navigator
  assert.equal(t('「城市」超出长度限制（最多 200 字）'), '“城市” is too long (up to 200 characters).')
  // The value is not a known field name, so the more specific pattern below it applies.
  assert.equal(t('默认值“城市”包含非法控制字符'), 'The default value for “城市” contains control characters. Remove them.')
  assert.equal(t('TypeSafe Jev 请求失败 (HTTP 503)'), 'TypeSafe Jev request failed (HTTP 503). Try again later.')
  assert.equal(
    t('未开启“允许在本地读取控件”，无法使用控件编号。可用本地命令：向下滚动、向上滚动、圈出 500,500、按键或输入文字。'),
    '“Allow reading controls locally” is off, so control numbers are unavailable. Local commands still work: "scroll down", "scroll up", "circle 500,500", pressing keys or typing text.',
  )
  for (const message of ['DeepSeek 请求超时', '当前应用受隐私策略限制，已阻止操作', '请重新检查更新'])
    assert.doesNotMatch(t(message), /\p{Script=Han}/u, message)
})

test('Chinese keeps its own text', () => {
  for (const text of [
    capsuleStrings('zh-CN').idle,
    stateLabels('zh').states.idle,
    quickActionsText('zh'),
    policyModeLabel('allow', 'zh'),
  ])
    assert.match(text, /\p{Script=Han}/u)
})

test('canvas, workflow, live voice and document setup errors are localized', async () => {
  for (const language of ['en', 'es', 'pt']) {
    Object.defineProperty(globalThis, 'navigator', { value: { language }, configurable: true })
    const { t } = await import(`../ui/language.mjs?errors=${language}`)
    for (const message of [
      '位置没有可操作的控件，请重试', '无法复核所选控件，请重新运行工作流。',
      '画面或任务已变化，请重新下令', 'Qwen Live 连接已断开',
      '安装和离线导入文档工具均需 Python 3.10+，请先安装后重试',
    ]) assert.doesNotMatch(t(message), /\p{Script=Han}/u)
  }
})
