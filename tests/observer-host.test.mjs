import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Session } from '../src/session.mjs'
import { isAxClick } from '../src/actions.mjs'
import { captureDesktopSample, observeDesktopFrame } from '../desktop/ax.mjs'
import { createPrivacyGate, guardOutboundPayload } from '../desktop/privacy-frame.mjs'
import { createStateObserver } from '../desktop/state-observer.mjs'

// Run the desktop host's actual observer setup and planning/capture path,
// without launching Electron or capturing the user's screen.
const main = readFileSync(new URL('../desktop/main.mjs', import.meta.url), 'utf8')
function between(start, end) {
  const at = main.indexOf(start)
  const until = main.indexOf(end, at + start.length)
  assert.ok(at >= 0 && until > at, 'desktop capture path not found')
  return main.slice(at, until)
}

async function runPlan({ enabled, blockSecond = false }) {
  const captures = []
  const planned = []
  const checked = []
  const gate = createPrivacyGate()
  let rounds = 0
  let planningSignal
  const session = new Session({
    focusToken: () => 42,
    perform: () => {},
    async plan(task, signal) {
      rounds++
      planningSignal = signal
      const frame = await host.captureForPlan(task, signal)
      assert.deepEqual(task.observedEvidence, { frame })
      planned.push(frame)
      return task.rounds === 1 ? [{ name: 'wait', ms: 50 }] : [{ name: 'done', text: 'fixture done' }]
    },
  }, () => {})
  session.config = { ...session.config, desktop: true, mode: 'vision', speed: 'fast',
    stateObserver: enabled, quick: false }

  const dependencies = {
    session, createStateObserver, observeDesktopFrame, captureDesktopSample, guardOutboundPayload,
    config: {},
    control: { closed: false },
    trayController: { captureBlocked: () => blockSecond && rounds > 1 },
    privacyGate: {
      ...gate,
      verifyOutboundFrame(frame) {
        const stamp = gate.verifyOutboundFrame(frame)
        checked.push(frame)
        return stamp
      },
    },
    appPolicyStore: null,
    focusToken: () => 42,
    digest: String,
    targets: { describeFrame: (frame) => ({ frame }) },
    observedFrames: new Map(),
    isAxClick,
    selectModel: () => ({ textOnly: false }),
    axSessionType: () => null,
    resolveAxPid: () => null,
    axDisplayMeta: () => null,
    axDisplaysMeta: () => [],
    getAxCollector: () => null,
    screenshotSize: () => ({ width: 6, height: 4 }),
    timing: () => {},
    async recentImage(signal, compact) {
      assert.equal(signal, planningSignal)
      signal.throwIfAborted()
      const frame = 'frame-' + (captures.length + 1)
      gate.stampFrame(frame, { verified: true })
      captures.push({ frame, compact })
      return frame
    },
  }
  const host = new Function(...Object.keys(dependencies), `
    let stateObserver, lastObservedFrameId
    ${between('async function observeFrame(', 'const focusToken = ')}
    ${between('function syncStateObserver()', '\nsyncStateObserver()')}
    syncStateObserver()
    return { observer: stateObserver, async captureForPlan(task, signal) {
      const feedback = undefined, started = performance.now()
      ${between('    let frame = feedback', '    const index = task.history.length')}
      return frame
    } }
  `)(...Object.values(dependencies))
  await session.submit('Inspect the fictional diagram')
  return { phase: session.state.phase, text: session.state.text, captures, planned, checked, rounds,
    escalations: host.observer.stats.fullFrameEscalations }
}

test('desktop planning with observer off captures both rounds normally', async () => {
  const result = await runPlan({ enabled: false })
  assert.equal(result.phase, 'done', result.text)
  assert.deepEqual(result.planned, ['frame-1', 'frame-2'])
  assert.deepEqual(result.checked, result.planned)
  assert.deepEqual(result.captures, [
    { frame: 'frame-1', compact: true },
    { frame: 'frame-2', compact: true },
  ])
  assert.equal(result.escalations, 0)
})

test('observer escalation captures and registers a fresh frame in the second planning round', async () => {
  const result = await runPlan({ enabled: true })
  assert.equal(result.phase, 'done', result.text)
  assert.equal(result.rounds, 2)
  assert.deepEqual(result.planned, ['frame-1', 'frame-2'])
  assert.deepEqual(result.checked, result.planned)
  assert.deepEqual(result.captures, [
    { frame: 'frame-1', compact: true },
    { frame: 'frame-2', compact: false },
  ])
  assert.equal(result.escalations, 1)
})

test('observer escalation cannot capture a second frame when sharing becomes blocked', async () => {
  const result = await runPlan({ enabled: true, blockSecond: true })
  assert.equal(result.phase, 'error', result.text)
  assert.equal(result.text, '当前窗口受隐私策略限制，已暂停观察')
  assert.equal(result.rounds, 2)
  assert.deepEqual(result.planned, ['frame-1'])
  assert.deepEqual(result.checked, ['frame-1'])
  assert.deepEqual(result.captures, [{ frame: 'frame-1', compact: true }])
  assert.equal(result.escalations, 0)
})
