'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { QUESTION_TYPE_LABELS } from '@/types'

interface Record {
  id: string
  questionType: string
  question: string
  referenceAnswer: string | null
  userAnswer: string | null
  evaluation: string | null
  improvedAnswer: string | null
  score: number | null
  createdAt: string
}

const PAGE_SIZE = 20

type Source = 'all' | 'interview' | 'shenlun' | 'zhenti'

const SOURCE_TABS: Array<{ key: Source; label: string; empty: string }> = [
  { key: 'all', label: '全部', empty: '还没有练习记录' },
  { key: 'interview', label: '面试练习', empty: '还没有面试练习记录' },
  { key: 'shenlun', label: '申论', empty: '还没有申论练习记录' },
  { key: 'zhenti', label: '真题复盘', empty: '还没有真题复盘记录' },
]

export default function History() {
  const router = useRouter()
  const [records, setRecords] = useState<Record[]>([])
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [source, setSource] = useState<Source>('all')

  useEffect(() => {
    const token = localStorage.getItem('token')
    if (!token) {
      router.push('/login')
      return
    }

    let cancelled = false
    setLoading(true)

    ;(async () => {
      try {
        const res = await fetch(`/api/history?page=1&pageSize=${PAGE_SIZE}&source=${source}`, {
          headers: { Authorization: `Bearer ${token}` },
        })
        const data = await res.json()
        if (!cancelled && data.records) {
          setRecords(data.records)
          setTotal(data.total || 0)
          setPage(1)
        }
      } catch {
        // 保留空列表，不阻塞页面
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [router, source])

  const loadMore = async () => {
    if (loadingMore) return
    const token = localStorage.getItem('token')
    if (!token) {
      router.push('/login')
      return
    }

    setLoadingMore(true)
    try {
      const next = page + 1
      const res = await fetch(`/api/history?page=${next}&pageSize=${PAGE_SIZE}&source=${source}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await res.json()
      if (data.records) {
        setRecords((prev) => [...prev, ...data.records])
        setTotal(data.total || 0)
        setPage(next)
      }
    } catch {
      // 失败保持当前列表
    } finally {
      setLoadingMore(false)
    }
  }

  const formatDate = (dateStr: string) => {
    const date = new Date(dateStr)
    return date.toLocaleString('zh-CN', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  }

  const getScoreColor = (score: number | null) => {
    if (score === null) return 'text-slate-400'
    if (score >= 80) return 'text-green-600'
    if (score >= 60) return 'text-yellow-600'
    return 'text-red-600'
  }

  const typeLabel = (t: string) =>
    QUESTION_TYPE_LABELS[t as keyof typeof QUESTION_TYPE_LABELS] || t

  // 区分记录来源：申论（shenlun-前缀）/ 真题复盘（question 带 [真题#id] 标记）/ 面试练习
  const getSourceInfo = (record: Record) => {
    if (record.questionType?.startsWith('shenlun-')) {
      return { source: '申论', type: record.questionType.replace('shenlun-', ''), badge: 'bg-green-100 text-green-700' }
    }
    if (record.question?.startsWith('[真题#')) {
      return { source: '真题复盘', type: typeLabel(record.questionType), badge: 'bg-purple-100 text-purple-700' }
    }
    return { source: '面试练习', type: typeLabel(record.questionType), badge: 'bg-primary-100 text-primary-700' }
  }

  const stripQuestionMark = (q: string) => (q || '').replace(/^\[真题#\d+\]\s*/, '')

  const renderSourceBadges = (record: Record) => {
    const info = getSourceInfo(record)
    return (
      <>
        <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${info.badge}`}>
          {info.source}
        </span>
        <span className="bg-slate-100 text-slate-600 text-xs font-medium px-2 py-0.5 rounded-full">
          {info.type}
        </span>
      </>
    )
  }

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Header */}
      <header className="bg-white shadow-sm">
        <div className="max-w-4xl mx-auto px-4 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button
              onClick={() => router.push('/interview')}
              className="flex items-center gap-1 text-sm text-slate-500 hover:text-primary-600 transition-colors"
            >
              <span>←</span>
              <span>面试训练</span>
            </button>
            <div className="w-px h-4 bg-slate-200" />
            <button
              onClick={() => router.push('/interview')}
              className="flex items-center gap-2 text-slate-800"
            >
              <span className="text-2xl">🐻</span>
              <span className="font-bold hidden sm:inline">公考面试训练</span>
            </button>
          </div>
          <span className="text-sm text-slate-500">练习记录</span>
        </div>
      </header>

      <div className="max-w-4xl mx-auto px-4 py-8">
        <h2 className="text-xl font-bold text-slate-800 mb-4">练习记录</h2>

        {/* 按来源分域：面试练习 / 申论 / 真题复盘三源混存在同一张表 */}
        <div className="flex gap-2 mb-6 overflow-x-auto">
          {SOURCE_TABS.map((tab) => (
            <button
              key={tab.key}
              onClick={() => setSource(tab.key)}
              className={`px-4 py-1.5 rounded-full text-sm font-medium whitespace-nowrap transition-colors ${
                source === tab.key
                  ? 'bg-primary-600 text-white'
                  : 'bg-white text-slate-600 border border-slate-200 hover:border-primary-300'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="text-center py-12">
            <div className="text-slate-400">加载中...</div>
          </div>
        ) : records.length === 0 ? (
          <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-12 text-center">
            <div className="text-4xl mb-4">📝</div>
            <div className="text-slate-500 mb-4">
              {SOURCE_TABS.find((tab) => tab.key === source)?.empty || '还没有练习记录'}
            </div>
            <button
              onClick={() => router.push('/practice')}
              className="bg-primary-600 hover:bg-primary-700 text-white font-medium px-6 py-2 rounded-lg transition-colors"
            >
              开始练习
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {records.map((record) => (
              <div
                key={record.id}
                className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden"
              >
                <div
                  className="p-4 cursor-pointer hover:bg-slate-50 transition-colors"
                  onClick={() =>
                    setExpandedId(expandedId === record.id ? null : record.id)
                  }
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-2 flex-wrap">
                        {renderSourceBadges(record)}
                        <span className="text-xs text-slate-400">
                          {formatDate(record.createdAt)}
                        </span>
                      </div>
                      <p className="text-slate-700 text-sm line-clamp-2">
                        {stripQuestionMark(record.question)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {record.score !== null && (
                        <span
                          className={`text-lg font-bold ${getScoreColor(
                            record.score
                          )}`}
                        >
                          {record.score}
                        </span>
                      )}
                      <span className="text-slate-400 text-sm">
                        {expandedId === record.id ? '▲' : '▼'}
                      </span>
                    </div>
                  </div>
                </div>

                {expandedId === record.id && (
                  <div className="border-t border-slate-100 p-4 space-y-4">
                    <div>
                      <h4 className="text-sm font-bold text-slate-700 mb-2">
                        题目
                      </h4>
                      <div className="text-slate-600 text-sm leading-relaxed whitespace-pre-wrap">
                        {stripQuestionMark(record.question)}
                      </div>
                    </div>

                    {record.referenceAnswer && (
                      <div>
                        <h4 className="text-sm font-bold text-green-700 mb-2">
                          参考答案
                        </h4>
                        <div className="bg-green-50 rounded-lg p-3 text-slate-600 text-sm leading-relaxed whitespace-pre-wrap">
                          {record.referenceAnswer}
                        </div>
                      </div>
                    )}

                    {record.userAnswer && (
                      <div>
                        <h4 className="text-sm font-bold text-slate-700 mb-2">
                          你的答案
                        </h4>
                        <div className="bg-slate-50 rounded-lg p-3 text-slate-600 text-sm leading-relaxed whitespace-pre-wrap">
                          {record.userAnswer}
                        </div>
                      </div>
                    )}

                    {record.evaluation && (
                      <div>
                        <h4 className="text-sm font-bold text-primary-700 mb-2">
                          AI批改
                        </h4>
                        <div className="bg-primary-50 rounded-lg p-3 text-slate-600 text-sm leading-relaxed whitespace-pre-wrap">
                          {record.evaluation}
                        </div>
                      </div>
                    )}

                    {record.improvedAnswer && (
                      <div>
                        <h4 className="text-sm font-bold text-blue-700 mb-2">
                          改进版答案
                        </h4>
                        <div className="bg-blue-50 rounded-lg p-3 text-slate-600 text-sm leading-relaxed whitespace-pre-wrap">
                          {record.improvedAnswer}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}

            {records.length < total && (
              <div className="pt-2 text-center">
                <button
                  onClick={loadMore}
                  disabled={loadingMore}
                  className="px-6 py-2.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-600 hover:border-primary-300 hover:text-primary-600 disabled:opacity-60 transition-colors"
                >
                  {loadingMore ? '加载中…' : `加载更多（还有 ${total - records.length} 条）`}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
