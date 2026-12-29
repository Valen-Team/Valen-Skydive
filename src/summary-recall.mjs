// Pure browser-compatible deterministic local matcher for saved task summaries (#440).
// Read-only suggestion helper: never mutates stored summaries, never calls a model,
// never auto-attaches, and never bypasses explicit user preview & consent.
import { containsSecretOrSensitive } from './workflows.mjs'

export const DEFAULT_RECALL_LIMIT = 3
export const MAX_RECALL_QUERY_LEN = 300

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'onto', 'then', 'please',
  'help', 'open', 'check', 'make', 'next', 'task', 'use', 'using', 'about', 'after', 'before',
])

const CJK_RE = /\p{Script=Han}/gu
const WORD_RE = /[\p{L}\p{M}\p{N}]+/gu

function normalizeText(value) {
  if (typeof value !== 'string') return ''
  return value.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
}

// Extract normalized Latin/numeric tokens (>= 2 chars, excluding stopwords)
// plus CJK bigrams (and single CJK chars for short 1-char queries).
export function extractRecallTerms(text) {
  const norm = normalizeText(text)
  if (!norm) return []
  const terms = new Set()

  for (const match of norm.matchAll(WORD_RE)) {
    const word = match[0]
    if (CJK_RE.test(word)) {
      CJK_RE.lastIndex = 0
      const chars = [...word]
      if (chars.length === 1) {
        terms.add(chars[0])
      } else {
        for (let i = 0; i < chars.length - 1; i++) {
          terms.add(chars[i] + chars[i + 1])
        }
      }
    } else if (word.length >= 2 && !STOPWORDS.has(word)) {
      terms.add(word)
    }
  }
  return [...terms]
}

// Rank saved summaries deterministically against a local query and/or focused app name.
// Returns [{ item, score, matchedTerms }] sorted by relevance descending, then recency.
export function rankSavedSummaries(
  items,
  { query = '', appName = '', limit = DEFAULT_RECALL_LIMIT, minScore = 1 } = {},
) {
  if (!Array.isArray(items) || !items.length) return []
  const rawQuery = typeof query === 'string' ? query.trim().slice(0, MAX_RECALL_QUERY_LEN) : ''
  const rawApp = typeof appName === 'string' ? appName.trim().slice(0, 120) : ''
  if (!rawQuery && !rawApp) return []
  if ((rawQuery && containsSecretOrSensitive(rawQuery)) || (rawApp && containsSecretOrSensitive(rawApp))) {
    return []
  }

  const queryTerms = extractRecallTerms(rawQuery)
  const appTerms = extractRecallTerms(rawApp)
  const normQuery = normalizeText(rawQuery)
  const normApp = normalizeText(rawApp)
  if (!queryTerms.length && !appTerms.length) return []

  const cap = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 20) : DEFAULT_RECALL_LIMIT
  const ranked = []

  for (const item of items) {
    if (!item || typeof item !== 'object') continue
    const titleNorm = normalizeText(item.title)
    const summaryNorm = normalizeText(item.summary)
    if (!titleNorm && !summaryNorm) continue

    const titleTermSet = new Set(extractRecallTerms(item.title))
    const summaryTermSet = new Set(extractRecallTerms(item.summary))

    let score = 0
    const matched = new Set()

    // Exact phrase bonus (only for meaningful phrases >= 2 chars).
    if (normQuery.length >= 2) {
      if (titleNorm.includes(normQuery)) score += 6
      else if (summaryNorm.includes(normQuery)) score += 3
    }

    for (const term of queryTerms) {
      if (titleTermSet.has(term) || titleNorm.includes(term)) {
        score += 3
        matched.add(term)
      } else if (summaryTermSet.has(term) || summaryNorm.includes(term)) {
        score += 1.5
        matched.add(term)
      }
    }

    if (normApp.length >= 2) {
      if (titleNorm.includes(normApp)) {
        score += 3
        matched.add(normApp)
      } else if (summaryNorm.includes(normApp)) {
        score += 1.5
        matched.add(normApp)
      } else {
        for (const term of appTerms) {
          if (titleTermSet.has(term) || titleNorm.includes(term)) {
            score += 2
            matched.add(term)
          } else if (summaryTermSet.has(term) || summaryNorm.includes(term)) {
            score += 1
            matched.add(term)
          }
        }
      }
    }

    if (score >= minScore) {
      ranked.push({
        item,
        score: Math.round(score * 100) / 100,
        matchedTerms: [...matched],
      })
    }
  }

  ranked.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    const timeDiff = (b.item.savedAt ?? 0) - (a.item.savedAt ?? 0)
    if (timeDiff !== 0) return timeDiff
    return String(a.item.id ?? '').localeCompare(String(b.item.id ?? ''))
  })

  return ranked.slice(0, cap)
}
