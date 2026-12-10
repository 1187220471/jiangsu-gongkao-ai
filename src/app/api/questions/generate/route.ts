import { NextResponse } from 'next/server'
import { generateQuestion, getRecentTopicsForType, getTopicWindow } from '@/lib/ai'
import { prisma } from '@/lib/db'
import { requireAuth } from '@/lib/auth'
import { checkQuota, deductQuota } from '@/lib/quota'
import { logGeneration } from '@/lib/generationLog'

// 主题去重：全局保留 25 条；实际排除数量按题型窗口自适应（见 getTopicWindow）
const RECENT_TOPICS_LIMIT = 25
// 近期事实用 `#f:` 前缀存在 recentTopics 里，避免额外的 schema 迁移
const FACT_PREFIX = '#f:'
const RECENT_FACTS_LIMIT = 15

// Vercel 函数执行上限（AI 出题可能超过默认值）
export const maxDuration = 60

export async function POST(request: Request) {
  let logUserId: string | null = null
  let generationStarted = false
  try {
    const auth = requireAuth(request)
    if (!auth.success) {
      return auth.response
    }
    logUserId = auth.userId

    const { type, askMode, angle, stance } = await request.json()

    if (!type) {
      return NextResponse.json(
        { error: '请选择题型' },
        { status: 400 }
      )
    }

    // 检查额度（出题消耗0.5点）
    const quota = await checkQuota(auth.userId, 0.5)
    if (!quota.allowed) {
      return NextResponse.json(
        { error: quota.message },
        { status: 403 }
      )
    }

    const user = await prisma.user.findUnique({
      where: { id: auth.userId },
      select: { recentTopics: true },
    })

    const stored = user?.recentTopics ?? []
    const topicHistory = stored.filter(item => !item.startsWith(FACT_PREFIX))
    const factHistory = stored
      .filter(item => item.startsWith(FACT_PREFIX))
      .map(item => item.slice(FACT_PREFIX.length))

    // 按题型取历史主题，窗口自适应（池子小的时候不再排除 25 条）
    const excludeTopics = getRecentTopicsForType(topicHistory, type).slice(0, getTopicWindow(type))

    // AI 调用放在事务外：生成可能 10s+，塞进 Prisma 交互式事务会触发 5s 超时（P2028）
    const safeAskMode = ['random', 'basic', 'advanced'].includes(askMode) ? askMode : 'random'
    const safeStance = ['random', 'positive', 'problem'].includes(stance) ? stance : 'random'

    generationStarted = true
    const result = await generateQuestion(type, excludeTopics, [], {
      recentFacts: factHistory,
      askMode: safeAskMode,
      angle: typeof angle === 'string' ? angle : undefined,
      stance: safeStance,
    })
    const { question, topic, facts } = result
    const generationId = logGeneration({
      userId: auth.userId,
      type,
      topic: result.topic,
      askMode: result.askMode,
      angle: result.angle,
      stance: result.stance,
      facts: result.facts,
      factLevel: result.factLevel,
      question: result.question,
      latencyMs: result.latencyMs,
      retryCount: result.retryCount,
      success: true,
    })

    const updatedTopics = [topic, ...topicHistory.filter(item => item !== topic)].slice(0, RECENT_TOPICS_LIMIT)
    const updatedFacts = Array.from(new Set([...facts, ...factHistory]))
      .slice(0, RECENT_FACTS_LIMIT)
      .map(id => FACT_PREFIX + id)

    await prisma.user.update({
      where: { id: auth.userId },
      data: { recentTopics: [...updatedTopics, ...updatedFacts] },
    })

    // 扣除额度（出题消耗0.5点）
    await deductQuota(auth.userId, 0.5)

    return NextResponse.json({
      question,
      type,
      generationId,
      askMode: result.askMode,
      angle: result.angleLabel,
      stance: result.stanceLabel,
    })
  } catch (error) {
    if (generationStarted && logUserId) {
      logGeneration({
        userId: logUserId,
        type: 'unknown',
        topic: '',
        askMode: 'unknown',
        angle: 'unknown',
        stance: 'unknown',
        facts: [],
        question: '',
        latencyMs: 0,
        retryCount: 0,
        success: false,
        errorCode: error instanceof Error ? error.name : 'unknown',
      })
    }
    console.error('Generate question error:', error)
    return NextResponse.json(
      { error: '生成题目失败，请稍后重试' },
      { status: 500 }
    )
  }
}
