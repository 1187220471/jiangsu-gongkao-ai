'use client'

import { useState, useRef, useCallback, useEffect } from 'react'
import { getAuthHeaders } from '@/lib/auth'
import { tencentAsrErrorMessage } from '@/lib/audioErrors'
import { emptyTencentAsrSliceState, isPaidEngine, mergeTencentAsrSlice, parseTencentAsrMessage, type TencentAsrSliceState } from '@/lib/tencentAsrShared'

interface VoiceInputProps {
  onTranscript: (text: string) => void
  disabled?: boolean
  onRecordingChange?: (recording: boolean) => void
}

/**
 * 计算增量文本：只按“公共前缀”截取，避免最长公共后缀在跨分片时重复拼接。
 * 正常情况下 current 是 last 的扩展；若服务端改写导致回退，则暂不追加。
 */
function getIncrementalText(last: string, current: string): string {
  if (!last) return current
  if (current.startsWith(last)) return current.slice(last.length)
  if (last.startsWith(current)) return ''
  let common = 0
  const min = Math.min(last.length, current.length)
  while (common < min && last[common] === current[common]) common++
  return current.slice(common)
}

export default function VoiceInput({ onTranscript, disabled, onRecordingChange }: VoiceInputProps) {
  // 录音状态：idle / recording / paused
  const [recordingState, setRecordingState] = useState<'idle' | 'recording' | 'paused'>('idle')
  const [transcript, setTranscript] = useState('')
  const [error, setError] = useState('')
  const [engine, setEngine] = useState<'tencent' | 'browser'>('tencent')
  const [elapsedTime, setElapsedTime] = useState(0)
  // 当前引擎是否按量计费（大模型2.0 无免费额度）
  const [paidEngine, setPaidEngine] = useState<boolean | null>(null)
  const [engineName, setEngineName] = useState('')

  // Refs
  const recognitionRef = useRef<any>(null)
  const timerRef = useRef<NodeJS.Timeout | null>(null)
  const pauseStartRef = useRef<number>(0)    // 暂停开始时间，用于计算暂停时长
  const totalPauseRef = useRef<number>(0)    // 累计暂停时长
  const startTimeRef = useRef<number>(0)
  const wsRef = useRef<WebSocket | null>(null)
  const audioContextRef = useRef<AudioContext | null>(null)
  const processorRef = useRef<ScriptProcessorNode | null>(null)
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null)
  const streamRef = useRef<MediaStream | null>(null)  // 保存 MediaStream 以便暂停后恢复
  const fullTextRef = useRef<string>('')
  const lastTextRef = useRef<string>('')
  // 暂停/恢复时需要跨会话累积文本
  const accumulatedTextRef = useRef<string>('')
  // 是否正在主动暂停（区分"用户点暂停"和"腾讯云 WS 自动 close"）
  const pausingRef = useRef<boolean>(false)
  // 录音状态 ref（供 WS 回调使用，避免闭包陈旧值）
  const recordingStateRef = useRef<'idle' | 'recording' | 'paused'>('idle')
  // 是否已给出致命错误（避免 onclose 用“连接已关闭”覆盖友好提示）
  const fatalErrorRef = useRef<boolean>(false)
  const finalizeDoneRef = useRef<boolean>(false)
  // 分片文本状态；腾讯云同一分片的 voice_text_str 是累计值
  const sliceStateRef = useRef<TencentAsrSliceState>(emptyTencentAsrSliceState())
  // 是否已经收到 final=1，避免服务端正常关闭时误报“连接错误”
  const finalReceivedRef = useRef<boolean>(false)
  // 防止双击/重复调用同时开两个 WebSocket
  const startingRef = useRef<boolean>(false)
  const sessionIdRef = useRef<number>(0)
  // 计时器到点/服务端 final 时的停止回调，避免使用尚未定义的 stopRecording
  const stopRecordingRef = useRef<() => void>(() => {})

  // 同步 state → ref
  useEffect(() => {
    recordingStateRef.current = recordingState
  }, [recordingState])

  const MAX_DURATION = 6 * 60 * 1000

  // ==================== 清理 ====================
  const cleanup = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current)
      timerRef.current = null
    }
    if (recognitionRef.current) {
      try { recognitionRef.current.stop() } catch (e) {}
      recognitionRef.current = null
    }
    if (wsRef.current) {
      try { wsRef.current.close() } catch (e) {}
      wsRef.current = null
    }
    if (processorRef.current) {
      try { processorRef.current.disconnect() } catch (e) {}
      processorRef.current = null
    }
    if (sourceRef.current) {
      try { sourceRef.current.disconnect() } catch (e) {}
      sourceRef.current = null
    }
    if (audioContextRef.current) {
      try { audioContextRef.current.close() } catch (e) {}
      audioContextRef.current = null
    }
    // 停止 MediaStream 的所有轨道，释放麦克风
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop())
      streamRef.current = null
    }
  }, [])

  useEffect(() => {
    return () => {
      stopRecordingRef.current = () => {}
      cleanup()
    }
  }, [cleanup])

  // 通知父组件录音状态
  useEffect(() => {
    onRecordingChange?.(recordingState === 'recording')
  }, [recordingState, onRecordingChange])

  // ==================== 腾讯云 ASR 2.0 ====================
  const startTencentRecording = useCallback(async (isResume: boolean = false) => {
    if (startingRef.current) return
    startingRef.current = true
    pausingRef.current = false
    const sessionId = ++sessionIdRef.current
    const isCurrentSession = () => sessionId === sessionIdRef.current
    try {
      setError('')
      fatalErrorRef.current = false
      finalizeDoneRef.current = false
      finalReceivedRef.current = false

      // 服务端生成带签名的 WS URL，SecretKey 不下发浏览器
      const signRes = await fetch('/api/voice/tencent-sign', {
        headers: getAuthHeaders(),
      })
      const signData = await signRes.json()
      if (!signData.url) {
        setError(signData.error || '获取语音识别签名失败')
        return
      }
      setPaidEngine(typeof signData.paidEngine === 'boolean' ? signData.paidEngine : isPaidEngine(signData.engineModelType || ''))
      setEngineName(signData.engineModelType || '')

      // 获取麦克风（暂停恢复时复用已有 stream）
      let stream = streamRef.current
      if (!stream || !stream.active) {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            sampleRate: 16000,
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
          }
        })
        streamRef.current = stream
      }

      const audioContext = new AudioContext({ sampleRate: 16000 })
      const source = audioContext.createMediaStreamSource(stream)
      const processor = audioContext.createScriptProcessor(4096, 1, 1)

      const ws = new WebSocket(signData.url)
      wsRef.current = ws

      if (!isResume) accumulatedTextRef.current = ''
      fullTextRef.current = ''
      lastTextRef.current = ''
      sliceStateRef.current = emptyTencentAsrSliceState()

      ws.onopen = () => {
        if (!isCurrentSession()) { ws.close(); return }
        startingRef.current = false
        // V2 协议：连上后直接发送二进制 PCM，不需要 StartRecognition 命令
        processor.onaudioprocess = (e) => {
          if (ws.readyState === WebSocket.OPEN) {
            const inputData = e.inputBuffer.getChannelData(0)
            const int16Data = new Int16Array(inputData.length)
            for (let i = 0; i < inputData.length; i++) {
              const sample = Math.max(-1, Math.min(1, inputData[i]))
              int16Data[i] = sample < 0 ? sample * 0x8000 : sample * 0x7FFF
            }
            ws.send(int16Data.buffer)
          }
        }

        sourceRef.current = source
        processorRef.current = processor
        audioContextRef.current = audioContext
        source.connect(processor)
        processor.connect(audioContext.destination)

        setRecordingState('recording')
        if (!isResume) {
          startTimeRef.current = Date.now()
          totalPauseRef.current = 0
          setElapsedTime(0)
        }

        timerRef.current = setInterval(() => {
          const now = Date.now()
          const effectiveElapsed = Math.floor((now - startTimeRef.current - totalPauseRef.current) / 1000)
          setElapsedTime(effectiveElapsed)
          if (effectiveElapsed * 1000 >= MAX_DURATION) {
            stopRecordingRef.current()
          }
        }, 1000)
      }

      ws.onmessage = (event) => {
        if (!isCurrentSession() || finalizeDoneRef.current) return
        let data: any
        try { data = JSON.parse(event.data) } catch { return }
        const parsed = parseTencentAsrMessage(data)
        if (parsed.code && parsed.code !== 0) {
          fatalErrorRef.current = true
          setError(tencentAsrErrorMessage(parsed.code, parsed.message))
          stopRecordingRef.current()
          return
        }
        if (parsed.text) {
          const merged = mergeTencentAsrSlice(sliceStateRef.current, parsed)
          sliceStateRef.current = merged.state
          const delta = getIncrementalText(lastTextRef.current, merged.fullText)
          lastTextRef.current = merged.fullText
          fullTextRef.current = merged.fullText
          setTranscript(accumulatedTextRef.current + merged.fullText)
          if (delta) onTranscript(delta)
        }

        if (parsed.final) {
          finalReceivedRef.current = true
          stopRecordingRef.current()
        }
      }

      ws.onerror = () => {
        if (!isCurrentSession()) return
        // final 之后的关闭是正常的，不弹“连接错误”
        if (finalReceivedRef.current) return
        if (fullTextRef.current) {
          setError('语音识别连接中断，已保留已识别内容')
        } else {
          setError('语音识别连接错误')
        }
        stopRecordingRef.current()
      }

      ws.onclose = (event) => {
        if (!isCurrentSession()) return
        if (pausingRef.current) {
          pausingRef.current = false
          return
        }
        if (!finalReceivedRef.current && !fullTextRef.current && !transcript && !fatalErrorRef.current) {
          setError(`连接已关闭 (${event.code})，请重试`)
        }
        if (recordingStateRef.current === 'recording') {
          // 服务端 final 后自动 close，这里做一次收尾
          stopRecordingRef.current()
        }
      }
    } catch (err: any) {
      if (!isCurrentSession()) return
      console.error('启动腾讯云录音失败:', err)
      setError(`启动录音失败: ${err.message || '未知错误'}`)
      cleanup()
      setRecordingState('idle')
    } finally {
      if (isCurrentSession()) startingRef.current = false
    }
  }, [onTranscript, cleanup])  // 不再依赖 transcript：onclose 里读到的 transcript 是旧值

  const stopTencentRecording = useCallback(() => {
    // 不在这里失效 session：用户点“结束”后仍要接收最后一段识别结果
    startingRef.current = false
    if (processorRef.current) {
      try { processorRef.current.disconnect() } catch (e) {}
      processorRef.current = null
    }
    if (sourceRef.current) {
      try { sourceRef.current.disconnect() } catch (e) {}
      sourceRef.current = null
    }
    if (audioContextRef.current) {
      try { audioContextRef.current.close() } catch (e) {}
      audioContextRef.current = null
    }

    const finalize = () => {
      if (finalizeDoneRef.current) return
      finalizeDoneRef.current = true
      if (fullTextRef.current) {
        const correction = getIncrementalText(lastTextRef.current, fullTextRef.current)
        if (correction) onTranscript(correction)
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(t => t.stop())
        streamRef.current = null
      }
      wsRef.current = null
      setRecordingState('idle')
      setElapsedTime(0)
    }

    const alreadyFinal = finalReceivedRef.current
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      // V2 协议：发送 end 后等待最终识别结果；已收到 final 就不再重复发
      if (!alreadyFinal) wsRef.current.send(JSON.stringify({ type: 'end' }))
      setTimeout(() => {
        if (wsRef.current) {
          try { wsRef.current.close() } catch (e) {}
        }
        finalize()
      }, alreadyFinal ? 0 : 1500)
    } else {
      finalize()
    }

    if (timerRef.current) {
      clearInterval(timerRef.current)
      timerRef.current = null
    }
  }, [onTranscript])

  // ==================== 浏览器原生 ====================
  const startBrowserRecording = useCallback((isResume: boolean = false) => {
    setError('')

    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
    if (!SpeechRecognition) {
      setError('您的浏览器不支持语音功能，请更换Chrome或Edge浏览器')
      return
    }

    const recognition = new SpeechRecognition()
    recognition.continuous = true
    recognition.interimResults = true
    recognition.lang = 'zh-CN'

    recognition.onstart = () => {
      setRecordingState('recording')
      if (!isResume) {
        accumulatedTextRef.current = ''
        startTimeRef.current = Date.now()
        totalPauseRef.current = 0
        setTranscript('')
        setElapsedTime(0)
      }
      timerRef.current = setInterval(() => {
        const now = Date.now()
        const effectiveElapsed = Math.floor((now - startTimeRef.current - totalPauseRef.current) / 1000)
        setElapsedTime(effectiveElapsed)
        if (effectiveElapsed * 1000 >= MAX_DURATION) {
          stopRecording()
        }
      }, 1000)
    }

    recognition.onresult = (event: any) => {
      let finalTranscript = ''
      let interimTranscript = ''
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const t = event.results[i][0].transcript
        if (event.results[i].isFinal) {
          finalTranscript += t
        } else {
          interimTranscript += t
        }
      }
      const displayText = finalTranscript || interimTranscript
      setTranscript(accumulatedTextRef.current + displayText)
      if (finalTranscript) {
        accumulatedTextRef.current += finalTranscript
        onTranscript(finalTranscript)
        setTranscript(accumulatedTextRef.current)
      }
    }

    recognition.onerror = (event: any) => {
      if (event.error === 'no-speech') return
      if (event.error === 'not-allowed') {
        setError('麦克风权限被拒绝，请在浏览器设置中允许使用麦克风')
      } else {
        setError(`语音识别错误: ${event.error}`)
      }
      setRecordingState('idle')
      cleanup()
    }

    recognition.onend = () => {
      // 浏览器引擎的 onend 可能在暂停时触发，不改变状态
      recognitionRef.current = null
    }

    recognitionRef.current = recognition
    recognition.start()
  }, [onTranscript, cleanup])

  const stopBrowserRecording = useCallback(() => {
    if (recognitionRef.current) {
      recognitionRef.current.stop()
      recognitionRef.current = null
    }
    if (timerRef.current) {
      clearInterval(timerRef.current)
      timerRef.current = null
    }
    if (transcript) {
      onTranscript(transcript)
    }
    setRecordingState('idle')
    setTranscript('')
    setElapsedTime(0)
  }, [transcript, onTranscript])

  // ==================== 暂停 / 继续 ====================
  const pauseRecording = useCallback(() => {
    if (recordingState !== 'recording') return

    // 标记主动暂停，旧会话消息不再处理
    sessionIdRef.current++
    startingRef.current = false
    pausingRef.current = true

    // 保存当前累积文本
    accumulatedTextRef.current += fullTextRef.current
    fullTextRef.current = ''
    lastTextRef.current = ''
    sliceStateRef.current = emptyTencentAsrSliceState()

    // 停止计时器
    if (timerRef.current) {
      clearInterval(timerRef.current)
      timerRef.current = null
    }
    pauseStartRef.current = Date.now()

    // 暂停：断开音频链路 + 关闭 WS（不释放 MediaStream）
    if (processorRef.current) {
      try { processorRef.current.disconnect() } catch (e) {}
      processorRef.current = null
    }
    if (sourceRef.current) {
      try { sourceRef.current.disconnect() } catch (e) {}
      sourceRef.current = null
    }
    if (audioContextRef.current) {
      try { audioContextRef.current.close() } catch (e) {}
      audioContextRef.current = null
    }

    if (engine === 'tencent') {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'end' }))
        setTimeout(() => {
          if (wsRef.current) {
            try { wsRef.current.close() } catch (e) {}
            wsRef.current = null
          }
        }, 800)
      }
    } else {
      if (recognitionRef.current) {
        recognitionRef.current.stop()
        recognitionRef.current = null
      }
    }

    setRecordingState('paused')
  }, [recordingState, engine])

  const resumeRecording = useCallback(() => {
    if (recordingState !== 'paused') return

    // 累加暂停时长
    totalPauseRef.current += Date.now() - pauseStartRef.current

    if (engine === 'tencent') {
      // 腾讯云每次会话都需要新的 voice_id 与签名
      startTencentRecording(true)
    } else {
      startBrowserRecording(true)
    }
  }, [recordingState, engine, startTencentRecording, startBrowserRecording])

  // ==================== 开始 / 停止 ====================
  const startRecording = useCallback(() => {
    if (engine === 'tencent') {
      startTencentRecording(false)
    } else {
      startBrowserRecording(false)
    }
  }, [engine, startTencentRecording, startBrowserRecording])

  const stopRecording = useCallback(() => {
    if (engine === 'tencent') {
      stopTencentRecording()
    } else {
      stopBrowserRecording()
    }
  }, [engine, stopTencentRecording, stopBrowserRecording])

  // 让内部回调始终拿到最新的 stopRecording
  useEffect(() => {
    stopRecordingRef.current = stopRecording
  }, [stopRecording])

  const toggleEngine = useCallback(() => {
    if (recordingState !== 'idle') return
    setEngine(prev => prev === 'tencent' ? 'browser' : 'tencent')
  }, [recordingState])

  // ==================== 渲染 ====================
  const isRecording = recordingState === 'recording'
  const isPaused = recordingState === 'paused'

  return (
    <div className="relative inline-block">
      <div className="inline-flex items-center gap-2">
        {/* 录音中指示器 */}
        {isRecording && (
          <div className="flex items-center gap-2 px-3 py-1.5 bg-red-50 border border-red-200 rounded-lg">
            <div className="flex gap-0.5 items-end h-4">
              <div className="w-0.5 h-2 bg-red-500 rounded animate-pulse" style={{ animationDuration: '0.5s' }} />
              <div className="w-0.5 h-3 bg-red-500 rounded animate-pulse" style={{ animationDuration: '0.7s' }} />
              <div className="w-0.5 h-1.5 bg-red-500 rounded animate-pulse" style={{ animationDuration: '0.3s' }} />
              <div className="w-0.5 h-2.5 bg-red-500 rounded animate-pulse" style={{ animationDuration: '0.6s' }} />
            </div>
            <span className="text-xs text-red-600 font-medium">录音中</span>
            {elapsedTime > 0 && (
              <span className="text-xs text-red-500">{elapsedTime}s</span>
            )}
          </div>
        )}

        {/* 暂停中指示器 */}
        {isPaused && (
          <div className="flex items-center gap-2 px-3 py-1.5 bg-amber-50 border border-amber-200 rounded-lg">
            <span className="text-xs text-amber-600 font-medium">已暂停</span>
            {elapsedTime > 0 && (
              <span className="text-xs text-amber-500">{elapsedTime}s</span>
            )}
          </div>
        )}

        {/* 切换引擎按钮 */}
        {!disabled && recordingState === 'idle' && (
          <button
            onClick={toggleEngine}
            className="text-xs px-2 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50"
            title={engineName ? `当前引擎：${engineName}${paidEngine ? '（按量计费）' : '（免费额度）'}` : '切换语音引擎'}
          >
            {engine === 'tencent' ? '腾讯云' : '浏览器'}
          </button>
        )}

        {/* 主按钮区 */}
        {!disabled && (
          <>
            {/* 暂停按钮（录音中时显示）*/}
            {isRecording && (
              <button
                onClick={pauseRecording}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium bg-amber-100 text-amber-700 border border-amber-200 hover:bg-amber-200 transition-colors"
              >
                <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24">
                  <rect x="6" y="4" width="4" height="16" rx="1" />
                  <rect x="14" y="4" width="4" height="16" rx="1" />
                </svg>
                暂停
              </button>
            )}

            {/* 继续按钮（暂停中时显示）*/}
            {isPaused && (
              <button
                onClick={resumeRecording}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium bg-green-100 text-green-700 border border-green-200 hover:bg-green-200 transition-colors"
              >
                <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24">
                  <polygon points="6,4 20,12 6,20" />
                </svg>
                继续
              </button>
            )}

            {/* 结束按钮（录音中或暂停中时显示）*/}
            {(isRecording || isPaused) && (
              <button
                onClick={stopRecording}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium bg-red-100 text-red-700 border border-red-200 hover:bg-red-200 transition-colors"
              >
                <span className="w-2 h-2 bg-red-500 rounded-full" />
                结束
              </button>
            )}

            {/* 开始按钮（空闲时显示）*/}
            {recordingState === 'idle' && (
              <button
                onClick={startRecording}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium bg-primary-50 text-primary-700 border border-primary-200 hover:bg-primary-100 transition-colors"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
                </svg>
                语音答题
              </button>
            )}
          </>
        )}

        {/* 计费提示：大模型2.0 无免费额度 */}
        {engine === 'tencent' && paidEngine === true && (
          <span className="text-xs px-2 py-1 rounded bg-amber-50 text-amber-600 border border-amber-200">
            {engineName} 按量计费
          </span>
        )}

        {/* 错误提示 */}
        {error && (
          <div className="fixed bottom-4 left-1/2 -translate-x-1/2 bg-red-100 border border-red-200 text-red-700 px-4 py-2 rounded-lg text-sm shadow-lg z-50">
            {error}
          </div>
        )}
      </div>
    </div>
  )
}
