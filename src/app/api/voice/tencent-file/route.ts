import { NextResponse } from 'next/server'
import { requireAuth } from '@/lib/auth'
import { createTencentAsrTask, createTencentAsrTaskFromUrl, describeTencentAsrTask } from '@/lib/tencentAsrFile'
import { createCosReadUrl, deleteCosObject, isCosConfigured, isOwnedCosKey } from '@/lib/tencentCos'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// Vercel 请求体上限约 4.5MB，留出 multipart 开销
const MAX_FILE_BYTES = 4 * 1024 * 1024

function getConfig() {
  const secretId = process.env.TENCENT_ASR_SECRET_ID || ''
  const secretKey = process.env.TENCENT_ASR_SECRET_KEY || ''
  if (!secretId || !secretKey) {
    throw new Error('腾讯云语音识别配置不完整：请设置 TENCENT_ASR_SECRET_ID / TENCENT_ASR_SECRET_KEY')
  }
  return {
    secretId,
    secretKey,
    engineModelType: process.env.TENCENT_ASR_ENGINE_MODEL_TYPE || '16k_zh',
  }
}

export async function POST(request: Request) {
  const auth = requireAuth(request)
  if (!auth.success) return auth.response

  try {
    const contentType = request.headers.get('content-type') || ''

    // 新链路：浏览器已直传 COS，这里只提交对象 key
    if (contentType.includes('application/json')) {
      const body = await request.json().catch(() => ({}))
      const key = String(body.key || '')
      if (!key) return NextResponse.json({ error: '缺少 COS 对象 key' }, { status: 400 })
      if (!isOwnedCosKey(key, auth.userId)) {
        return NextResponse.json({ error: '无权访问该对象' }, { status: 403 })
      }
      if (!isCosConfigured()) {
        return NextResponse.json({ error: 'COS 未配置' }, { status: 501 })
      }
      try {
        const url = await createCosReadUrl(key)
        const taskId = await createTencentAsrTaskFromUrl(getConfig(), url)
        return NextResponse.json({ taskId, key })
      } catch (error) {
        // 创建任务失败时清理刚上传的对象，避免产生孤儿文件
        deleteCosObject(key).catch(() => {})
        throw error
      }
    }

    // 兜底：≤4MB 直接上传，兼容未配置 COS 的环境
    const form = await request.formData()
    const file = form.get('file')
    if (!(file instanceof File)) {
      return NextResponse.json({ error: '没有收到音频文件' }, { status: 400 })
    }
    if (file.size === 0) {
      return NextResponse.json({ error: '音频文件为空' }, { status: 400 })
    }
    if (file.size > MAX_FILE_BYTES) {
      return NextResponse.json(
        { error: `文件超过 ${MAX_FILE_BYTES / 1024 / 1024}MB，请压缩后重试` },
        { status: 413 },
      )
    }

    const audio = Buffer.from(await file.arrayBuffer())
    const taskId = await createTencentAsrTask(getConfig(), audio)
    return NextResponse.json({ taskId })
  } catch (error) {
    console.error('[tencent-file] 创建任务失败:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '创建录音识别任务失败' },
      { status: 502 },
    )
  }
}

export async function GET(request: Request) {
  const auth = requireAuth(request)
  if (!auth.success) return auth.response

  try {
    const params = new URL(request.url).searchParams
    const taskId = Number(params.get('taskId'))
    if (!Number.isInteger(taskId) || taskId <= 0) {
      return NextResponse.json({ error: 'taskId 不合法' }, { status: 400 })
    }
    const key = params.get('key') || ''
    if (key && !isOwnedCosKey(key, auth.userId)) {
      return NextResponse.json({ error: '无权访问该对象' }, { status: 403 })
    }

    const result = await describeTencentAsrTask(getConfig(), taskId)

    // 识别成功或失败后删除 COS 临时对象；等待/执行中不删
    if (key && (result.status === 2 || result.status === 3)) {
      deleteCosObject(key).catch(error => console.warn('[tencent-file] 删除 COS 对象失败:', error))
    }

    return NextResponse.json(result)
  } catch (error) {
    console.error('[tencent-file] 查询任务失败:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '查询录音识别任务失败' },
      { status: 502 },
    )
  }
}
