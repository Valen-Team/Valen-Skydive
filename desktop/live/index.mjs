import { LiveSession } from './session.mjs'
import { QwenRealtime } from './providers/qwen.mjs'
import {
  DEFAULT_GEMINI_DUPLEX_MODEL,
  GEMINI_LIVE_INTERACTIONS_ENDPOINT,
  isGeminiLiveDuplexModel,
} from './providers/gemini.mjs'
import { GeminiLiveDuplex } from './providers/gemini-duplex.mjs'
import { tagLiveFrame } from '../landmarks.mjs'

export function liveOptions(config, options, nativeImage, capture) {
  if (options.provider === 'qwen') {
    const settings = config.qwenLive
    if (!settings) throw Error('请先配置 DASHSCOPE_API_KEY')
    const inputMode = options.inputMode ?? settings.inputMode
    if (!settings.modes.includes(inputMode)) throw Error('不支持的千问输入方式')
    const { apiKey, model, endpoint, frameIntervalMs, width, height, quality, voice, audioOutput } = settings
    return {
      apiKey,
      model,
      frameIntervalMs,
      endpoint: endpoint + '?model=' + encodeURIComponent(model),
      protocol: new QwenRealtime({ inputMode, voice, audioOutput }, capture),
      tagFrame: (frame, id) => tagLiveFrame(nativeImage, frame, id, { width, height, quality }),
    }
  }
  if (options.provider === 'gemini-duplex') {
    if (!config.geminiKey) throw Error('Gemini Live 需要先配置 Gemini API 密钥')
    const model = options.model || (isGeminiLiveDuplexModel(config.geminiLiveModel) ? config.geminiLiveModel : DEFAULT_GEMINI_DUPLEX_MODEL)
    const thinkingLevel = options.thinkingLevel || config.geminiLiveThinkingLevel || undefined
    return {
      apiKey: config.geminiKey,
      model,
      endpoint: GEMINI_LIVE_INTERACTIONS_ENDPOINT,
      protocol: new GeminiLiveDuplex({ model, voice: options.voice, thinkingLevel }),
      tagFrame: (frame, id) => tagLiveFrame(nativeImage, frame, id),
    }
  }
  if (options.provider && options.provider !== 'gemini') throw Error('未知的实时模型')
  if (!config.geminiKey) throw Error('Gemini Live 需要先配置 Gemini API 密钥')
  if (!config.geminiLiveModel) throw Error('Gemini Live 模型名称无效')
  if (isGeminiLiveDuplexModel(config.geminiLiveModel)) {
    const thinkingLevel = options.thinkingLevel || config.geminiLiveThinkingLevel || undefined
    return {
      apiKey: config.geminiKey,
      model: config.geminiLiveModel,
      endpoint: GEMINI_LIVE_INTERACTIONS_ENDPOINT,
      protocol: new GeminiLiveDuplex({ model: config.geminiLiveModel, thinkingLevel }),
      tagFrame: (frame, id) => tagLiveFrame(nativeImage, frame, id),
    }
  }
  return {
    apiKey: config.geminiKey,
    model: config.geminiLiveModel,
    tagFrame: (frame, id) => tagLiveFrame(nativeImage, frame, id),
  }
}

export { LiveSession }
export { GeminiLiveDuplex }
export { LIVE_INPUT_SAMPLE_RATE } from './session.mjs'
export { submitLiveProposal } from './tools.mjs'
