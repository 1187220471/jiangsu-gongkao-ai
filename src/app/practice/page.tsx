'use client'

import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { getAuthHeaders } from '@/lib/auth'
import { QUESTION_TYPE_LABELS } from '@/types'
import VoiceInput from '@/components/VoiceInput'
import AudioUploader from '@/components/AudioUploader'
import angleData from '@/data/questionAngles.json'

const questionTypes = [
  { key: 'social', label: '社会现象类' },
  { key: 'attitude', label: '态度观点类' },
  { key: 'organize', label: '组织管理类' },
  { key: 'emergency', label: '应急应变类' },
  { key: 'relationship', label: '人际关系类' },
  { key: 'self', label: '自我认知类' },
  { key: 'situational', label: '情景模拟类' },
] as const

const askModeOptions = [
  { key: 'random', label: '随机（推荐）' },
  { key: 'basic', label: '基础' },
  { key: 'advanced', label: '进阶' },
] as const

const angleOptions = (angleData as { angles: Array<{ key: string; label: string }> }).angles
  .filter((item) => item.key !== 'comprehensive')

const stanceOptions = [
  { key: 'random', label: '随机（推荐）' },
  { key: 'positive', label: '正向肯定' },
  { key: 'problem', label: '问题导向' },
] as const

export default function Practice() {
  const router = useRouter()
  const [selectedType, setSelectedType] = useState<string>('')
  const [askMode, setAskMode] = useState<'random' | 'basic' | 'advanced'>('random')
  const [angleKey, setAngleKey] = useState('')
  const [angleLabel, setAngleLabel] = useState('')
  const [stance, setStance] = useState<'random' | 'positive' | 'problem'>('random')
  const [stanceLabel, setStanceLabel] = useState('')
  const [question, setQuestion] = useState('')
  const [referenceAnswer, setReferenceAnswer] = useState('')
  const [userAnswer, setUserAnswer] = useState('')
  const [evaluation, setEvaluation] = useState('')
  const [improvedAnswer, setImprovedAnswer] = useState('')
  const [score, setScore] = useState<number | null>(null)
  const [loading, setLoading] = useState(false)
  const [step, setStep] = useState<'select' | 'question' | 'answer' | 'result'>('select')
  const [showAccessModal, setShowAccessModal] = useState(false)
  const [setLoadingMode, setSetLoadingMode] = useState<string | null>(null)
  const [isVoiceRecording, setIsVoiceRecording] = useState(false)
  const [weakTypes, setWeakTypes] = useState<Array<{ type: string; avg: number; count: number }>>([])
  const voicePreviewRef = useRef<HTMLDivElement>(null)

  // 语音预览框自动滚动到底部
  useEffect(() => {
    if (voicePreviewRef.current) {
      voicePreviewRef.current.scrollTop = voicePreviewRef.current.scrollHeight
    }
  }, [userAnswer])

  useEffect(() => {
    const token = localStorage.getItem('token')
    if (!token) {
      router.push('/login')
      return
    }
    fetch('/api/stats/weak-types', { headers: getAuthHeaders() })
      .then(res => res.json())
      .then(data => setWeakTypes(Array.isArray(data.weak) ? data.weak : []))
      .catch(() => setWeakTypes([]))
  }, [router])


  const handleGenerateQuestion = async () => {
    if (!selectedType) {
      alert('请先选择题型')
      return
    }

    setLoading(true)
    setQuestion('')
    setReferenceAnswer('')
    setUserAnswer('')
    setEvaluation('')
    setImprovedAnswer('')
    setScore(null)

    try {
      const res = await fetch('/api/questions/generate', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ type: selectedType, askMode, angle: askMode === 'advanced' ? angleKey : undefined, stance }),
      })

      const data = await res.json()
      if (data.question) {
        setQuestion(data.question)
        setAngleLabel(data.angle || '')
        setStanceLabel(data.stance || '')
        setStep('question')
      } else {
        alert(data.error || '生成题目失败')
      }
    } catch {
      alert('网络错误')
    } finally {
      setLoading(false)
    }
  }

  const handleGenerateAnswer = async () => {
    if (!question) return

    setLoading(true)
    try {
      const res = await fetch('/api/answers/generate', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ question }),
      })

      const data = await res.json()
      if (data.answer) {
        setReferenceAnswer(data.answer)
      } else {
        alert(data.error || '生成答案失败')
      }
    } catch {
      alert('网络错误')
    } finally {
      setLoading(false)
    }
  }

  const handleEvaluate = async () => {
    if (!userAnswer.trim()) {
      alert('请先输入你的答案')
      return
    }

    setLoading(true)
    try {
      const res = await fetch('/api/evaluate', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          question,
          referenceAnswer,
          userAnswer,
          type: selectedType,
        }),
      })

      const data = await res.json()
      if (data.evaluation) {
        setEvaluation(data.evaluation)
        setScore(data.score)
        setImprovedAnswer(data.improvedAnswer || '')
        // 如果后端同时返回了参考答案，自动设置（不额外消耗次数）
        if (data.referenceAnswer) {
          setReferenceAnswer(data.referenceAnswer)
        }
        setStep('result')
      } else {
        alert(data.error || '批改失败')
      }
    } catch {
      alert('网络错误')
    } finally {
      setLoading(false)
    }
  }

  const handleNewQuestion = () => {
    setStep('select')
    setQuestion('')
    setReferenceAnswer('')
    setUserAnswer('')
    setEvaluation('')
    setImprovedAnswer('')
    setScore(null)
    setSelectedType('')
  }

  const handleSetTraining = async (mode: string) => {
    setSetLoadingMode(mode)
    try {
      const res = await fetch('/api/questions/set-generate', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ mode }),
      })

      if (res.status === 403) {
        setShowAccessModal(true)
        setSetLoadingMode(null)
        return
      }

      const data = await res.json()
      if (data.questions) {
        localStorage.setItem('setTrainingData', JSON.stringify(data))
        // 清除该模式下之前保存的答案，避免新套题显示旧答案
        localStorage.removeItem(`setAnswers_${mode}`)
        localStorage.removeItem(`setUserAnswers_${mode}`)
        localStorage.removeItem(`setRefAnswers_${mode}`)
        localStorage.removeItem(`setEvaluations_${mode}`)
        router.push(`/practice/set/${mode}`)
      } else {
        alert(data.error || '生成套题失败')
        setSetLoadingMode(null)
      }
    } catch {
      alert('网络错误')
      setSetLoadingMode(null)
    }
  }

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Header */}
      <header className="bg-white shadow-sm">
        <div className="max-w-4xl mx-auto px-4 py-4 flex items-center justify-between">
          <button
            onClick={() => router.push('/interview')}
            className="flex items-center gap-2 text-slate-800"
          >
            <span className="text-2xl">🐻</span>
            <span className="font-bold">公考面试训练</span>
          </button>
          <div className="text-sm text-slate-500">
            {step === 'select' && '选择题型'}
            {step === 'question' && '查看题目'}
            {step === 'answer' && '答题练习'}
            {step === 'result' && '批改结果'}
          </div>
        </div>
      </header>

      <div className="max-w-4xl mx-auto px-4 py-8">
        {/* Step 1: Select Type */}
        {step === 'select' && (
          <div>
            <h2 className="text-xl font-bold text-slate-800 mb-6 text-center">
              选择面试题型
            </h2>
            {weakTypes.length > 0 && (
              <div className="flex flex-wrap items-center justify-center gap-2 mb-4 text-sm">
                <span className="text-slate-500">近 90 天薄弱题型：</span>
                {weakTypes.map(item => (
                  <button
                    key={item.type}
                    onClick={() => setSelectedType(item.type)}
                    className="px-2.5 py-1 rounded-full bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100"
                  >
                    {QUESTION_TYPE_LABELS[item.type as keyof typeof QUESTION_TYPE_LABELS] || item.type} {item.avg} 分
                  </button>
                ))}
              </div>
            )}
            <div className="grid grid-cols-2 md:grid-cols-3 gap-4 mb-8">
              {questionTypes.map((type) => (
                <button
                  key={type.key}
                  onClick={() => setSelectedType(type.key)}
                  className={`p-6 rounded-xl border-2 transition-all text-center ${
                    selectedType === type.key
                      ? 'border-primary-500 bg-primary-50 text-primary-700'
                      : 'border-slate-200 bg-white text-slate-700 hover:border-primary-300'
                  }`}
                >
                  <div className="text-2xl mb-2">
                    {type.key === 'social' && '🔍'}
                    {type.key === 'attitude' && '💭'}
                    {type.key === 'organize' && '📋'}
                    {type.key === 'emergency' && '🚨'}
                    {type.key === 'relationship' && '🤝'}
                    {type.key === 'self' && '👤'}
                    {type.key === 'situational' && '🎭'}
                  </div>
                  <div className="font-medium">{type.label}</div>
                </button>
              ))}
            </div>
            <div className="grid md:grid-cols-3 gap-4 mb-8">
              <div className="bg-white rounded-xl border border-slate-200 p-4">
                <div className="text-sm font-medium text-slate-700 mb-2">问法</div>
                <div className="flex flex-wrap gap-2">
                  {askModeOptions.map((item) => (
                    <button
                      key={item.key}
                      onClick={() => setAskMode(item.key)}
                      className={`px-3 py-1.5 rounded-lg text-sm border transition-colors ${
                        askMode === item.key
                          ? 'border-primary-500 bg-primary-50 text-primary-700'
                          : 'border-slate-200 text-slate-600 hover:border-primary-300'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-slate-400 mt-2">
                  社会现象/态度观点/组织管理：进阶约 30%；其他题型约 10%
                </p>
              </div>
              <div className="bg-white rounded-xl border border-slate-200 p-4">
                <div className="text-sm font-medium text-slate-700 mb-2">题目取向</div>
                <div className="flex flex-wrap gap-2">
                  {stanceOptions.map((item) => (
                    <button
                      key={item.key}
                      onClick={() => setStance(item.key)}
                      className={`px-3 py-1.5 rounded-lg text-sm border transition-colors ${
                        stance === item.key
                          ? 'border-primary-500 bg-primary-50 text-primary-700'
                          : 'border-slate-200 text-slate-600 hover:border-primary-300'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-slate-400 mt-2">
                  社会/态度/组织：正向约 65%；其他题型默认问题导向
                </p>
              </div>
              <div className={`bg-white rounded-xl border border-slate-200 p-4 ${askMode === 'advanced' ? '' : 'opacity-60'}`}>
                <div className="text-sm font-medium text-slate-700 mb-2">
                  设问角度 <span className="text-xs font-normal text-slate-400">仅进阶生效</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={() => setAngleKey('')}
                    disabled={askMode !== 'advanced'}
                    className={`px-3 py-1.5 rounded-lg text-sm border transition-colors disabled:cursor-not-allowed ${
                      askMode === 'advanced' && angleKey === ''
                        ? 'border-primary-500 bg-primary-50 text-primary-700'
                        : 'border-slate-200 text-slate-600 hover:border-primary-300'
                    }`}
                  >
                    随机角度
                  </button>
                  {angleOptions.map((item) => (
                    <button
                      key={item.key}
                      onClick={() => setAngleKey(item.key)}
                      disabled={askMode !== 'advanced'}
                      className={`px-3 py-1.5 rounded-lg text-sm border transition-colors disabled:cursor-not-allowed ${
                        askMode === 'advanced' && angleKey === item.key
                          ? 'border-primary-500 bg-primary-50 text-primary-700'
                          : 'border-slate-200 text-slate-600 hover:border-primary-300'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="text-center mb-10">
              <button
                onClick={handleGenerateQuestion}
                disabled={loading || !selectedType}
                className="bg-primary-600 hover:bg-primary-700 text-white font-medium px-8 py-3 rounded-xl transition-colors disabled:opacity-50"
              >
                {loading ? '生成中...' : '随机出题'}
              </button>
            </div>

            {/* 套题训练入口 */}
            <div className="border-t border-slate-200 pt-8">
              <h3 className="text-lg font-bold text-slate-800 mb-4 text-center">
                套题训练 <span className="text-xs bg-amber-100 text-amber-700 px-2 py-0.5 rounded-full ml-2">邀请用户专享</span>
              </h3>
              <p className="text-sm text-slate-500 text-center mb-4">
                模拟真实考场，一次性生成完整套题，支持下载Word文档
              </p>
              <div className="flex justify-center gap-4">
                <button
                  onClick={() => handleSetTraining('3')}
                  className="bg-white border-2 border-slate-200 hover:border-amber-400 text-slate-700 hover:text-amber-700 font-medium px-6 py-4 rounded-xl transition-all text-center"
                >
                  <div className="text-2xl mb-1">📋</div>
                  <div className="text-sm">事业单位</div>
                  <div className="text-xs text-slate-400 mt-1">3道题 / 12分钟</div>
                </button>
                <button
                  onClick={() => handleSetTraining('4')}
                  className="bg-white border-2 border-slate-200 hover:border-amber-400 text-slate-700 hover:text-amber-700 font-medium px-6 py-4 rounded-xl transition-all text-center"
                >
                  <div className="text-2xl mb-1">📑</div>
                  <div className="text-sm">公务员</div>
                  <div className="text-xs text-slate-400 mt-1">4道题 / 15分钟</div>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Step 2-4: Question / Answer / Result */}
        {(step === 'question' || step === 'answer' || step === 'result') && (
          <div>
            {/* Question Card */}
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6 mb-6">
              <div className="flex items-center gap-2 mb-4">
                <span className="bg-primary-100 text-primary-700 text-xs font-medium px-2.5 py-1 rounded-full">
                  {QUESTION_TYPE_LABELS[selectedType as keyof typeof QUESTION_TYPE_LABELS]}
                </span>
                <span className="text-xs text-slate-400">AI生成</span>
                <span className="bg-slate-100 text-slate-500 text-xs px-2 py-0.5 rounded-full">
                  {askModeOptions.find((item) => item.key === askMode)?.label}
                </span>
                {angleLabel && angleLabel !== '综合' && (
                  <span className="bg-slate-100 text-slate-500 text-xs px-2 py-0.5 rounded-full">
                    {angleLabel}
                  </span>
                )}
                {stanceLabel && (
                  <span className="bg-slate-100 text-slate-500 text-xs px-2 py-0.5 rounded-full">
                    {stanceLabel}
                  </span>
                )}
              </div>
              <div className="text-slate-800 leading-relaxed whitespace-pre-wrap">
                {question}
              </div>
            </div>

            {/* Reference Answer (when user chooses to view it) */}
            {referenceAnswer && (
              <div className="bg-green-50 rounded-xl border border-green-200 p-6 mb-6">
                <div className="flex items-center gap-2 mb-3">
                  <span className="text-lg">✅</span>
                  <h3 className="font-bold text-green-800">参考答案</h3>
                </div>
                <div className="text-slate-700 leading-relaxed whitespace-pre-wrap">
                  {referenceAnswer}
                </div>
              </div>
            )}

            {/* User Answer Input */}
            {step === 'answer' && (
              <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6 mb-6">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="font-bold text-slate-800">你的答案</h3>
                  <div className="flex items-center gap-2">
                    <AudioUploader
                      onTranscript={(text) => setUserAnswer((prev) => prev + text)}
                      disabled={loading}
                    />
                    <VoiceInput
                      onTranscript={(text) => setUserAnswer((prev) => prev + text)}
                      disabled={loading}
                      onRecordingChange={setIsVoiceRecording}
                    />
                  </div>
                </div>
                {/* 语音实时转写预览 - 缩小尺寸，放在右侧 */}
                {isVoiceRecording && (
                  <div
                    ref={voicePreviewRef}
                    className="w-1/2 ml-auto mb-3 px-3 py-2 bg-blue-50 border border-blue-100 rounded-lg text-sm text-slate-700"
                    style={{ height: 48, overflowY: 'hidden', overflowX: 'hidden', wordBreak: 'break-all' }}
                  >
                    {userAnswer || '等待语音识别...'}
                  </div>
                )}
                <textarea
                  value={userAnswer}
                  onChange={(e) => setUserAnswer(e.target.value)}
                  className="w-full h-64 px-4 py-3 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-transparent resize-none text-slate-700 leading-relaxed"
                  placeholder="请在此输入你的面试答案，或点击右上角语音答题..."
                />
                <div className="text-right text-sm text-slate-400 mt-2">
                  {userAnswer.length} 字
                </div>
              </div>
            )}

            {/* Evaluation Result */}
            {step === 'result' && (
              <>
                {/* Score Card */}
                <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6 mb-6">
                  <div className="flex items-center justify-between mb-4">
                    <div className="flex items-center gap-2">
                      <span className="text-lg">📊</span>
                      <h3 className="font-bold text-slate-800">AI批改结果</h3>
                    </div>
                    {score !== null && (
                      <div className="flex items-center gap-2">
                        <span className="text-sm text-slate-500">得分：</span>
                        <span
                          className={`text-2xl font-bold ${
                            score >= 80
                              ? 'text-green-600'
                              : score >= 60
                              ? 'text-yellow-600'
                              : 'text-red-600'
                          }`}
                        >
                          {score}
                        </span>
                        <span className="text-slate-400">/100</span>
                      </div>
                    )}
                  </div>
                  <div className="text-slate-700 leading-relaxed whitespace-pre-wrap">
                    {evaluation}
                  </div>
                </div>

                {/* Improved Answer */}
                {improvedAnswer && (
                  <div className="bg-blue-50 rounded-xl border border-blue-200 p-6 mb-6">
                    <div className="flex items-center gap-2 mb-3">
                      <span className="text-lg">✨</span>
                      <h3 className="font-bold text-blue-800">改进版答案（基于你的答案优化）</h3>
                    </div>
                    <div className="text-slate-700 leading-relaxed whitespace-pre-wrap">
                      {improvedAnswer}
                    </div>
                  </div>
                )}

                {/* User Original Answer */}
                {userAnswer && (
                  <div className="bg-slate-50 rounded-xl border border-slate-200 p-6 mb-6">
                    <h3 className="font-bold text-slate-700 mb-3">你的原始答案</h3>
                    <div className="text-slate-600 leading-relaxed whitespace-pre-wrap">
                      {userAnswer}
                    </div>
                  </div>
                )}
              </>
            )}

            {/* Action Buttons */}
            <div className="flex flex-wrap gap-3 justify-center">
              {/* Question step: two main buttons */}
              {step === 'question' && (
                <>
                  <button
                    onClick={() => setStep('answer')}
                    className="bg-primary-600 hover:bg-primary-700 text-white font-medium px-6 py-2.5 rounded-xl transition-colors"
                  >
                    📝 先自己作答
                  </button>
                  <button
                    onClick={handleGenerateAnswer}
                    disabled={loading}
                    className="bg-green-600 hover:bg-green-700 text-white font-medium px-6 py-2.5 rounded-xl transition-colors disabled:opacity-50"
                  >
                    {loading ? '生成中...' : '👀 直接查看参考答案'}
                  </button>
                </>
              )}

              {/* Answer step */}
              {step === 'answer' && (
                <>
                  <button
                    onClick={handleEvaluate}
                    disabled={loading}
                    className="bg-primary-600 hover:bg-primary-700 text-white font-medium px-6 py-2.5 rounded-xl transition-colors disabled:opacity-50"
                  >
                    {loading ? '批改中...' : '提交批改'}
                  </button>
                  <button
                    onClick={() => setStep('question')}
                    className="bg-slate-200 hover:bg-slate-300 text-slate-700 font-medium px-6 py-2.5 rounded-xl transition-colors"
                  >
                    查看题目
                  </button>
                </>
              )}

              {/* Result step */}
              {step === 'result' && (
                <>
                  <button
                    onClick={handleNewQuestion}
                    className="bg-primary-600 hover:bg-primary-700 text-white font-medium px-6 py-2.5 rounded-xl transition-colors"
                  >
                    再来一题
                  </button>
                  {!referenceAnswer && (
                    <button
                      onClick={handleGenerateAnswer}
                      disabled={loading}
                      className="bg-green-600 hover:bg-green-700 text-white font-medium px-6 py-2.5 rounded-xl transition-colors disabled:opacity-50"
                    >
                      {loading ? '生成中...' : '查看参考答案'}
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        )}
        {/* 权限弹窗 */}
        {showAccessModal && (
          <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
            <div className="bg-white rounded-2xl p-8 max-w-sm mx-4 text-center">
              <div className="text-4xl mb-4">🔒</div>
              <h3 className="text-lg font-bold text-slate-800 mb-2">该功能为邀请用户专享</h3>
              <p className="text-sm text-slate-500 mb-6">
                套题训练功能仅限邀请用户使用，可模拟真实考场环境，支持下载Word文档。
              </p>
              <button
                onClick={() => setShowAccessModal(false)}
                className="bg-primary-600 hover:bg-primary-700 text-white font-medium px-6 py-2.5 rounded-xl transition-colors"
              >
                我知道了
              </button>
            </div>
          </div>
        )}

        {/* 套题生成中弹窗 */}
        {setLoadingMode && (
          <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
            <div className="bg-white rounded-2xl p-8 max-w-sm mx-4 text-center">
              <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-primary-600 mx-auto mb-4"></div>
              <h3 className="text-lg font-bold text-slate-800 mb-2">正在生成套题</h3>
              <p className="text-sm text-slate-500">
                AI正在生成{setLoadingMode === '3' ? '3道' : '4道'}面试题，预计30秒，请稍后...
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
