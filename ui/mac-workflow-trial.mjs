export const MAC_BG_TARGET_BUNDLE_ID = 'org.valenteam.open-skydive.mac-bg-target'
export const DEFAULT_MAC_BG_FILL_TEXT = '周五计划 🚀'

const TOTAL_STEPS = 3
const WORKFLOW_CONTROL_RE = /[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u

function parsePositiveInt(raw, max = Number.MAX_SAFE_INTEGER) {
  if (typeof raw === 'number') {
    return Number.isSafeInteger(raw) && raw > 0 && raw <= max ? raw : null
  }
  const s = String(raw ?? '').trim()
  if (!/^\d+$/.test(s)) return null
  const n = Number(s)
  return Number.isSafeInteger(n) && n > 0 && n <= max ? n : null
}

function isValidFillText(value) {
  return (
    typeof value === 'string' &&
    Boolean(value.trim()) &&
    value.length <= 200 &&
    value.isWellFormed() &&
    !WORKFLOW_CONTROL_RE.test(value)
  )
}

export function buildMacWorkflowTrialRequest({ pid, windowId, text = DEFAULT_MAC_BG_FILL_TEXT } = {}) {
  const parsedPid = parsePositiveInt(pid, 0x7fffffff)
  if (!parsedPid) return { ok: false, errorCode: 'invalid-pid' }
  const parsedWindowId = parsePositiveInt(windowId)
  if (!parsedWindowId) return { ok: false, errorCode: 'invalid-window-id' }
  if (!isValidFillText(text)) return { ok: false, errorCode: 'invalid-text' }
  return {
    ok: true,
    request: {
      pid: parsedPid,
      windowId: parsedWindowId,
      bundleId: MAC_BG_TARGET_BUNDLE_ID,
      steps: [
        { operation: 'fill', nativeId: 'bg.target.field', text },
        {
          operation: 'toggle',
          nativeId: 'bg.sync.checkbox',
          title: 'Enable background sync',
          desired: true,
        },
        {
          operation: 'press',
          nativeId: 'bg.increment.button',
          title: 'Increment counter',
          verifyId: 'bg.counter.label',
          expected: 'count=1',
        },
      ],
    },
  }
}

export function formatMacWorkflowDraftError(errorCode, pick) {
  if (errorCode === 'invalid-pid') {
    return pick(
      'Enter a valid positive integer target PID.',
      '请输入有效的正整数目标 PID。',
      'Introduce un PID de destino entero positivo válido.',
    )
  }
  if (errorCode === 'invalid-window-id') {
    return pick(
      'Enter a valid positive integer window ID.',
      '请输入有效的正整数窗口 ID。',
      'Introduce un ID de ventana entero positivo válido.',
    )
  }
  return pick(
    'Enter 1 to 200 characters on a single line without control characters.',
    '请输入 1 至 200 个字符的单行文本（不含控制字符）。',
    'Introduce de 1 a 200 caracteres en una sola línea sin caracteres de control.',
  )
}

export function formatMacWorkflowSteps(requestOrText, pick) {
  const text =
    typeof requestOrText === 'string'
      ? requestOrText
      : (requestOrText?.steps?.[0]?.text ?? DEFAULT_MAC_BG_FILL_TEXT)
  const shown = text.length > 48 ? `${text.slice(0, 48)}…` : text
  return [
    pick(
      `Fill bg.target.field with "${shown}"`,
      `填写 bg.target.field：“${shown}”`,
      `Rellenar bg.target.field con "${shown}"`,
    ),
    pick(
      'Toggle bg.sync.checkbox ("Enable background sync") to checked',
      '勾选 bg.sync.checkbox（"Enable background sync"）',
      'Marcar bg.sync.checkbox ("Enable background sync")',
    ),
    pick(
      'Press bg.increment.button ("Increment counter") and verify bg.counter.label equals count=1',
      '点击 bg.increment.button（"Increment counter"），并核对 bg.counter.label 为 count=1',
      'Pulsar bg.increment.button ("Increment counter") y verificar que bg.counter.label sea count=1',
    ),
  ]
}

export function formatMacWorkflowOutcome(result, pick) {
  if (!result || typeof result !== 'object') {
    return {
      tone: 'neutral',
      text: pick(
        'No trial run yet. Confirm the preview in the native sheet and return to the foreground app within 10 seconds.',
        '尚未运行试用。请在系统确认框核对预览，并在 10 秒内返回原前台应用。',
        'Aún no se ha ejecutado la prueba. Confirma la vista previa en el diálogo nativo y vuelve a la app en primer plano en 10 segundos.',
      ),
    }
  }
  if (result.error) {
    return {
      tone: 'error',
      text: pick(
        `Not executed: ${result.error} · 0/${TOTAL_STEPS} verified · 0 attempts · no retry, no foreground fallback.`,
        `未执行：${result.error} · 已验证 0/${TOTAL_STEPS} · 已派发 0 次 · 不重试、不回退前台。`,
        `No ejecutado: ${result.error} · 0/${TOTAL_STEPS} verificados · 0 intentos · sin reintento ni retorno al primer plano.`,
      ),
    }
  }
  const completed = Number.isInteger(result.completed) ? result.completed : 0
  const attempts = Number.isInteger(result.attempts) ? result.attempts : 0
  const reason = result.reason ? String(result.reason) : 'unknown'
  const fallback = result.fallback === 'none' ? 'none' : String(result.fallback || 'none')
  if (result.outcome === 'verified') {
    return {
      tone: 'ok',
      text: pick(
        `Verified · ${completed}/${TOTAL_STEPS} steps · ${attempts} attempts · ${reason} · fallback: ${fallback}.`,
        `已验证 · ${completed}/${TOTAL_STEPS} 步 · 已派发 ${attempts} 次 · ${reason} · 回退：${fallback}。`,
        `Verificado · ${completed}/${TOTAL_STEPS} pasos · ${attempts} intentos · ${reason} · retorno: ${fallback}.`,
      ),
    }
  }
  if (result.outcome === 'unknown') {
    return {
      tone: 'warn',
      text: pick(
        `Unknown outcome · ${completed}/${TOTAL_STEPS} verified · ${attempts} attempts · ${reason} · fallback: ${fallback}. Inspect the target window before trying again; open-skydive will not retry or fall back to the foreground.`,
        `结果不确定 · 已验证 ${completed}/${TOTAL_STEPS} 步 · 已派发 ${attempts} 次 · ${reason} · 回退：${fallback}。请先检查目标窗口再重试；不会自动重试或回退到前台。`,
        `Resultado incierto · ${completed}/${TOTAL_STEPS} verificados · ${attempts} intentos · ${reason} · retorno: ${fallback}. Inspecciona la ventana de destino antes de reintentar; no se reintentará ni volverá al primer plano.`,
      ),
    }
  }
  return {
    tone: 'stopped',
    text: pick(
      `Stopped · ${completed}/${TOTAL_STEPS} verified · ${attempts} attempts · ${reason} · fallback: ${fallback}. Remaining steps were not sent.`,
      `已停止 · 已验证 ${completed}/${TOTAL_STEPS} 步 · 已派发 ${attempts} 次 · ${reason} · 回退：${fallback}。后续步骤未执行。`,
      `Detenido · ${completed}/${TOTAL_STEPS} verificados · ${attempts} intentos · ${reason} · retorno: ${fallback}. No se enviaron los pasos restantes.`,
    ),
  }
}

export function createMacWorkflowTrialController({ call, onChange = () => {} } = {}) {
  let supported = false
  let optedIn = false
  let running = false
  let stopRequested = false
  let lastResult = null
  let errorCode = null
  let draft = { pid: '', windowId: '', text: DEFAULT_MAC_BG_FILL_TEXT }
  let runSeq = 0

  function snapshot() {
    return {
      supported,
      optedIn,
      running,
      stopRequested,
      lastResult,
      errorCode,
      draft: { ...draft },
      bundleId: MAC_BG_TARGET_BUNDLE_ID,
      totalSteps: TOTAL_STEPS,
    }
  }

  function emit() {
    const state = snapshot()
    onChange(state)
    return state
  }

  function requestStop() {
    if (!running || stopRequested) return snapshot()
    stopRequested = true
    emit()
    Promise.resolve()
      .then(() => call('macBackground', { action: 'stopWorkflow' }))
      .catch(() => {})
    return snapshot()
  }

  return {
    getState: snapshot,
    setSupported(nextSupported) {
      const value = Boolean(nextSupported)
      if (value === supported) return snapshot()
      supported = value
      if (!supported) {
        if (running) requestStop()
        optedIn = false
      }
      return emit()
    },
    setOptedIn(nextOptedIn) {
      const value = Boolean(nextOptedIn) && supported
      if (value === optedIn) return snapshot()
      optedIn = value
      if (!optedIn && running) requestStop()
      return emit()
    },
    updateDraft(patch = {}) {
      draft = {
        pid: patch.pid !== undefined ? String(patch.pid) : draft.pid,
        windowId: patch.windowId !== undefined ? String(patch.windowId) : draft.windowId,
        text: patch.text !== undefined ? String(patch.text) : draft.text,
      }
      errorCode = null
      return emit()
    },
    async start(overrideDraft) {
      if (overrideDraft) {
        draft = {
          pid: overrideDraft.pid !== undefined ? String(overrideDraft.pid) : draft.pid,
          windowId:
            overrideDraft.windowId !== undefined ? String(overrideDraft.windowId) : draft.windowId,
          text: overrideDraft.text !== undefined ? String(overrideDraft.text) : draft.text,
        }
      }
      if (!supported || !optedIn || running) return null
      const built = buildMacWorkflowTrialRequest(draft)
      if (!built.ok) {
        errorCode = built.errorCode
        emit()
        return null
      }
      const request = structuredClone(built.request)
      const seq = ++runSeq
      errorCode = null
      stopRequested = false
      running = true
      emit()
      try {
        const res = await call('macBackground', { action: 'workflow', request })
        if (seq === runSeq) {
          lastResult =
            res && typeof res === 'object'
              ? res
              : { outcome: 'failed', reason: 'invalid-response', completed: 0, attempts: 0, fallback: 'none' }
        }
        return lastResult
      } catch (err) {
        const message = err?.message || String(err || '已取消原生操作')
        if (seq === runSeq) lastResult = { error: message }
        return lastResult
      } finally {
        if (seq === runSeq) {
          running = false
          stopRequested = false
          emit()
        }
      }
    },
    stop: requestStop,
  }
}
