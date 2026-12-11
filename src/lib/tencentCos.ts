import { randomUUID } from 'crypto'
import COS from 'cos-nodejs-sdk-v5'

const PREFIX = process.env.TENCENT_COS_PREFIX || 'asr'

export interface CosUploadTarget {
  key: string
  uploadUrl: string
  objectUrl: string
  expiresIn: number
}

export function isCosConfigured(): boolean {
  return Boolean(
    process.env.TENCENT_COS_BUCKET &&
    process.env.TENCENT_COS_REGION &&
    process.env.TENCENT_ASR_SECRET_ID &&
    process.env.TENCENT_ASR_SECRET_KEY,
  )
}

function getClient(): COS {
  return new COS({
    SecretId: process.env.TENCENT_ASR_SECRET_ID || '',
    SecretKey: process.env.TENCENT_ASR_SECRET_KEY || '',
  })
}

function getBucketConfig() {
  const bucket = process.env.TENCENT_COS_BUCKET || ''
  const region = process.env.TENCENT_COS_REGION || 'ap-shanghai'
  if (!bucket || !region) throw new Error('腾讯云 COS 未配置：需要 TENCENT_COS_BUCKET / TENCENT_COS_REGION')
  return { bucket, region }
}

function extensionOf(fileName: string): string {
  const match = /\.(mp3|wav|m4a|aac|ogg|amr|fla)$/i.exec(fileName)
  return match ? match[1].toLowerCase() : 'm4a'
}

function objectUrl(key: string, method: 'GET' | 'PUT', expires: number): Promise<string> {
  const { bucket, region } = getBucketConfig()
  return new Promise((resolve, reject) => {
    getClient().getObjectUrl(
      { Bucket: bucket, Region: region, Key: key, Method: method, Sign: true, Expires: expires, Protocol: 'https:' },
      (error, data) => {
        if (error || !data?.Url) reject(error || new Error('生成 COS 签名 URL 失败'))
        else resolve(data.Url)
      },
    )
  })
}

/** 生成浏览器直传用的 PUT URL 与 ASR 可读取的 GET URL */
export async function createCosUploadTarget(params: {
  userId: string
  fileName: string
  size: number
}): Promise<CosUploadTarget> {
  if (!isCosConfigured()) throw new Error('腾讯云 COS 未配置')
  if (params.size <= 0) throw new Error('文件为空')

  const key = `${PREFIX}/${params.userId}/${Date.now()}-${randomUUID()}.${extensionOf(params.fileName)}`
  const expiresIn = 3600
  const [uploadUrl, readUrl] = await Promise.all([
    objectUrl(key, 'PUT', 600),
    objectUrl(key, 'GET', expiresIn),
  ])
  return { key, uploadUrl, objectUrl: readUrl, expiresIn }
}

/** 校验 key 是否属于当前用户，防止删除/读取他人对象 */
export function isOwnedCosKey(key: string, userId: string): boolean {
  return key.startsWith(`${PREFIX}/${userId}/`) && !key.includes('..')
}

/** 生成给 ASR 读取的临时 GET URL */
export async function createCosReadUrl(key: string, expiresIn = 3600): Promise<string> {
  return objectUrl(key, 'GET', expiresIn)
}

export async function deleteCosObject(key: string): Promise<void> {
  if (!isCosConfigured()) return
  const { bucket, region } = getBucketConfig()
  await new Promise<void>((resolve, reject) => {
    getClient().deleteObject({ Bucket: bucket, Region: region, Key: key }, error => {
      if (error) reject(error)
      else resolve()
    })
  })
}
