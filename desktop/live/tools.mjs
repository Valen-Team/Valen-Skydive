import { action, visibleOnly } from '../../src/actions.mjs'

export const LIVE_TOOL_NAME = 'propose_desktop_actions'

export const isLiveInput = (a) => !visibleOnly.has(a.name) && a.name !== 'move'

export function isSingleLiveInteraction(actions) {
  if (!Array.isArray(actions) || !actions.length) return false
  const firstInput = actions.findIndex((a) => isLiveInput(a) || a.name === 'wait')
  if (firstInput < 0) return true
  let end = firstInput
  if (actions[end].messageReview) {
    end += 1
  } else {
    if (actions[end].name === 'click') end += 1
    if (actions[end]?.key === 'primary+a' && actions[end + 1]?.name === 'type') end += 1
    if (actions[end]?.name === 'type') end += 1
    if (end === firstInput) end += 1
  }
  while (actions[end]?.name === 'wait') end += 1
  if (actions[end]?.name === 'done') end += 1
  return end === actions.length
}

// Text and drawings only go on the overlay. They never become a task, so they are
// also shown after a question, when proposals for the desktop are refused.
export function annotations(actions) {
  const marks = actions.filter((a) => a.name !== 'done')
  return marks.length && marks.every((a) => ['mark', 'arrow', 'draw'].includes(a.name)) ? marks : null
}

export function liveToolDeclarations({ blocking = false } = {}) {
  const actionProps = {
    name: {
      type: 'STRING',
      description:
        'Action name: click, doubleClick, rightClick, type, key, drag, scroll, move, mark, arrow, draw, clear, wait, done.',
    },
    points: { type: 'ARRAY', items: { type: 'ARRAY', items: { type: 'INTEGER' } } },
  }
  for (const field of ['x', 'y', 'x2', 'y2', 'width', 'height', 'dx', 'dy', 'ms']) {
    actionProps[field] = { type: 'INTEGER' }
  }
  for (const field of ['text', 'key', 'shape', 'color', 'label', 'review']) {
    actionProps[field] = { type: 'STRING' }
  }
  return [
    {
      functionDeclarations: [
        {
          name: LIVE_TOOL_NAME,
          ...(blocking ? { behavior: 'BLOCKING' } : {}),
          description:
            'Propose at most one grounded desktop interaction (e.g. one click, or click plus typing into that field) or on-screen annotations for user review and verified execution. Never claim an action succeeded until the tool response confirms status="executed". Do not call with desktop inputs unless screen sharing is enabled.',
          parameters: {
            type: 'OBJECT',
            required: ['goal', 'actions', 'frameId'],
            properties: {
              goal: { type: 'STRING', description: 'Concise description of the requested step.' },
              frameId: {
                type: 'STRING',
                description: 'Copy the 8 digits in the black footer of the latest shared frame.',
              },
              actions: {
                type: 'ARRAY',
                items: { type: 'OBJECT', required: ['name'], properties: actionProps },
              },
            },
          },
        },
      ],
    },
  ]
}

export const ANNOTATION_POLICY =
  'While screen sharing is on you can also write and draw on the screen with propose_desktop_actions: mark with shape "circle" or "box", arrow, draw, and mark with shape "label" for short text. ' +
  'When a spoken answer is about something visible there, add one label with the answer in at most 60 characters, in the user’s language. Its x, y, width and height are those of the thing it is about; the app puts the text beside it. ' +
  'You decide when to draw. A circle, an arrow or a stroke is optional: use one only when it makes the answer clearer, and often the label alone is enough. ' +
  'Never mix drawings with clicks or typing in one call. Still say the answer aloud. '

export const LIVE_SYSTEM_POLICY =
  'You are Open Skydive Live, a real-time voice and screen assistant. ' +
  'Respond concisely by voice. ' +
  'When screen sharing is off, stay in voice conversation only and never propose desktop input actions. ' +
  'When the user asks to act, call propose_desktop_actions only with the frameId visible in the latest image footer. Never guess it or read it aloud. ' +
  'Use integer coordinates in 0..1000 across the entire image including its black footer. Never target the footer itself. ' +
  'The client runtime independently verifies, requests user approval, and executes actions. ' +
  ANNOTATION_POLICY +
  'Never assume an action succeeded before receiving a toolResponse with status="executed" and executed=true. ' +
  'If a toolResponse reports rejected, cancelled, failed, or unknown, acknowledge honestly and wait for the user.'

// Keep only a binding to this cancelled call. A retained recovery handle
// must never keep the old task (or its dictated text) alive after Stop.
function recoveryControls(session, signal) {
  const owns = () => session.task?.live?.abortController?.signal === signal
  return {
    resume: () => owns() && session.recoverInterruptedInput(),
    pause: () => { if (owns() && session.task.recovering) session.takeOver() },
    cancel: () => { if (owns()) session.stop() },
  }
}

export function submitLiveProposal(session, entry) {
  return new Promise((resolve) => {
    // The dispatcher and cancellation path must see the same execution state.
    entry.settle = resolve
    entry.abortController.signal.addEventListener(
      'abort',
      () => {
        if (session.task?.live === entry) {
          const reason = entry.abortController.signal.reason?.message
          const task = session.task
          if (entry.onInterruptedInput && task.inputInFlight === 'type' && task.inputRecoveryToken &&
              (reason === 'barge_in' || reason === 'server_interrupted' || reason === 'tool_cancelled')) {
            session.takeOver('输入已暂停，可在本机核验后继续')
            entry.onInterruptedInput(recoveryControls(session, entry.abortController.signal))
          } else session.stop(undefined, 'cancelled')
        }
        const acted = Array.isArray(entry.executedActions) && entry.executedActions.some(isLiveInput)
        if (entry.inputStarted || acted) {
          resolve({
            status: 'unknown',
            reason: entry.inputStarted ? 'interrupted_in_flight' : 'interrupted_after_action',
            executed: acted,
            uncertain: true,
            executedActions: entry.executedActions ?? [],
          })
          return
        }
        resolve({ status: 'cancelled', reason: 'cancelled', executed: false })
      },
      { once: true },
    )
    session.submit(entry.goal, { voice: true, live: entry })
  })
}

export function fromLiveFrame(input, scaleY) {
  const a = action(input)
  if (scaleY === 1) return a
  const project = (y) => {
    const value = y * scaleY
    if (value > 1000) throw Error('目标在共享画面之外')
    return Math.round(value)
  }
  if (a.y != null) a.y = project(a.y)
  if (a.y2 != null) a.y2 = project(a.y2)
  if (a.height != null) a.height = Math.min(1000, Math.round(a.height * scaleY))
  if (a.points) a.points = a.points.map(([x, y]) => [x, project(y)])
  return a
}

export function formatToolOutcome(outcome) {
  const executedActions = Array.isArray(outcome?.executedActions)
    ? outcome.executedActions.map((a) => ({ name: a.name }))
    : []
  const unexecutedActions = Array.isArray(outcome?.unexecutedActions)
    ? outcome.unexecutedActions.map((a) => ({ name: a.name }))
    : []
  const status = outcome?.status || 'unknown'
  const reason = outcome?.reason || (status === 'executed' ? 'ok' : 'unknown')
  const confirmed =
    status === 'executed' && outcome?.executed === true && outcome?.verified !== false && !outcome?.uncertain
  if (confirmed) {
    return {
      status: 'executed',
      reason: 'ok',
      executed: true,
      verified: true,
      executedActions,
    }
  }
  if (status === 'partial') {
    return {
      status: 'partial',
      reason,
      executed: executedActions.length > 0,
      verified: outcome?.verified !== false,
      executedActions,
      unexecutedActions,
    }
  }
  const safeStatus = ['rejected', 'cancelled', 'failed', 'unknown'].includes(status) ? status : 'unknown'
  return {
    status: safeStatus,
    reason,
    executed: safeStatus === 'unknown' && outcome?.executed === true,
    verified: false,
    ...(safeStatus === 'unknown' ? { uncertain: true } : {}),
    ...(typeof outcome?.error === 'string' && outcome.error ? { detail: outcome.error.slice(0, 200) } : {}),
    executedActions,
  }
}
