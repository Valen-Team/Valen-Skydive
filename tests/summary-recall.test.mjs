import assert from 'node:assert/strict'
import test from 'node:test'
import { extractRecallTerms, rankSavedSummaries } from '../src/summary-recall.mjs'
import { addSummary, editSummary, emptyTaskMemory, removeSummary } from '../src/task-memory.mjs'

test('extractRecallTerms handles English tokens, stopwords, CJK bigrams, and NFKC normalization', () => {
  const en = extractRecallTerms('Please check the quarterly invoice export')
  assert.ok(en.includes('quarterly'))
  assert.ok(en.includes('invoice'))
  assert.ok(en.includes('export'))
  assert.ok(!en.includes('the'))
  assert.ok(!en.includes('please'))

  const zh = extractRecallTerms('导出季度报表')
  assert.deepEqual(zh, ['导出', '出季', '季度', '度报', '报表'])

  const fullwidth = extractRecallTerms('Ｑ４　Ｒｅｐｏｒｔ')
  assert.ok(fullwidth.includes('q4'))
  assert.ok(fullwidth.includes('report'))
})

test('rankSavedSummaries ranks relevant English/CJK/app matches, enforces threshold, and blocks secret queries', () => {
  let state = emptyTaskMemory()
  state = addSummary(
    state,
    { title: 'Q4 Invoice Export', summary: 'Export monthly billing CSV from Finance portal' },
    { now: 1000, id: () => 'sum-1' },
  )
  state = addSummary(
    state,
    { title: '微信周报格式', summary: '每周五汇总团队进度并发送草稿给产品群' },
    { now: 2000, id: () => 'sum-2' },
  )
  state = addSummary(
    state,
    { title: 'Design Review Checklist', summary: 'Verify contrast ratio and keyboard focus order in Figma' },
    { now: 3000, id: () => 'sum-3' },
  )

  // English title match ranks first.
  const enMatches = rankSavedSummaries(state.items, { query: 'invoice export' })
  assert.equal(enMatches.length, 1)
  assert.equal(enMatches[0].item.id, 'sum-1')
  assert.ok(enMatches[0].score > 0)

  // CJK match ranks accurately.
  const zhMatches = rankSavedSummaries(state.items, { query: '整理周报草稿' })
  assert.equal(zhMatches.length, 1)
  assert.equal(zhMatches[0].item.id, 'sum-2')

  // Focused appName contributes to matching.
  const appMatches = rankSavedSummaries(state.items, { appName: 'Figma' })
  assert.equal(appMatches.length, 1)
  assert.equal(appMatches[0].item.id, 'sum-3')

  // Unrelated query returns empty (no false suggestions).
  assert.deepEqual(rankSavedSummaries(state.items, { query: 'book flight to Tokyo' }), [])
  assert.deepEqual(rankSavedSummaries(state.items, { query: '   ' }), [])

  // Sensitive/secret queries are suppressed immediately.
  assert.deepEqual(
    rankSavedSummaries(state.items, { query: 'invoice password=hunter2-secret' }),
    [],
  )
  assert.deepEqual(
    rankSavedSummaries(state.items, { query: 'sk-ant-1234567890abcdef' }),
    [],
  )
})

test('rankSavedSummaries reflects edits and deletions immediately and breaks ties by recency', () => {
  let state = emptyTaskMemory()
  state = addSummary(
    state,
    { title: 'Sprint Notes', summary: 'Track open bugs' },
    { now: 1000, id: () => 'older' },
  )
  state = addSummary(
    state,
    { title: 'Sprint Notes', summary: 'Track open bugs' },
    { now: 5000, id: () => 'newer' },
  )

  const tied = rankSavedSummaries(state.items, { query: 'Sprint Notes' })
  assert.deepEqual(tied.map(r => r.item.id), ['newer', 'older'])

  // Editing updates matchability immediately.
  state = editSummary(
    state,
    { id: 'older', revision: 1, title: 'Release Checklist', summary: 'Verify installer checksums' },
    { now: 6000 },
  )
  const afterEdit = rankSavedSummaries(state.items, { query: 'installer checksums' })
  assert.deepEqual(afterEdit.map(r => r.item.id), ['older'])

  // Deleting removes the summary from recall immediately.
  state = removeSummary(state, 'older')
  assert.deepEqual(rankSavedSummaries(state.items, { query: 'installer checksums' }), [])
})
