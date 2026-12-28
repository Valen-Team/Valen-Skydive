import test from 'node:test'
import assert from 'node:assert/strict'
import { Activity } from '../src/activity.mjs'
import { observedLabel, ocrTarget } from '../src/actions.mjs'
import { loadConfig } from '../desktop/config.mjs'
import { createGoalVerifier, planWithGoalCheck, requiresSave } from '../desktop/goal-check.mjs'
import { canvasGoal, canvasGoalMet, defaultPoster } from '../src/canvas-state.mjs'

test('Jev receives the goal and evidence with its own credential and can finish a task', async () => {
  const config = loadConfig('/missing', {
    SKYDIVE_GOAL_DECIDER: 'jev',
    TYPESAFE_API_KEY: 'jev-test-key',
    VALEN_API_KEY: 'valen-test-key',
    OPENAI_API_KEY: 'planner-test-key',
  })
  const verifier = createGoalVerifier(config)
  const goal = {
    originalRequest: 'Choose Sunset and set the title to Summit.',
    revisions: ['Choose Forest instead. Keep the requested title.'],
  }
  const task = { goal, canVerifyGoal: () => true }
  const visibleState = { theme: 'Forest', title: 'Summit' }
  let checkRequest
  let pendingPlan
  const actions = await planWithGoalCheck({
    verifier,
    task,
    visibleState,
    signal: new AbortController().signal,
    plan: (signal) => {
      pendingPlan = signal
      return new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
    },
    send: async (url, init) => {
      checkRequest = { url, init }
      return Response.json({
        answers: { goal_status: { type: 'choice', choice: 'complete', probabilities: { complete: 0.98 } } },
      })
    },
  })
  assert.equal(verifier.endpoint, 'https://api.typesafe.ai')
  assert.equal(checkRequest.url, 'https://api.typesafe.ai/v1/systemone')
  assert.equal(checkRequest.init.headers.Authorization, 'Bearer jev-test-key')
  assert.equal(checkRequest.init.redirect, 'error')
  const request = JSON.parse(checkRequest.init.body)
  assert.equal(request.model, 'jev-latest')
  assert.deepEqual(request.state, { text: JSON.stringify(goal), context: visibleState })
  assert.match(request.questions.goal_status.instructions, /Later revisions replace conflicting requirements/)
  assert.deepEqual(Object.keys(request.questions.goal_status.criteria), ['complete', 'incomplete', 'unknown'])
  assert.deepEqual(actions, [{ name: 'done', text: 'Jev 已核对界面，目标已完成' }])
  assert(pendingPlan.aborted)
})

test('Jev releases HTTP errors and cannot finish a task with invalid evidence', async () => {
  const verifier = createGoalVerifier(loadConfig('/missing', {
    SKYDIVE_GOAL_DECIDER: 'jev',
    TYPESAFE_API_KEY: 'jev-test-key',
  }))
  const signal = new AbortController().signal
  const task = { goal: 'Click Save', canVerifyGoal: () => true }
  const visibleState = { screen: 'home' }
  let cancelled = 0
  const failure = () => new Response(new ReadableStream({
    cancel() {
      cancelled++
      throw Error('connection closed')
    },
  }), { status: 503 })
  await assert.rejects(verifier.decide({ goal: task.goal, visibleState }, signal, failure), /HTTP 503/)
  assert.equal(cancelled, 1)

  const fallback = [{ name: 'click', x: 100, y: 100 }]
  for (const send of [
    failure,
    () => new Response('invalid-json'),
    () => Response.json({ answers: { goal_status: {
      type: 'choice', choice: 'complete', probabilities: { complete: '0.99' },
    } } }),
  ]) {
    const actions = await planWithGoalCheck({
      verifier, task, visibleState, signal, send,
      plan: () => new Promise((resolve) => setImmediate(() => resolve(fallback))),
    })
    assert.deepEqual(actions, fallback)
  }
  assert.equal(cancelled, 2)
})

test('a late complete result cannot finish an aborted task', async () => {
  const controller = new AbortController()
  const planner = Promise.withResolvers()
  const verifier = Promise.withResolvers()
  const pending = planWithGoalCheck({
    task: { goal: 'Choose Sunset', canVerifyGoal: () => true },
    visibleState: { theme: 'Sunset' },
    signal: controller.signal,
    plan: () => planner.promise,
    verifier: { name: 'Jev', decide: () => verifier.promise },
  })
  controller.abort()
  verifier.resolve({ choice: 'complete', probability: 0.99 })
  planner.resolve([{ name: 'done', text: 'Old planner completed' }])
  await assert.rejects(pending, { name: 'AbortError' })
})

test('OCR save requests require a performed save and a fresh receipt before early completion', async () => {
  const goal = 'Fill the supplier field, click Save draft, and verify the receipt.'
  const plan = [{ name: 'wait', ms: 100 }]
  const archive = ['Earlier draft saved · Oak']
  const save = { name: 'click', [ocrTarget]: 'Save draft' }
  const activity = new Activity()
  const config = loadConfig('/missing', { VALEN_MODEL: 'valen-4b' })
  const verifier = createGoalVerifier(config)
  let requests = 0
  let planner
  const observe = (history, ocrRows, changed = true) => planWithGoalCheck({
    task: { goal, activity, history, canVerifyGoal: () => changed },
    visibleState: { ocrRows },
    verifier,
    signal: new AbortController().signal,
    plan: planner ?? (async () => plan),
    send: async (_url, { body }) => {
      requests++
      const request = JSON.parse(body)
      assert.equal(request.model, 'valen-4b')
      assert.match(request.questions[0].instructions, /explicit confirmation for the current item/)
      return Response.json({
        answers: [{ name: 'goal_status', type: 'choice', choice: 'complete', probabilities: [{ value: 'complete', probability: 0.99 }] }],
      })
    },
  })
  assert.deepEqual(await observe([], [['Save draft'], archive], false), plan)
  const filled = { name: 'type', text: 'Oak' }
  assert.deepEqual(await observe([filled], [['Oak', 'Save draft'], archive]), plan)
  assert.deepEqual(await observe([filled, save], [archive, ['Draft not saved']]), plan)
  assert.equal(requests, 0)
  // A fresh receipt after an actual save can win even if the planner stalls.
  planner = async () => { throw Error('planner unavailable') }
  const done = await observe([filled, save], [archive, ['Draft PO-142 saved · Oak']])
  assert.equal(done[0].name, 'done')
  assert.equal(requests, 1)
  planner = undefined
  assert.deepEqual(await observe([filled, save, { name: 'type', text: 'Cedar' }], [['Cedar', 'Save draft'], archive]), plan)
  assert.equal(requests, 1)
})

test('an OCR revision that leaves the form unsaved supersedes the original save request', async () => {
  const plans = await planWithGoalCheck({
    task: {
      goal: { originalRequest: '填写供应商并保存草稿。', revisions: ['保留修改，不要保存。'] },
      history: [{ name: 'type', text: 'Oak' }],
      canVerifyGoal: () => true,
    },
    visibleState: { ocrRows: [['供应商', 'Oak'], ['草稿未保存']] },
    signal: new AbortController().signal,
    verifier: { name: 'Valen', decide: async () => ({ choice: 'complete', probability: 0.99 }) },
    plan: async () => { throw Error('planner unavailable') },
  })
  assert.equal(plans[0].name, 'done')
})

test('selecting Jev without a key leaves completion checking unavailable', () => {
  const config = loadConfig('/missing', { SKYDIVE_GOAL_DECIDER: 'jev', VALEN_API_KEY: 'valen-test-key' })
  assert.equal(createGoalVerifier(config), null)
})

test('a favorite goal requires the target state and any requested preserved fields', () => {
  const initial = { ...defaultPoster, selected: 'forest', currentTitle: 'Solstice', favorite: true }
  const goal = canvasGoal('Remove this poster from favorites. Keep the current title and palette.', initial)
  assert.deepEqual(goal.expected, { favorite: false, selected: 'forest', currentTitle: 'Solstice' })
  assert(!canvasGoalMet(goal, initial))
  assert(!canvasGoalMet(goal, { ...initial, favorite: false, currentTitle: 'Another title' }))
  assert(!canvasGoalMet(goal, { ...initial, favorite: false, selected: 'sea' }))
  assert(canvasGoalMet(goal, { ...initial, favorite: false }))
  assert.deepEqual(canvasGoal('请收藏这张海报。', initial)?.expected, { favorite: true })
  for (const other of [
    'Reset the poster and then star it',
    'Remove this poster from favorites if its title is Solstice',
    'Rename the poster to “收藏这张海报”',
  ])
    assert.equal(canvasGoal(other, initial), null)
})

test('a reset goal requires a fresh reset and every default field including cleared annotations', () => {
  const goal = canvasGoal('Reset the poster to its default state using the Reset button.', {
    ...defaultPoster,
    resetVersion: 2,
  })
  assert(!canvasGoalMet(goal, { ...defaultPoster, resetVersion: 2 }))
  assert(!canvasGoalMet(goal, { ...defaultPoster, resetVersion: '3' }))
  assert(!canvasGoalMet(goal, { ...defaultPoster, hasAnnotations: true, resetVersion: 3 }))
  assert(canvasGoalMet(goal, { ...defaultPoster, resetVersion: 3 }))
})

test('a trusted canvas comparison skips remote verification and only finishes on fresh evidence', async () => {
  const planned = [{ name: 'wait', ms: 100 }]
  let plannerCalls = 0
  const options = {
    verifier: { decide: () => assert.fail('A locally checkable goal must not reach the provider') },
    visibleState: { favorite: false },
    plan: async () => {
      plannerCalls++
      return planned
    },
    signal: new AbortController().signal,
  }
  const task = { goal: 'Unstar the poster', canVerifyGoal: () => true }
  const done = await planWithGoalCheck({ ...options, task, localCompletion: true })
  assert.equal(done[0].name, 'done')
  assert.equal(plannerCalls, 0)
  const alreadySatisfied = await planWithGoalCheck({
    ...options,
    task: { ...task, history: [], canVerifyGoal: () => false },
    localCompletion: true,
  })
  assert.deepEqual(alreadySatisfied, done)
  assert.equal(plannerCalls, 0)
  assert.deepEqual(await planWithGoalCheck({ ...options, task, localCompletion: false }), planned)
  assert.deepEqual(
    await planWithGoalCheck({
      ...options,
      task: { ...task, history: [{ name: 'click' }], canVerifyGoal: () => false },
      localCompletion: true,
    }),
    planned,
  )
})

test('usable verification can recover a failed planner request, while an unknown verdict preserves the error', async () => {
  const failure = Error('planner unavailable')
  const options = {
    task: { goal: 'Change the poster title', canVerifyGoal: () => true },
    visibleState: { title: 'Summit' },
    signal: new AbortController().signal,
    plan: async () => {
      throw failure
    },
  }
  const verify = (choice) => ({
    name: 'Jev',
    decide: async () => {
      await new Promise((resolve) => setImmediate(resolve))
      return { choice, probability: 0.98 }
    },
  })
  const done = await planWithGoalCheck({ ...options, verifier: verify('complete') })
  assert.equal(done[0].name, 'done')
  await assert.rejects(planWithGoalCheck({ ...options, verifier: verify('unknown') }), failure)
})

test('observedLabel satisfies save completion checks for vision clicks', async () => {
  const goal = 'Fill the supplier field, click Save draft, and verify the receipt.'
  const archive = ['Earlier draft saved · Oak']
  const save = { name: 'click', [observedLabel]: 'Save draft' }
  const activity = new Activity()
  let checks = 0
  const verifier = {
    name: 'Valen',
    decide: async () => {
      checks++
      return { choice: 'complete', probability: 0.99 }
    },
  }
  const observe = (history, ocrRows, { changed = true, plan } = {}) =>
    planWithGoalCheck({
      task: { goal, activity, history, canVerifyGoal: () => changed },
      visibleState: { ocrRows },
      verifier,
      signal: new AbortController().signal,
      plan: plan ?? (async () => [{ name: 'wait', ms: 100 }]),
    })
  const first = await observe([], [['Save draft'], archive], { changed: false })
  assert.equal(first[0].name, 'wait')
  assert.equal(checks, 0)
  const done = await observe([{ name: 'type', text: 'Oak' }, save], [archive, ['Draft PO-142 saved · Oak']], {
    plan: async () => {
      throw Error('planner unavailable')
    },
  })
  assert.equal(done[0].name, 'done')
  assert.equal(checks, 1)
})

test('Valen reads the probability of the chosen label and degrades low-confidence incomplete to unknown', async () => {
  const verifier = createGoalVerifier(loadConfig('/missing', { VALEN_MODEL: 'valen-4b' }))
  const signal = new AbortController().signal
  const evidence = { goal: 'Select Sunset', visibleState: { theme: 'Forest' } }
  const valenReply = (choice, scores) => async () => Response.json({
    answers: [{
      name: 'goal_status',
      type: 'choice',
      choice,
      probabilities: Object.entries(scores).map(([value, probability]) => ({ value, probability })),
    }],
  })

  const highIncomplete = await verifier.decide(
    evidence,
    signal,
    valenReply('incomplete', { complete: 0.02, incomplete: 0.96, unknown: 0.02 }),
  )
  assert.equal(highIncomplete.choice, 'incomplete')
  assert.equal(highIncomplete.probability, 0.96)

  const lowIncomplete = await verifier.decide(
    evidence,
    signal,
    valenReply('incomplete', { complete: 0.3, incomplete: 0.4, unknown: 0.3 }),
  )
  assert.equal(lowIncomplete.choice, 'incomplete')
  assert.equal(lowIncomplete.probability, 0.4)

  const feedback = []
  let fallbackCalls = 0
  const lowGuarded = await planWithGoalCheck({
    verifier,
    task: { goal: evidence.goal, canVerifyGoal: () => true },
    visibleState: evidence.visibleState,
    outcome: { step: Promise.resolve('applied'), effect: 'Sunset selected' },
    signal,
    send: valenReply('incomplete', { complete: 0.3, incomplete: 0.4, unknown: 0.3 }),
    fallback: async () => {
      fallbackCalls++
      return true
    },
    plan: async (_signal, advice) => {
      feedback.push(advice)
      return [{ name: 'done', text: 'Finished' }]
    },
  })
  assert.equal(lowGuarded[0].name, 'done')
  assert.equal(fallbackCalls, 1)
  assert.deepEqual(feedback, [undefined])

  await assert.rejects(
    planWithGoalCheck({
      verifier,
      task: { goal: evidence.goal, canVerifyGoal: () => true },
      visibleState: evidence.visibleState,
      outcome: { step: Promise.resolve('applied'), effect: 'Sunset selected' },
      signal,
      send: valenReply('incomplete', { complete: 0.3, incomplete: 0.4, unknown: 0.3 }),
      plan: async (_signal, advice) => {
        if (advice) assert.fail('Low-confidence incomplete must degrade to unknown instead of replanning')
        return [{ name: 'done', text: 'Finished' }]
      },
    }),
    /无法确认/,
  )
})

test('Jev reads the probability of the chosen label for incomplete and complete verdicts and rejects invalid choices', async () => {
  const verifier = createGoalVerifier(loadConfig('/missing', {
    SKYDIVE_GOAL_DECIDER: 'jev',
    TYPESAFE_API_KEY: 'jev-test-key',
  }))
  const signal = new AbortController().signal
  const evidence = { goal: 'Select Sunset', visibleState: { theme: 'Forest' } }
  const jevReply = (answer) => async () => Response.json({ answers: { goal_status: answer } })

  const highIncomplete = await verifier.decide(
    evidence,
    signal,
    jevReply({ type: 'choice', choice: 'incomplete', probabilities: { complete: 0.02, incomplete: 0.96, unknown: 0.02 } }),
  )
  assert.equal(highIncomplete.choice, 'incomplete')
  assert.equal(highIncomplete.probability, 0.96)

  const highComplete = await verifier.decide(
    evidence,
    signal,
    jevReply({ type: 'choice', choice: 'complete', probabilities: { complete: 0.97, incomplete: 0.02, unknown: 0.01 } }),
  )
  assert.equal(highComplete.choice, 'complete')
  assert.equal(highComplete.probability, 0.97)

  for (const bad of [
    { type: 'choice', probabilities: { complete: 0.98 } },
    { type: 'choice', choice: null, probabilities: { complete: 0.98 } },
    { type: 'choice', choice: 'toString', probabilities: { complete: 0.98 } },
    { type: 'choice', choice: 'incomplete', probabilities: { complete: 0.9, incomplete: 0.9, unknown: 0 } },
    { type: 'choice', choice: 'incomplete', probabilities: [0.96] },
  ]) {
    const res = await verifier.decide(evidence, signal, jevReply(bad))
    assert.equal(res.choice, 'unknown')
    assert.equal(res.probability, undefined)
  }
})

test('guardOutcome triggers corrective replanning when Valen or Jev returns high-confidence incomplete', async () => {
  const valen = createGoalVerifier(loadConfig('/missing', { VALEN_MODEL: 'valen-4b' }))
  const jev = createGoalVerifier(loadConfig('/missing', {
    SKYDIVE_GOAL_DECIDER: 'jev',
    TYPESAFE_API_KEY: 'jev-test-key',
  }))
  const corrective = [{ name: 'click', x: 420, y: 210 }]

  for (const [verifier, send] of [
    [
      valen,
      async () => Response.json({
        answers: [{
          name: 'goal_status',
          type: 'choice',
          choice: 'incomplete',
          probabilities: [
            { value: 'complete', probability: 0.02 },
            { value: 'incomplete', probability: 0.96 },
            { value: 'unknown', probability: 0.02 },
          ],
        }],
      }),
    ],
    [
      jev,
      async () => Response.json({
        answers: {
          goal_status: {
            type: 'choice',
            choice: 'incomplete',
            probabilities: { complete: 0.02, incomplete: 0.96, unknown: 0.02 },
          },
        },
      }),
    ],
  ]) {
    const feedback = []
    const result = await planWithGoalCheck({
      verifier,
      task: { goal: 'Select Sunset', canVerifyGoal: () => true },
      visibleState: { theme: 'Forest' },
      outcome: { step: Promise.resolve('applied'), effect: 'Sunset selected' },
      signal: new AbortController().signal,
      send,
      fallback: async () => assert.fail('High-confidence incomplete must not fall back as unknown'),
      plan: async (_signal, advice) => {
        feedback.push(advice)
        return advice ? corrective : [{ name: 'done', text: 'Already done' }]
      },
    })
    assert.deepEqual(result, corrective)
    assert.deepEqual(feedback, [undefined, { result: 'incomplete' }])
  }
})

test('PT and ES save requests wait for both a save action and a new visible receipt', async () => {
  for (const [goal, label, oldReceipt, pending, receipt] of [
    ['Preencha o fornecedor e salve o rascunho.', 'Salvar rascunho', 'Rascunho antigo salvo', 'Rascunho não salvo', 'Rascunho 142 salvo'],
    ['Completa el proveedor y guarda el borrador.', 'Guardar borrador', 'Borrador anterior guardado', 'Borrador no guardado', 'Borrador 142 guardado'],
  ]) {
    const activity = new Activity()
    const wait = [{ name: 'wait', ms: 100 }]
    let checks = 0
    const observe = (history, rows, plan) => planWithGoalCheck({
      task: { goal, activity, history, canVerifyGoal: () => true },
      visibleState: { ocrRows: [rows] },
      verifier: { name: 'mock', decide: async () => {
        checks++
        return { choice: 'complete', probability: 0.99 }
      } },
      plan, signal: new AbortController().signal,
    })
    const save = { name: 'click', [ocrTarget]: label }
    assert.deepEqual(await observe([], [label, oldReceipt, pending], async () => wait), wait)
    assert.deepEqual(await observe([save], [label, oldReceipt], async () => wait), wait)
    assert.deepEqual(await observe([save], [label, oldReceipt, pending], async () => wait), wait)
    const negativeStatus = label.startsWith('Salvar')
      ? 'O rascunho não está salvo com sucesso'
      : 'El borrador no está guardado correctamente'
    assert.deepEqual(await observe([save], [negativeStatus], async () => wait), wait)
    assert.deepEqual(await observe([save], [receipt.replace('142', '141'), negativeStatus.normalize('NFD')], async () => wait), wait)
    // OCR can split one status into several boxes on the same line.
    const negatives = label.startsWith('Salvar')
      ? [['Rascunho não', 'salvo'], ['Rascunho não foi', 'salvo com sucesso']]
      : [['Borrador no está', 'guardado'], ['Borrador no', 'guardado correctamente']]
    for (const cells of negatives) {
      assert.deepEqual(await observe([save], cells, async () => wait), wait)
    }
    assert.equal(checks, 0, goal)
    assert.equal((await observe([save], [receipt], async () => { throw Error('no plan') }))[0].name, 'done')
    assert.equal(checks, 1)
  }
})

test('save intent follows localized revisions, not quoted text or unrelated phrases', () => {
  for (const revision of [
    'Não precisa salvar o rascunho.', 'No hace falta guardar el borrador.', 'No es necesario guardar el borrador.',
    'Não clique no botão Salvar.', 'Não clique em “Salvar”.', 'Não clique no botão “Salvar rascunho”.', 'Não quero que salve.', 'Não é para salvar.',
    'No pulses el botón Guardar.', 'No presiones el botón «Guardar».', 'No pulses el botón “Guardar borrador”.', 'No quiero que guardes.',
    'Não quero salvar o rascunho.', 'No quiero guardar el borrador.', 'Não salve o rascunho.', 'No guardes el borrador.', 'Sem salvar.', 'Sin guardar.', 'Não clique em salvar.', 'No hagas clic en guardar.']) {
    assert.equal(requiresSave({ originalRequest: 'Click Save draft.', revisions: [revision] }), false, revision)
  }
  for (const revision of ['Salve o rascunho.', 'Guarda el borrador.', 'Clique em “Salvar”.', 'Clique no botão “Salvar rascunho”.', 'Haz clic en «Guardar».', 'Pulsa el botón “Guardar borrador”.']) {
    assert.equal(requiresSave({ originalRequest: 'Do not save.', revisions: [revision] }), true, revision)
  }
  assert.equal(requiresSave({ originalRequest: 'Guarda el borrador.', revisions: ['Escribe “no guardes el borrador”.'] }), true)
  assert.equal(requiresSave({ originalRequest: 'Salve o rascunho.', revisions: ['Não clique no botão Busca.'] }), true)
  assert.equal(requiresSave({ originalRequest: 'Salve o rascunho.', revisions: ['Não clique no botão Salvar.', 'Clique no botão Salvar.'] }), true)
  for (const literal of ['Digite “salve o rascunho”.', 'Escribe «guarda el borrador».', 'Guarda silencio.', 'Mude a cor da guarda.', 'O guia explica como salvar o rascunho.', 'Explica cómo guardar el borrador.']) {
    assert.equal(requiresSave(literal), false, literal)
  }
  assert.equal(requiresSave('Fill in the form and save the draft.'), true)
  assert.equal(requiresSave('填写供应商并保存草稿。'), true)
})

test('split negative OCR status does not poison the next affirmative receipt', async () => {
  for (const [goal, negative, positive, label] of [
    ['Guarda el borrador.', ['Borrador no está', 'guardado'], ['Borrador', 'guardado'], 'Guardar'],
    ['Guarda el borrador.', ['El borrador no ha sido', 'guardado'], ['Borrador', 'guardado'], 'Guardar'],
    ['Salve o rascunho.', ['Rascunho não foi', 'salvo'], ['Rascunho', 'salvo'], 'Salvar'],
  ]) {
    const activity = new Activity()
    const wait = [{ name: 'wait', ms: 100 }]
    const save = { name: 'click', [ocrTarget]: label }
    let checked = 0
    const observe = (history, ocrRows, plan = async () => wait) => planWithGoalCheck({
      task: { goal, history, activity, canVerifyGoal: () => true }, visibleState: { ocrRows },
      verifier: { name: 'mock', decide: async () => {
        checked++
        return { choice: 'complete', probability: 0.99 }
      } },
      plan, signal: new AbortController().signal,
    })
    assert.deepEqual(await observe([], [negative]), wait)
    assert.deepEqual(await observe([save], [negative]), wait)
    assert.equal(checked, 0)
    const done = await observe([save], [positive], async () => { throw Error('no plan') })
    assert.equal(done[0].name, 'done')
    assert.equal(checked, 1)
  }
})

test('Portuguese click preposition no does not negate the Spanish button name', () => {
  for (const revision of ['Clique no “Guardar”.', 'Clique no Guardar.', 'Clique no «Guardar borrador».', 'Clique no botão Guardar.']) {
    assert.equal(requiresSave({ originalRequest: 'Click Save draft.', revisions: [revision] }), true, revision)
    assert.equal(requiresSave({ originalRequest: 'Do not save.', revisions: [revision] }), true, revision)
  }
  for (const revision of ['Não clique no “Guardar”.', 'No pulses «Guardar».', 'No guardes el borrador.']) {
    assert.equal(requiresSave({ originalRequest: 'Click Save draft.', revisions: [revision] }), false, revision)
  }
})

test('a coordinated explanatory infinitive is not an independent save instruction', () => {
  for (const text of [
    'Abre el documento y explica cómo editar y guardar el borrador.',
    'Abra o documento e explique como editar e salvar o rascunho.',
    'Explica cómo editar y guardar el borrador.',
    'Explica como editar, revisar y guardar el borrador.',
    'Explique como editar e salvar o rascunho.',
    'Mostre como editar, revisar e salvar o rascunho.',
  ]) {
    assert.equal(requiresSave(text), false, text)
    assert.equal(requiresSave({ originalRequest: 'Do not save.', revisions: [text] }), false, text)
  }
  for (const text of [
    'Abre el documento y guarda el borrador.',
    'Abra o documento e salve o rascunho.',
    'Editar el documento y guardar el borrador.',
    'Editar o documento e salvar o rascunho.',
    'Use o documento como modelo e salvar o rascunho.',
    'Usa el documento como modelo y guardar el borrador.',
    'Explain the steps. Guarda el borrador.',
    'Explique como editar. Salve o rascunho.',
    'Explique como editar e salve o rascunho.',
    'Explica cómo editar y guarda el borrador.',
    'Explica cómo editar y quiero guardar el borrador.',
    'Explique como editar e quero salvar o rascunho.',
  ]) {
    assert.equal(requiresSave(text), true, text)
  }
})
test('mixed-language click revisions still wait for save evidence while explanations can finish', async () => {
  const wait = [{ name: 'wait', ms: 100 }]
  const done = [{ name: 'done', text: 'Explained' }]
  let checks = 0
  const observe = (goal, plan) => planWithGoalCheck({
    task: { goal, activity: new Activity(), history: [], canVerifyGoal: () => true },
    visibleState: { ocrRows: [['Borrador', 'Guardar']] },
    verifier: { name: 'mock', decide: async () => {
      checks++
      return { choice: 'complete', probability: 0.99 }
    } },
    plan, signal: new AbortController().signal,
  })
  const goal = { originalRequest: 'Click Save draft.', revisions: ['Clique no “Guardar”.'] }
  assert.deepEqual(await observe(goal, async () => wait), wait)
  assert.equal(checks, 0)
  for (const text of [
    'Abre el documento y explica cómo editar y guardar el borrador.',
    'Abra o documento e explique como editar e salvar o rascunho.',
  ]) {
    assert.equal((await observe(text, async () => done))[0].name, 'done')
  }
  assert.equal(checks, 2)
})
test('an independent old receipt on a negative OCR row is not treated as fresh after the row changes', async () => {
  for (const [goal, mixed, stale, fresh, label] of [
    ['Salve o rascunho.', ['Rascunho atual não', 'salvo', 'Rascunho 123 salvo'], 'Rascunho 123 salvo', 'Rascunho 124 salvo', 'Salvar'],
    ['Guarda el borrador.', ['Borrador actual no está', 'guardado', 'Borrador 123 guardado'], 'Borrador 123 guardado', 'Borrador 124 guardado', 'Guardar'],
    ['Guarda el borrador.', ['Borrador 123 guardado', 'Borrador actual no', 'está', 'guardado', 'Borrador anterior no guardado'], 'Borrador 123 guardado', 'Borrador 124 guardado', 'Guardar'],
  ]) {
    const activity = new Activity()
    const wait = [{ name: 'wait', ms: 100 }]
    const save = { name: 'click', [ocrTarget]: label }
    let checked = 0
    const observe = (history, ocrRows, plan = async () => wait) => planWithGoalCheck({
      task: { goal, history, activity, canVerifyGoal: () => true }, visibleState: { ocrRows },
      verifier: { name: 'mock', decide: async () => {
        checked++
        return { choice: 'complete', probability: 0.99 }
      } },
      plan, signal: new AbortController().signal,
    })
    assert.deepEqual(await observe([], [mixed]), wait)
    assert.deepEqual(await observe([save], [[stale]]), wait)
    assert.equal(checked, 0, 'unchanged independent receipt cannot justify completion')
    const done = await observe([save], [[fresh]], async () => { throw Error('no plan') })
    assert.equal(done[0].name, 'done')
    assert.equal(checked, 1)
  }
})
