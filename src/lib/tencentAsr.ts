import { createHmac, randomUUID } from 'crypto'
import { DEFAULT_TENCENT_ASR_ENGINE, TENCENT_ASR_HOST } from './tencentAsrShared'

/**
 * 腾讯云实时语音识别 V2 签名（仅服务端使用）。
 * 服务端专用：这里可以引 node 内置模块；客户端只从 tencentAsrShared 取常量。
 */

export interface TencentAsrSignParams {
  secretId: string
  secretKey: string
  appId: string
  engineModelType?: string
  voiceId?: string
  timestamp?: number
  nonceValue?: number
  expiredInSeconds?: number
}

export interface TencentAsrSignedUrl {
  url: string
  voiceId: string
  engineModelType: string
  timestamp: number
  expired: number
}

function nonce(): number {
  return Math.floor(Math.random() * 1_000_000_000) + 1
}

/**
 * 生成腾讯云实时语音识别 V2 的 WebSocket URL。
 * 签名规则：对除 signature 外的全部参数按 key 字典序拼接，
 * 用 SecretKey 做 HMAC-SHA1 后 Base64，最后 URL 编码。
 */
export function buildTencentAsrUrl(input: TencentAsrSignParams): TencentAsrSignedUrl {
  const { secretId, secretKey, appId } = input
  if (!secretId || !secretKey || !appId) {
    throw new Error('腾讯云 ASR 配置不完整：需要 APPID / SecretId / SecretKey')
  }

  const timestamp = input.timestamp ?? Math.floor(Date.now() / 1000)
  const expired = timestamp + (input.expiredInSeconds ?? 600)
  const voiceId = input.voiceId ?? randomUUID()
  const engineModelType = input.engineModelType || DEFAULT_TENCENT_ASR_ENGINE

  const rawParams: Record<string, string> = {
    secretid: secretId,
    timestamp: String(timestamp),
    expired: String(expired),
    nonce: String(input.nonceValue ?? nonce()),
    engine_model_type: engineModelType,
    voice_id: voiceId,
    // 我们固定发送 16k 单声道 PCM；2.0 与基础版引擎都支持
    voice_format: '1',
    needvad: '1',
  }

  const signatureBase = `${TENCENT_ASR_HOST}/asr/v2/${appId}?` + Object.keys(rawParams)
    .sort()
    .map(key => `${key}=${rawParams[key]}`)
    .join('&')

  const signature = createHmac('sha1', secretKey)
    .update(signatureBase)
    .digest('base64')

  const query = Object.keys(rawParams)
    .sort()
    .map(key => `${encodeURIComponent(key)}=${encodeURIComponent(rawParams[key])}`)
    .join('&')

  return {
    url: `wss://${TENCENT_ASR_HOST}/asr/v2/${appId}?${query}&signature=${encodeURIComponent(signature)}`,
    voiceId,
    engineModelType,
    timestamp,
    expired,
  }
}
