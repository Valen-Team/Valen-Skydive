import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { macWorkflowPreview } from '../desktop/mac-background.mjs'
import { createNativeApproval } from '../desktop/native-approval.mjs'
import {
  DEFAULT_MAC_BG_FILL_TEXT,
  MAC_BG_TARGET_BUNDLE_ID,
  buildMacWorkflowTrialRequest,
  createMacWorkflowTrialController,
  formatMacWorkflowDraftError,
  formatMacWorkflowOutcome,
  formatMacWorkflowSteps,
} from '../ui/mac-workflow-trial.mjs'

const enPick = (english) => english
const zhPick = (_english, chinese) => chinese

test('buildMacWorkflowTrialRequest produces a preview accepted by macWorkflowPreview', () => {
  const built = buildMacWorkflowTrialRequest({
    pid: String(process.pid + 10),
    windowId: '42',
    text: DEFAULT_MAC_BG_FILL_TEXT,
  })
  assert.equal(built.ok, true)
  const validated = macWorkflowPreview(built.request)
  assert.deepEqual(validated, {
    pid: process.pid + 10,
    windowId: 42,
    bundleId: MAC_BG_TARGET_BUNDLE_ID,
    steps: [
      { operation: 'fill', nativeId: 'bg.target.field', text: DEFAULT_MAC_BG_FILL_TEXT },
      { operation: 'toggle', nativeId: 'bg.sync.checkbox', title: 'Enable background sync', desired: true },
      {
        operation: 'press',
        nativeId: 'bg.increment.button',
        title: 'Increment counter',
        verifyId: 'bg.counter.label',
        expected: 'count=1',
      },
    ],
  })
})

test('buildMacWorkflowTrialRequest rejects invalid pid, windowId, and fill text before IPC', () => {
  for (const pid of ['', '0', '-1', '1.5', '12a', 0, -5, 0x80000000]) {
    assert.deepEqual(buildMacWorkflowTrialRequest({ pid, windowId: 1, text: 'ok' }), {
      ok: false,
      errorCode: 'invalid-pid',
    })
  }
  for (const windowId of ['', '0', '-2', '3.14', 'x', 0, -1, Number.MAX_SAFE_INTEGER + 1]) {
    assert.deepEqual(buildMacWorkflowTrialRequest({ pid: 100, windowId, text: 'ok' }), {
      ok: false,
      errorCode: 'invalid-window-id',
    })
  }
  for (const text of ['', '   ', 'a\nb', 'a\0b', 'x\u202ey', 'x'.repeat(201)]) {
    assert.deepEqual(buildMacWorkflowTrialRequest({ pid: 100, windowId: 7, text }), {
      ok: false,
      errorCode: 'invalid-text',
    })
  }
  assert.match(formatMacWorkflowDraftError('invalid-pid', enPick), /PID/)
  assert.match(formatMacWorkflowDraftError('invalid-window-id', enPick), /window ID/i)
  assert.match(formatMacWorkflowDraftError('invalid-text', zhPick), /200/)
})

test('controller defaults to opt-in off and refuses runs when unsupported, disabled, or busy', async () => {
  const calls = []
  const pending = Promise.withResolvers()
  const ctrl = createMacWorkflowTrialController({
    call: (op, data) => {
      calls.push([op, data])
      return pending.promise
    },
  })
  assert.equal(ctrl.getState().supported, false)
  assert.equal(ctrl.getState().optedIn, false)
  assert.equal(await ctrl.start({ pid: process.pid + 10, windowId: 7 }), null)
  assert.equal(calls.length, 0)

  ctrl.setOptedIn(true)
  assert.equal(ctrl.getState().optedIn, false)
  assert.equal(await ctrl.start({ pid: process.pid + 10, windowId: 7 }), null)
  assert.equal(calls.length, 0)

  ctrl.setSupported(true)
  assert.equal(ctrl.getState().optedIn, false)
  assert.equal(await ctrl.start({ pid: process.pid + 10, windowId: 7 }), null)
  assert.equal(calls.length, 0)

  ctrl.setOptedIn(true)
  const draft = { pid: String(process.pid + 10), windowId: '7', text: 'first' }
  const firstRun = ctrl.start(draft)
  // Mutating the caller draft and requesting a second run must not alter or duplicate the request.
  draft.text = 'second'
  assert.equal(await ctrl.start({ pid: process.pid + 10, windowId: 8, text: 'third' }), null)
  assert.equal(calls.length, 1)
  assert.equal(calls[0][0], 'macBackground')
  assert.equal(calls[0][1].action, 'workflow')
  assert.equal(calls[0][1].request.steps[0].text, 'first')

  pending.resolve({ outcome: 'verified', reason: 'workflow-complete', completed: 3, attempts: 3, fallback: 'none' })
  await firstRun
  assert.equal(ctrl.getState().running, false)
  const formatted = formatMacWorkflowOutcome(ctrl.getState().lastResult, enPick)
  assert.equal(formatted.tone, 'ok')
  assert.match(formatted.text, /3\/3/)
  assert.match(formatted.text, /3 attempts/)
  assert.match(formatted.text, /fallback: none/)
})

test('cancelling native approval produces zero writes and no retry or fallback', async () => {
  const owner = {
    abortController: new AbortController(),
    assertDisplay() {},
    assertUnlocked() {},
    focusToken: () => 42,
    driver: { foreground: () => 42 },
  }
  const dialog = Promise.withResolvers()
  let executed = 0
  const approval = createNativeApproval({
    getControl: () => owner,
    getConfig: () => ({ desktop: true }),
    getWindow: () => ({ isFocused: () => false }),
    getPrivacyGate: () => ({ getPolicy: () => ({}), getRevision: () => 1 }),
    captureBlocked: () => false,
    dialog: { showMessageBox: () => dialog.promise },
  })
  const flow = approval.workflow({
    ready: () => true,
    runner: {
      workflow() {
        executed++
        return { outcome: 'verified', reason: 'workflow-complete', completed: 3, attempts: 3, fallback: 'none' }
      },
    },
  })
  const calls = []
  const ctrl = createMacWorkflowTrialController({
    call: async (op, data) => {
      calls.push([op, data.action])
      return await flow.handle(data)
    },
  })
  ctrl.setSupported(true)
  ctrl.setOptedIn(true)
  const run = ctrl.start({ pid: process.pid + 10, windowId: 7, text: DEFAULT_MAC_BG_FILL_TEXT })
  dialog.resolve({ response: 0 })
  await run

  assert.equal(executed, 0)
  assert.deepEqual(calls, [['macBackground', 'workflow']])
  assert.equal(ctrl.getState().running, false)
  const formatted = formatMacWorkflowOutcome(ctrl.getState().lastResult, enPick)
  assert.equal(formatted.tone, 'error')
  assert.match(formatted.text, /0\/3 verified/)
  assert.match(formatted.text, /0 attempts/)
  assert.match(formatted.text, /no retry, no foreground fallback/i)
})

test('stopping after fill and unknown outcomes never trigger retry or foreground fallback', async () => {
  for (const [outcome, reason, expectedTone, pattern] of [
    ['stopped', 'stopped', 'stopped', /Remaining steps were not sent/],
    ['unknown', 'isolation-lost', 'warn', /Inspect the target window.*will not retry or fall back/],
  ]) {
    const calls = []
    const deferred = Promise.withResolvers()
    const ctrl = createMacWorkflowTrialController({
      call: (op, data) => {
        calls.push([op, data.action])
        if (data.action === 'workflow') return deferred.promise
        return Promise.resolve()
      },
    })
    ctrl.setSupported(true)
    ctrl.setOptedIn(true)
    const run = ctrl.start({ pid: process.pid + 10, windowId: 7, text: 'secret-draft-text' })
    ctrl.stop()
    ctrl.stop()
    deferred.resolve({ outcome, reason, completed: 0, attempts: 1, fallback: 'none' })
    await run

    assert.deepEqual(calls, [
      ['macBackground', 'workflow'],
      ['macBackground', 'stopWorkflow'],
    ])
    const formatted = formatMacWorkflowOutcome(ctrl.getState().lastResult, enPick)
    assert.equal(formatted.tone, expectedTone)
    assert.match(formatted.text, /0\/3/)
    assert.match(formatted.text, /1 attempts/)
    assert.match(formatted.text, /fallback: none/)
    assert.match(formatted.text, pattern)
    assert.doesNotMatch(formatted.text, /secret-draft-text/)
  }
})

test('revoking support or opt-in during a run automatically sends stopWorkflow', async () => {
  for (const revoke of [(c) => c.setSupported(false), (c) => c.setOptedIn(false)]) {
    const actions = []
    const deferred = Promise.withResolvers()
    const ctrl = createMacWorkflowTrialController({
      call: (_op, data) => {
        actions.push(data.action)
        if (data.action === 'workflow') return deferred.promise
        return Promise.resolve()
      },
    })
    ctrl.setSupported(true)
    ctrl.setOptedIn(true)
    const run = ctrl.start({ pid: process.pid + 10, windowId: 7, text: 'hello' })
    revoke(ctrl)
    deferred.resolve({ outcome: 'stopped', reason: 'stopped', completed: 0, attempts: 0, fallback: 'none' })
    await run
    assert.deepEqual(actions, ['workflow', 'stopWorkflow'])
    assert.equal(ctrl.getState().running, false)
  }
})

test('step preview and settings DOM mounts match the disposable AppKit fixture', () => {
  const steps = formatMacWorkflowSteps(DEFAULT_MAC_BG_FILL_TEXT, zhPick)
  assert.equal(steps.length, 3)
  assert.match(steps[0], /bg\.target\.field/)
  assert.match(steps[1], /bg\.sync\.checkbox/)
  assert.match(steps[2], /bg\.increment\.button.*bg\.counter\.label.*count=1/)

  const html = readFileSync(new URL('../ui/index.html', import.meta.url), 'utf8')
  const app = readFileSync(new URL('../ui/app.mjs', import.meta.url), 'utf8')
  for (const id of [
    'macBgWorkflowSection',
    'macBgWorkflowOptIn',
    'macBgWorkflowTrial',
    'macBgWorkflowPid',
    'macBgWorkflowWindowId',
    'macBgWorkflowText',
    'macBgWorkflowPreview',
    'runMacBgWorkflowBtn',
    'stopMacBgWorkflowBtn',
    'macBgWorkflowStatus',
  ]) {
    assert.match(html, new RegExp(`id="${id}"`), `Missing #${id} in ui/index.html`)
  }
  assert.match(app, /createMacWorkflowTrialController/)
  assert.match(app, /macBgWorkflowController\?\.getState\(\)\.running/)
})
