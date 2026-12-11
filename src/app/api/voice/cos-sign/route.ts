import { NextResponse } from 'next/server'
import { requireAuth } from '@/lib/auth'
import { createCosUploadTarget, isCosConfigured } from '@/lib/tencentCos'

export const dynamic = 'force-dynamic'

// 腾讯云录音文件识别 URL 方式上限：5 小时 / 512MB
const MAX_FILE_BYTES = 512 * 1024 * 1024
const ALLOWED_EXT = /\.(mp3|wav|m4a|aac|ogg|amr|fla)$/i

export async function POST(request: Request) {
  const auth = requireAuth(request)
  if (!auth.success) return auth.response

  if (!isCosConfigured()) {
    return NextResponse.json(
      {
        error: 'COS 未配置：请设置 TENCENT_COS_BUCKET / TENCENT_COS_REGION',
        code: 'COS_NOT_CONFIGURED',
      },
      { status: 501 },
    )
  }

  try {
    const body = await request.json().catch(() => ({}))
    const fileName = String(body.fileName || '')
    const size = Number(body.size || 0)
    if (!ALLOWED_EXT.test(fileName)) {
      return NextResponse.json({ error: '只支持 mp3 / wav / m4a / aac / ogg / amr / fla' }, { status: 400 })
    }
    if (!Number.isFinite(size) || size <= 0) {
      return NextResponse.json({ error: '文件大小不合法' }, { status: 400 })
    }
    if (size > MAX_FILE_BYTES) {
      return NextResponse.json({ error: '文件超过 512MB，请截短后重试' }, { status: 413 })
    }

    const target = await createCosUploadTarget({
      userId: auth.userId,
      fileName,
      size,
    })
    return NextResponse.json(target)
  } catch (error) {
    console.error('[cos-sign] 生成直传签名失败:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '生成 COS 上传签名失败' },
      { status: 502 },
    )
  }
}
