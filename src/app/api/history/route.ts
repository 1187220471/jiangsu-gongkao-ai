import { NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { requireAuth } from '@/lib/auth'

// 读取 request.headers / URL，禁止构建期静态化
export const dynamic = 'force-dynamic'

/**
 * 练习记录按来源分域。三源混存在同一张表，靠两个约定区分：
 * - 申论：questionType 带 `shenlun-` 前缀（shenlun/evaluate 写入时加的）
 * - 真题复盘：question 带 `[真题#id]` 前缀（zhenti/evaluate 写入时加的）
 * 其余即面试练习（AI 出题 / 自定义题目）。
 */
const SOURCES = ['all', 'interview', 'shenlun', 'zhenti'] as const
type Source = (typeof SOURCES)[number]

const SHENLUN_PREFIX = 'shenlun-'
const ZHENTI_PREFIX = '[真题#'

function buildWhere(userId: string, source: Source): Prisma.PracticeRecordWhereInput {
  const where: Prisma.PracticeRecordWhereInput = { userId }

  if (source === 'shenlun') {
    where.questionType = { startsWith: SHENLUN_PREFIX }
  } else if (source === 'zhenti') {
    where.question = { startsWith: ZHENTI_PREFIX }
  } else if (source === 'interview') {
    where.NOT = [
      { questionType: { startsWith: SHENLUN_PREFIX } },
      { question: { startsWith: ZHENTI_PREFIX } },
    ]
  }

  return where
}

export async function GET(request: Request) {
  try {
    const auth = requireAuth(request)
    if (!auth.success) {
      return auth.response
    }

    const url = new URL(request.url)
    const page = Math.max(1, parseInt(url.searchParams.get('page') || '1'))
    const pageSize = Math.min(20, Math.max(1, parseInt(url.searchParams.get('pageSize') || '10')))
    const rawSource = url.searchParams.get('source') || 'all'
    const source: Source = (SOURCES as readonly string[]).includes(rawSource)
      ? (rawSource as Source)
      : 'all'

    const where = buildWhere(auth.userId, source)

    const [records, total] = await Promise.all([
      prisma.practiceRecord.findMany({
        where,
        select: {
          id: true,
          questionType: true,
          question: true,
          referenceAnswer: true,
          userAnswer: true,
          evaluation: true,
          improvedAnswer: true,
          score: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.practiceRecord.count({ where }),
    ])

    return NextResponse.json({
      records,
      total,
      page,
      pageSize,
      source,
      totalPages: Math.ceil(total / pageSize),
    })
  } catch (error) {
    console.error('Get history error:', error)
    return NextResponse.json(
      { error: '获取历史记录失败' },
      { status: 500 }
    )
  }
}
