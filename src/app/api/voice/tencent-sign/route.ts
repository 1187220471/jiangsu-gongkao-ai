import { NextResponse } from 'next/server'
import { requireAuth } from '@/lib/auth'
import { buildTencentAsrUrl } from '@/lib/tencentAsr'
import { isPaidEngine } from '@/lib/tencentAsrShared'

export const dynamic = 'force-dynamic'

/**
 * 为浏览器下发腾讯云 ASR 2.0 WebSocket 签名 URL。
 * SecretKey 只在服务端使用，不返回给前端。
 */
export async function GET(request: Request) {
  const auth = requireAuth(request)
  if (!auth.success) return auth.response

  const secretId = process.env.TENCENT_ASR_SECRET_ID || ''
  const secretKey = process.env.TENCENT_ASR_SECRET_KEY || ''
  const appId = process.env.TENCENT_ASR_APPID || ''
  const engineModelType = process.env.TENCENT_ASR_ENGINE_MODEL_TYPE || undefined

  if (!secretId || !secretKey || !appId) {
    return NextResponse.json(
      { error: '腾讯云语音识别配置不完整：请设置 APPID / SECRET_ID / SECRET_KEY。APPID 是 10 位数字，在控制台右上角头像 → 账号信息查看，不是 SecretId' },
      { status: 500 },
    )
  }

  try {
    const signed = buildTencentAsrUrl({ secretId, secretKey, appId, engineModelType })
    return NextResponse.json({
      ...signed,
      // 前端可据此提示“当前为大模型2.0，按量计费”
      paidEngine: isPaidEngine(signed.engineModelType),
    })
  } catch (error) {
    console.error('[tencent-sign] 生成签名失败:', error)
    return NextResponse.json({ error: '生成语音识别签名失败' }, { status: 500 })
  }
}
