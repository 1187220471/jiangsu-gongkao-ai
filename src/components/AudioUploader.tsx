'use client'

import { useEffect, useRef, useState } from 'react'

interface AudioUploaderProps {
  onTranscript: (text: string) => void
  disabled?: boolean
}

const MAX_FILE_MB = 512
const FALLBACK_FILE_MB = 4
const POLL_INTERVAL = 2000
const MAX_WAIT_MS = 10 * 60 * 1000

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/** COS 直传：用 XHR 才能拿到上传进度 */
function uploadToCos(file: File, url: string, onProgress: (percent: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', url)
    xhr.upload.onprogress = event => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100))
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve()
      else reject(new Error(`COS 上传失败（${xhr.status}）：请检查桶的 CORS 是否允许 PUT`))
    }
    xhr.onerror = () => reject(new Error('COS 上传失败：请检查桶的 CORS 是否允许 PUT'))
    xhr.send(file)
  })
}

/**
 * 上传录音 → COS 直传 → 腾讯云录音文件识别（异步任务）。
 * 大文件不再经过 Vercel；COS 未配置时，≤4MB 回落到服务端直传。
 */
export default function AudioUploader({ onTranscript, disabled }: AudioUploaderProps) {
  const [isUploading, setIsUploading] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const [resultText, setResultText] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const abortRef = useRef(false)

  useEffect(() => {
    return () => { abortRef.current = true }
  }, [])

  const authHeaders = (json = false): Record<string, string> => {
    const token = localStorage.getItem('token')
    const headers: Record<string, string> = {}
    if (token) headers.Authorization = `Bearer ${token}`
    if (json) headers['Content-Type'] = 'application/json'
    return headers
  }

  const pollTask = async (taskId: number, key?: string) => {
    const startedAt = Date.now()
    setProgress('已提交，正在识别...')

    while (!abortRef.current) {
      if (Date.now() - startedAt > MAX_WAIT_MS) {
        throw new Error('识别超时，请稍后重试或换一个更短的录音')
      }
      await sleep(POLL_INTERVAL)
      if (abortRef.current) break

      const query = new URLSearchParams({ taskId: String(taskId) })
      if (key) query.set('key', key)
      const statusRes = await fetch(`/api/voice/tencent-file?${query.toString()}`, {
        headers: authHeaders(),
      })
      const statusData = await statusRes.json().catch(() => ({}))
      if (!statusRes.ok) throw new Error(statusData.error || '查询识别结果失败')

      if (statusData.status === 2) {
        const text = String(statusData.text || '').trim()
        if (!text) throw new Error('识别完成，但没有识别到文字')
        setResultText(text)
        setProgress('识别完成')
        onTranscript(text)
        return
      }
      if (statusData.status === 3) throw new Error(statusData.error || '录音识别失败')

      setProgress(`识别中...${Math.floor((Date.now() - startedAt) / 1000)}s`)
    }

    setProgress('已取消')
  }

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    setError('')
    setResultText('')

    if (file.size > MAX_FILE_MB * 1024 * 1024) {
      setError(`文件超过 ${MAX_FILE_MB}MB，请截短后重试`)
      if (inputRef.current) inputRef.current.value = ''
      return
    }

    setIsUploading(true)
    setProgress('正在准备上传...')
    abortRef.current = false

    try {
      // 1. 申请 COS 直传签名
      const signRes = await fetch('/api/voice/cos-sign', {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify({ fileName: file.name, size: file.size }),
      })
      const signData = await signRes.json().catch(() => ({}))

      if (signRes.status === 501 && signData.code === 'COS_NOT_CONFIGURED') {
        // 兜底：COS 未配置时，小文件仍走服务端直传
        if (file.size > FALLBACK_FILE_MB * 1024 * 1024) {
          throw new Error(`COS 未配置，当前只能上传 ${FALLBACK_FILE_MB}MB 以内的文件`)
        }
        setProgress('正在上传...')
        const formData = new FormData()
        formData.append('file', file)
        const createRes = await fetch('/api/voice/tencent-file', {
          method: 'POST',
          headers: authHeaders(),
          body: formData,
        })
        const createData = await createRes.json().catch(() => ({}))
        if (!createRes.ok || !createData.taskId) throw new Error(createData.error || '提交识别任务失败')
        await pollTask(createData.taskId)
        return
      }

      if (!signRes.ok || !signData.uploadUrl) {
        throw new Error(signData.error || '获取 COS 上传签名失败')
      }

      // 2. 浏览器直传 COS，不经过 Vercel
      await uploadToCos(file, signData.uploadUrl, percent => {
        setProgress(percent < 100 ? `上传中 ${percent}%` : '上传完成，正在提交识别...')
      })
      if (abortRef.current) return

      // 3. 提交 COS 对象给录音文件识别
      const createRes = await fetch('/api/voice/tencent-file', {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify({ key: signData.key }),
      })
      const createData = await createRes.json().catch(() => ({}))
      if (!createRes.ok || !createData.taskId) throw new Error(createData.error || '提交识别任务失败')

      await pollTask(createData.taskId, signData.key)
    } catch (err: any) {
      setError(err?.message || '录音识别失败')
      setProgress('')
    } finally {
      setIsUploading(false)
      if (inputRef.current) inputRef.current.value = ''
      setTimeout(() => setProgress(''), 3000)
    }
  }

  const handleCancel = () => {
    abortRef.current = true
    setProgress('已取消')
  }

  return (
    <div className="inline-flex flex-col items-start gap-1">
      <div className="inline-flex items-center gap-2">
        <input
          ref={inputRef}
          type="file"
          accept=".mp3,.wav,.m4a,.aac,.ogg,.amr,.fla,audio/mpeg,audio/wav,audio/mp4,audio/x-m4a,audio/ogg,audio/*"
          onChange={handleFileSelect}
          disabled={disabled || isUploading}
          className="hidden"
          id="audio-upload"
        />
        <label
          htmlFor="audio-upload"
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
            disabled || isUploading
              ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
              : 'bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100'
          }`}
        >
          {isUploading ? (
            <>
              <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
              </svg>
              {progress || '识别中...'}
            </>
          ) : (
            <>
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
              </svg>
              上传录音
            </>
          )}
        </label>
        {isUploading && (
          <button
            onClick={handleCancel}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium bg-red-100 text-red-700 border border-red-200 hover:bg-red-200 transition-colors"
          >
            <span className="w-2 h-2 bg-red-500 rounded-full" />
            取消
          </button>
        )}
      </div>

      <p className="text-xs text-slate-400">
        支持 mp3 / wav / m4a / aac / ogg / amr / fla，单文件 ≤ {MAX_FILE_MB}MB
      </p>

      {error && (
        <div className="max-w-md text-xs text-red-600 bg-red-50 px-2 py-1 rounded border border-red-200">
          {error}
        </div>
      )}

      {resultText && (
        <div className="max-w-md text-xs text-slate-500 bg-slate-50 px-2 py-1 rounded border border-slate-200">
          <span className="text-blue-600 font-medium">识别结果：</span>
          {resultText}
        </div>
      )}
    </div>
  )
}
