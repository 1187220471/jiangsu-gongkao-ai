import { createHash, createHmac } from 'crypto'

const HOST = 'asr.tencentcloudapi.com'
const SERVICE = 'asr'
const VERSION = '2019-06-14'
const DEFAULT_REGION = 'ap-shanghai'

export interface TencentAsrFileConfig {
  secretId: string
  secretKey: string
  region?: string
  engineModelType?: string
}

export interface TencentAsrTaskStatus {
  status: number
  statusStr: string
  text: string
  error?: string
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function hmac(key: string | Buffer, value: string): Buffer {
  return createHmac('sha256', key).update(value).digest()
}

/**
 * 腾讯云 API 3.0 签名（TC3-HMAC-SHA256）。
 * 单独导出便于测试，不依赖网络。
 */
export function buildTc3Headers(params: {
  secretId: string
  secretKey: string
  action: string
  payload: string
  region?: string
  timestamp?: number
}): Record<string, string> {
  const timestamp = params.timestamp ?? Math.floor(Date.now() / 1000)
  const date = new Date(timestamp * 1000).toISOString().slice(0, 10)
  const contentType = 'application/json; charset=utf-8'
  const canonicalHeaders = `content-type:${contentType}\nhost:${HOST}\n`
  const signedHeaders = 'content-type;host'
  const canonicalRequest = `POST\n/\n\n${canonicalHeaders}\n${signedHeaders}\n${sha256Hex(params.payload)}`
  const credentialScope = `${date}/${SERVICE}/tc3_request`
  const stringToSign = `TC3-HMAC-SHA256\n${timestamp}\n${credentialScope}\n${sha256Hex(canonicalRequest)}`

  const secretDate = hmac(`TC3${params.secretKey}`, date)
  const secretService = hmac(secretDate, SERVICE)
  const secretSigning = hmac(secretService, 'tc3_request')
  const signature = hmac(secretSigning, stringToSign).toString('hex')

  return {
    Authorization: `TC3-HMAC-SHA256 Credential=${params.secretId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    'Content-Type': contentType,
    Host: HOST,
    'X-TC-Action': params.action,
    'X-TC-Version': VERSION,
    'X-TC-Timestamp': String(timestamp),
    'X-TC-Region': params.region || DEFAULT_REGION,
  }
}

async function callApi(
  config: TencentAsrFileConfig,
  action: string,
  payload: Record<string, unknown>,
): Promise<any> {
  const body = JSON.stringify(payload)
  const headers = buildTc3Headers({
    secretId: config.secretId,
    secretKey: config.secretKey,
    action,
    payload: body,
    region: config.region,
  })

  const response = await fetch(`https://${HOST}`, {
    method: 'POST',
    headers,
    body,
  })
  const json = await response.json().catch(() => null)
  const error = json?.Response?.Error
  if (!response.ok || error) {
    const code = error?.Code || response.status
    const message = error?.Message || '腾讯云接口调用失败'
    throw new Error(`[${code}] ${message}`)
  }
  return json.Response
}

function parseTaskId(result: any): number {
  const taskId = Number(result?.Data?.TaskId ?? result?.TaskId)
  if (!Number.isFinite(taskId) || taskId <= 0) {
    throw new Error('腾讯云未返回有效 TaskId')
  }
  return taskId
}

/** 提交录音文件识别任务（直接传音频二进制，≤5MB），返回 TaskId */
export async function createTencentAsrTask(
  config: TencentAsrFileConfig,
  audio: Buffer,
): Promise<number> {
  const result = await callApi(config, 'CreateRecTask', {
    EngineModelType: config.engineModelType || '16k_zh',
    ChannelNum: 1,
    ResTextFormat: 0,
    SourceType: 1,
    Data: audio.toString('base64'),
    DataLen: audio.length,
  })
  return parseTaskId(result)
}

/** 提交录音文件识别任务（COS 签名 URL），返回 TaskId */
export async function createTencentAsrTaskFromUrl(
  config: TencentAsrFileConfig,
  url: string,
): Promise<number> {
  const result = await callApi(config, 'CreateRecTask', {
    EngineModelType: config.engineModelType || '16k_zh',
    ChannelNum: 1,
    ResTextFormat: 0,
    SourceType: 0,
    Url: url,
  })
  return parseTaskId(result)
}

/** 查询任务状态；Status: 0 等待、1 执行中、2 成功、3 失败 */
export async function describeTencentAsrTask(
  config: TencentAsrFileConfig,
  taskId: number,
): Promise<TencentAsrTaskStatus> {
  const result = await callApi(config, 'DescribeTaskStatus', { TaskId: taskId })
  const data = result?.Data || {}
  const status = Number(data.Status ?? -1)
  return {
    status,
    statusStr: String(data.StatusStr || ''),
    text: status === 2 ? parseTencentFileResult(String(data.Result || ''), data.ResultDetail) : '',
    error: status === 3 ? String(data.ErrorMsg || '识别失败') : undefined,
  }
}

/** 去掉 [开始,结束,说话人] 前缀，按行合并 */
export function parseTencentFileResult(result: string, resultDetail?: unknown): string {
  if (!result && Array.isArray(resultDetail)) {
    return resultDetail
      .map((item: any) => item?.FinalSentence || item?.Sentence || '')
      .filter(Boolean)
      .join('')
  }
  return result
    .split('\n')
    .map(line => line.replace(/^\[[^\]]*\]\s*/, '').trim())
    .filter(Boolean)
    .join('')
}
