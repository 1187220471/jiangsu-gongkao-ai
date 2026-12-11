/** 音频解码失败时，给用户可执行的提示 */
export function audioDecodeErrorMessage(file: { name?: string; type?: string }): string {
  const name = file.name || ''
  const type = file.type || ''
  const isM4a = /\.m4a$/i.test(name) || /m4a|mp4/i.test(type)
  if (isM4a) {
    return '这个 m4a 无法解码：可能是 ALAC/AMR 编码。请使用 AAC 编码的 m4a，或转成 mp3/wav 后重试。'
  }
  return '音频解码失败：浏览器不支持该编码，请转成 mp3/wav 后重试。'
}

/** 腾讯云 ASR 2.0 错误码 → 用户能看懂的提示 */
export function tencentAsrErrorMessage(code: number | string, message?: string): string {
  const value = Number(code)
  const raw = message || '未知错误'
  if (value === 4002) return '语音识别鉴权失败，请检查 TENCENT_ASR_SECRET_ID / TENCENT_ASR_SECRET_KEY（SecretKey）。'
  if (value === 4003) return '腾讯云语音识别服务未开通，请先在控制台开通 ASR。'
  if (value === 4004) return '语音识别资源包已耗尽，请购买资源包或开启后付费。'
  if (value === 4005) return '腾讯云账户欠费，语音识别已暂停，请充值。'
  if (value === 4006) return '语音识别并发已满，请稍后重试。'
  if (value === 4007) return '音频解码失败，请确认发送的是 16k 单声道 PCM。'
  if (value === 4008) return '音频发送间隔过长，请检查麦克风或网络后重试。'
  if (value === 4000) return '音频发送过快，请保持约 1:1 实时速率。'
  if (value === 4001) return `语音识别参数不合法：${raw}`
  if (value === 5000 || value === 5001 || value === 5002) return '语音服务暂时波动，请重试一次。'
  if (value === 6001) return '当前网络被识别为境外，请关闭代理后重试。'
  return `语音识别失败：[${code || '未知'}] ${raw}`
}
