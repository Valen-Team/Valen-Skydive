import { browserAddress, quickPlan, withdrawnAddress } from './fast.mjs'
import { withdrawnCommand } from './local.mjs'

export const practiceLimit = 240

// A single standalone desktop phrase, with no observation, history or installed app list.
const config = Object.freeze({ desktop: true, mode: 'vision', quick: true })

export function inspectPhrase(value) {
  if (typeof value !== 'string' || !value.trim()) return { route: 'empty' }
  if (value.length > practiceLimit) return { route: 'invalid' }
  const phrase = value.normalize('NFC').trim()
  if (browserAddress(phrase)) return { route: 'address' }
  if (withdrawnAddress(phrase) || withdrawnCommand(phrase)) return { route: 'withdrawn' }
  try {
    const plan = quickPlan(phrase, config)
    if (!plan) return { route: 'planner' }
    const actions = plan.length > 1 ? plan.slice(0, -1) : plan
    return { route: 'shortcut', actions }
  } catch {
    return { route: 'invalid' }
  }
}

export function comparePhrases(first, second) {
  const left = inspectPhrase(first)
  const right = inspectPhrase(second)
  if (left.route === 'empty' || right.route === 'empty') return { left, right, comparison: 'incomplete' }
  if (left.route !== right.route) return { left, right, comparison: 'differentRoutes' }
  if (left.route !== 'shortcut') return { left, right, comparison: 'sameRoute' }
  const same = JSON.stringify(left.actions) === JSON.stringify(right.actions)
  return { left, right, comparison: same ? 'sameActions' : 'differentActions' }
}
