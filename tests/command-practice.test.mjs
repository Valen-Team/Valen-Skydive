import assert from 'node:assert/strict'
import test from 'node:test'
import { comparePhrases, inspectPhrase, practiceLimit } from '../src/command-practice.mjs'
import { practiceCopy } from '../ui/command-copy.mjs'
import { examples } from '../ui/command-examples.mjs'

test('local results preserve directions, keys, and multiple steps without carrying over the previous scroll', () => {
  const { left, right, comparison } = comparePhrases('scroll down 300', 'scroll left 300')
  assert.deepEqual(left.actions, [{ name: 'scroll', dy: 300 }])
  assert.deepEqual(right.actions, [{ name: 'scroll', dx: -300 }])
  assert.equal(comparison, 'differentActions')
  assert.deepEqual(inspectPhrase('a little more'), { route: 'planner' })
  assert.deepEqual(inspectPhrase('Find then type "Moon"').actions, [
    { name: 'key', key: 'primary+f' },
    { name: 'type', text: 'Moon' },
  ])
  assert.equal(comparePhrases('undo', 'deshacer').comparison, 'sameActions')
  assert.equal(comparePhrases('undo', 'redo').comparison, 'differentActions')
})

test('a calculation keeps the answer, invalid values and incomplete input do not reach a fallback', () => {
  assert.deepEqual(inspectPhrase('12 + 7').actions, [{ name: 'done', text: '12 + 7 = 19' }])
  for (const phrase of ['20 / 0', 'scroll up -25', 'a'.repeat(practiceLimit + 1)]) {
    assert.deepEqual(inspectPhrase(phrase), { route: 'invalid' })
  }
  for (const value of [null, {}, '  ', undefined]) {
    assert.deepEqual(inspectPhrase(value), { route: 'empty' })
    assert.equal(comparePhrases('12 + 7', value).comparison, 'incomplete')
  }
})

test('withdrawals take precedence, labels stay literal and conditions never become unconditional shortcuts', () => {
  for (const phrase of ['Não clique'.normalize('NFD'), 'Pare.', 'never mind', 'detente', '停一下']) {
    assert.deepEqual(inspectPhrase(phrase), { route: 'withdrawn' })
  }
  for (const phrase of ['Clique no botão Pare', 'scroll down if ready', 'scroll down then click Save']) {
    assert.deepEqual(inspectPhrase(phrase), { route: 'planner' })
  }
  assert.equal(comparePhrases('click Save', 'click Cancelled').comparison, 'sameRoute')
})

const lessonRoutes = {
  pt: [
    ['shortcut', 'shortcut', 'differentActions'],
    ['planner', 'withdrawn', 'differentRoutes'],
    ['withdrawn', 'planner', 'differentRoutes'],
    ['shortcut', 'planner', 'differentRoutes'],
    ['shortcut', 'invalid', 'differentRoutes'],
    ['withdrawn', 'withdrawn', 'sameRoute'],
  ],
  standard: [
    ['shortcut', 'shortcut', 'differentActions'],
    ['shortcut', 'planner', 'differentRoutes'],
    ['planner', 'withdrawn', 'differentRoutes'],
    ['shortcut', 'shortcut', 'sameActions'],
    ['shortcut', 'invalid', 'differentRoutes'],
    ['shortcut', 'shortcut', 'differentActions'],
  ],
}

for (const lang of ['pt', 'en', 'es', 'zh']) {
  test('practice examples use the actual desktop shortcut routes in ' + lang, () => {
    assert.deepEqual(Object.keys(practiceCopy[lang]).sort(), Object.keys(practiceCopy.en).sort())
    const routes = examples[lang].map(({ first, second, name, note }) => {
      assert.ok(name && note)
      const { left, right, comparison } = comparePhrases(first, second)
      return [left.route, right.route, comparison]
    })
    assert.deepEqual(routes, lessonRoutes[lang] ?? lessonRoutes.standard)
  })
}

test('an address path containing a stop word is distinct from a spoken withdrawal', () => {
  assert.equal(inspectPhrase('open https://example.org/stop').route, 'address')
  assert.equal(inspectPhrase('open https://example.org/stop, never mind').route, 'withdrawn')
})
