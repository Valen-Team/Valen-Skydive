import test from 'node:test'
import assert from 'node:assert/strict'
import { compareWorkflows } from '../ui/workflow-compare-plan.mjs'
import { DEMO_ALLOWLIST } from '../tools/demo.mjs'

const flow = (...steps) => ({ name: 'Hidden name', steps })
const type = text => ({ name: 'type', text })
const wait = ms => ({ name: 'wait', ms })

test('align repeated actions around an insertion rather than showing unrelated edits', () => {
  const left = flow(type('first'), type('second'), wait(100))
  const right = flow(type('inserted'), type('first'), type('second'), wait(200))
  const result = compareWorkflows(left, right)
  assert.deepEqual(result.steps.map(({ kind, from, to }) => [kind, from, to]), [
    ['added', null, 1], ['unchanged', 1, 2], ['unchanged', 2, 3], ['changed', 3, 4],
  ])
  assert.deepEqual(result.steps[3].fields, [{ field: 'ms', before: 100, after: 200 }])
})

test('an action replacement has separate removal and addition with the original indices', () => {
  const result = compareWorkflows(flow(wait(300), type('one')), flow({ name: 'clear' }, type('one')))
  assert.deepEqual(result.counts, { added: 1, removed: 1, changed: 0, unchanged: 1 })
  assert.equal(result.steps[0].action, 'wait')
  assert.equal(result.steps[1].action, 'clear')
  assert.equal(result.steps[0].to, null)
  assert.equal(result.steps[1].from, null)
})

test('the comparison contains no user text or parameter values', () => {
  const before = {
    ...flow(type('private phrase {{customer}}'), {
      name: 'click', target: 'private target', messageReview: { recipient: 'private person', text: 'private message' },
    }),
    scope: 'canvas',
    params: [{ name: 'customer', defaultValue: 'private default', label: 'private label' }],
  }
  const after = {
    ...flow(type('private change {{customer}}')),
    scope: 'desktop',
    params: [{ name: 'customer', defaultValue: 'private update', required: false }],
  }
  const result = compareWorkflows(before, after)
  assert.deepEqual(result.metadata, [{ field: 'scope', before: 'canvas', after: 'desktop' }])
  assert.equal(result.params.defaults, 1)
  assert.equal(result.params.optional, 1)
  assert.equal(result.counts.removed, 1)
  assert.doesNotMatch(JSON.stringify(result), /private|customer|Hidden name/)
})

test('validate defaults, timestamps and coordinate forms before comparing', () => {
  const left = flow({ name: 'wait' }, { name: 'move', relativePos: { x: 0.5, y: 0.5 } })
  const right = flow(wait(450), { name: 'move', relativePos: { x: 500, y: 500 } })
  assert.equal(compareWorkflows(left, right).identical, true)
  right.steps[1].relativePos.y = 600
  assert.deepEqual(compareWorkflows(left, right).steps[1].fields, [
    { field: 'relativePos', before: [500, 500], after: [500, 600] },
  ])
})

test('invalid workflows cannot include validation details in the output', () => {
  assert.deepEqual(compareWorkflows(flow(type('one')), flow({ name: 'invalid' })), { invalid: true })
  assert.deepEqual(compareWorkflows(flow(wait(100)), flow(...Array(41).fill(wait(100)))), { invalid: true })
})

test('only the named comparison resources are served', () => {
  for (const file of ['workflow-compare.mjs', 'workflow-compare-plan.mjs', 'workflow-compare.css']) {
    assert.ok(DEMO_ALLOWLIST.test('/ui/' + file))
  }
  assert.ok(!DEMO_ALLOWLIST.test('/ui/workflow-compare-extra.mjs'))
})

test('repeated actions align at the step limit with multiple insertions and removals', () => {
  const original = Array.from({ length: 40 }, (_, index) => wait(100 + index))
  const next = [type('new'), ...original.slice(2, 25), { name: 'clear' }, ...original.slice(25)]
  const result = compareWorkflows(flow(...original), flow(...next))
  assert.deepEqual(result.counts, { added: 2, removed: 2, changed: 0, unchanged: 38 })
  assert.deepEqual(result.steps.filter(s => s.from).map(s => s.from), original.map((_, i) => i + 1))
  assert.deepEqual(result.steps.filter(s => s.to).map(s => s.to), next.map((_, i) => i + 1))
})

test('replacing only a parameter identifier reports additions and removals without exposing the names', () => {
  const result = compareWorkflows(flow(type('{{newspaper}}')), flow(type('{{newsletter}}')))
  assert.equal(result.params.added, 1)
  assert.equal(result.params.removed, 1)
  assert.equal(result.counts.changed, 1)
  assert.doesNotMatch(JSON.stringify(result), /newspaper|newsletter/)
})
