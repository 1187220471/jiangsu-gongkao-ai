import { NextResponse } from 'next/server'
import { generateQuestion } from '@/lib/ai'
import { prisma } from '@/lib/db'
import { requireAuth } from '@/lib/auth'
import { checkAccess } from '@/lib/quota'
import { logGeneration } from '@/lib/generationLog'

// Vercel 函数执行上限（一套题需要多次 AI 调用）
export const maxDuration = 60

// 近期事实沿用 `#f:` 前缀存在 recentTopics 里，避免额外 schema 迁移
const FACT_PREFIX = '#f:'
const RECENT_FACTS_LIMIT = 15

// 套题题型概率配置
const SET_CONFIG = {
  '3': {
    name: '江苏事业单位面试套题',
    time: '12分钟',
    questions: [
      { types: ['social', 'attitude'], weights: [0.8, 0.2] },      // 第1题
      { types: ['organize', 'emergency'], weights: [0.5, 0.5] },   // 第2题
      { types: ['situational', 'relationship'], weights: [0.8, 0.2] }, // 第3题
    ],
  },
  '4': {
    name: '江苏公务员面试套题',
    time: '15分钟',
    questions: [
      { types: ['social', 'attitude'], weights: [0.8, 0.2] },      // 第1题
      { types: ['organize'], weights: [1.0] },                     // 第2题
      { types: ['organize', 'emergency'], weights: [0.5, 0.5] },   // 第3题
      { types: ['situational', 'relationship'], weights: [0.8, 0.2] }, // 第4题
    ],
  },
}

function weightedRandomChoice(types: string[], weights: number[]): string {
  const random = Math.random()
  let cumulative = 0
  for (let i = 0; i < types.length; i++) {
    cumulative += weights[i]
    if (random <= cumulative) {
      return types[i]
    }
  }
  return types[types.length - 1]
}

export async function POST(request: Request) {
  try {
    const auth = requireAuth(request)
    if (!auth.success) {
      return auth.response
    }

    // 检查是否为邀请用户
    const accessCheck = await checkAccess(auth.userId)
    if (!accessCheck.hasAccess) {
      return NextResponse.json(
        { error: accessCheck.message },
        { status: 403 }
      )
    }

    const { mode } = await request.json()

    if (!mode || !SET_CONFIG[mode as keyof typeof SET_CONFIG]) {
      return NextResponse.json(
        { error: '请选择有效的套题模式（3题或4题）' },
        { status: 400 }
      )
    }

    const config = SET_CONFIG[mode as keyof typeof SET_CONFIG]

    // 读取用户最近使用过的主题（去重缓存）
    const user = await prisma.user.findUnique({
      where: { id: auth.userId },
      select: { recentTopics: true },
    })

    const stored: string[] = user?.recentTopics ?? []
    const topicHistory = stored.filter(item => !item.startsWith(FACT_PREFIX))
    const factHistory = stored
      .filter(item => item.startsWith(FACT_PREFIX))
      .map(item => item.slice(FACT_PREFIX.length))

    // 按概率生成每道题（领域去重：套题内不重复领域）
    const questions = []
    const usedTopics = [...topicHistory]
    const usedFacts = [...factHistory]
    const usedDomains: string[] = []

    for (let i = 0; i < config.questions.length; i++) {
      const qConfig = config.questions[i]
      const type = weightedRandomChoice(qConfig.types, qConfig.weights)

      // 生成题目（传入已用主题 + 已用领域 + 近期事实，多重去重）
      const result = await generateQuestion(type, usedTopics, usedDomains, { recentFacts: usedFacts })

      logGeneration({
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

      // 记录已使用的主题、领域与事实
      usedTopics.push(result.topic)
      usedDomains.push(result.domain)
      usedFacts.unshift(...result.facts)

      questions.push({
        index: i + 1,
        type,
        typeName: getTypeName(type),
        question: result.question,
        topic: result.topic,
        domain: result.domain,
      })
    }

    // 更新去重缓存：主题 25 条、事实 15 条，统一按“最近在前”存储
    const updatedTopics = Array.from(new Set([...usedTopics].reverse())).slice(0, 25)
    const updatedFacts = Array.from(new Set(usedFacts))
      .slice(0, RECENT_FACTS_LIMIT)
      .map(id => FACT_PREFIX + id)
    await prisma.user.update({
      where: { id: auth.userId },
      data: { recentTopics: [...updatedTopics, ...updatedFacts] },
    })

    return NextResponse.json({
      mode,
      name: config.name,
      time: config.time,
      questions,
    })
  } catch (error) {
    console.error('Set generate error:', error)
    return NextResponse.json(
      { error: '生成套题失败，请稍后重试' },
      { status: 500 }
    )
  }
}

function getTypeName(type: string): string {
  const typeMap: Record<string, string> = {
    'social': '社会现象类',
    'attitude': '态度观点类',
    'organize': '组织管理类',
    'emergency': '应急应变类',
    'relationship': '人际关系类',
    'self': '自我认知类',
    'situational': '情景模拟类',
  }
  return typeMap[type] || '社会现象类'
}
