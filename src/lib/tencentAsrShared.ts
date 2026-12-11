/**
 * 纯常量与纯判断，可安全被客户端组件引用。
 * 这里不要放任何 node 内置模块。
 */

export const TENCENT_ASR_HOST = 'asr.cloud.tencent.com'

/** 大模型 2.0 引擎（无免费额度）。想零成本试跑改成 16k_zh（每月免费 5 小时） */
export const DEFAULT_TENCENT_ASR_ENGINE = '16k_zh_en_2.0'

/** 有免费额度的引擎 */
export const FREE_TIER_ENGINES = ['16k_zh', '8k_zh', '16k_en', '16k_yue']

/** 引擎是否属于大模型 2.0（按量计费、无免费额度） */
export function isPaidEngine(engine: string): boolean {
  return /_2\.0$/.test(engine) || engine === 'bigmodel' || engine === 'hy_3.0'
}


export interface TencentAsrMessage {
  code: number
  message: string
  text: string
  final: boolean
  sliceType: number | null
  index: number | null
}

function textFromSentences(sentences: any): string {
  if (!sentences) return ''
  const list = Array.isArray(sentences) ? sentences : [sentences]
  return list.map((item: any) => item?.sentence || item?.text || '').filter(Boolean).join('')
}

function textFromResult(result: any): string {
  if (!result) return ''
  const list = Array.isArray(result) ? result : [result]
  return list.map((item: any) => item?.voice_text_str || item?.sentence || '').filter(Boolean).join('')
}

/**
 * 解析腾讯云 V2 的返回。
 * 普通模式是 result.voice_text_str；说话人分离模式可能是 result 数组或 sentences。
 */
export function parseTencentAsrMessage(data: any): TencentAsrMessage {
  const first = Array.isArray(data?.result) ? data.result[0] : data?.result
  return {
    code: Number(data?.code ?? 0),
    message: String(data?.message || ''),
    text: textFromSentences(data?.sentences) || textFromResult(data?.result),
    final: data?.final === 1,
    sliceType: typeof first?.slice_type === 'number' ? first.slice_type : null,
    index: typeof first?.index === 'number' ? first.index : null,
  }
}

/**
 * 合并分片文本。
 * slice_type: 0=开始，1=中间，2=本片结束；只有 2 才把当前分片固化进 completed。
 * 这样多分片不会互相覆盖，也不会重复。
 */
export function mergeTencentAsrText(
  completed: string,
  text: string,
  sliceType: number | null,
): { full: string; completed: string } {
  const full = completed + text
  return { full, completed: sliceType === 2 ? full : completed }
}


export interface TencentAsrSliceState {
  completed: string
  slice: string
  index: number | null
}

export function emptyTencentAsrSliceState(): TencentAsrSliceState {
  return { completed: '', slice: '', index: null }
}

/**
 * 按腾讯云 V2 的 slice_type 合并文本：
 * - 新分片（slice_type=0 或 index 变化）重置当前分片，避免把上一片再拼一次；
 * - 同一分片内 voice_text_str 是累计值，只取增量；
 * - slice_type=2 时把当前分片固化到 completed。
 */
export function mergeTencentAsrSlice(
  state: TencentAsrSliceState,
  message: TencentAsrMessage,
): { state: TencentAsrSliceState; fullText: string; newPart: string } {
  if (!message.text) return { state, fullText: state.completed + state.slice, newPart: '' }

  const isNewSlice = message.sliceType === 0
    || (message.index !== null && state.index !== null && message.index !== state.index)
  const previousSlice = isNewSlice ? '' : state.slice
  let newPart = ''
  if (message.text.startsWith(previousSlice)) {
    newPart = message.text.slice(previousSlice.length)
  } else if (!previousSlice.startsWith(message.text)) {
    newPart = message.text
  }

  const fullText = state.completed + message.text
  if (message.sliceType === 2) {
    return {
      state: { completed: fullText, slice: '', index: null },
      fullText,
      newPart,
    }
  }
  return {
    state: { completed: state.completed, slice: message.text, index: message.index ?? state.index },
    fullText,
    newPart,
  }
}
