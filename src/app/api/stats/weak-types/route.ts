import { NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { requireAuth } from '@/lib/auth'

export const dynamic = 'force-dynamic'

/**
 * 近 90 天、至少 3 次批改的题型里，平均分最低的 2 个。
 * 只统计面试题型：申论记录 questionType 带 `shenlun-` 前缀，混进来会显示
 * 成 `shenlun-大作文` 这类无法点击出题的假题型。
 */
export async function GET(request: Request) {
  const auth = requireAuth(request)
  if (!auth.success) return auth.response

  try {
    const since = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000)
    const rows = await prisma.practiceRecord.groupBy({
      by: ['questionType'],
      where: {
        userId: auth.userId,
        score: { not: null },
        createdAt: { gte: since },
        NOT: { questionType: { startsWith: 'shenlun-' } },
      },
      _avg: { score: true },
      _count: { _all: true },
    })

    const weak = rows
      .filter(row => row._count._all >= 3 && row._avg.score !== null)
      .map(row => ({
        type: row.questionType,
        avg: Number((row._avg.score || 0).toFixed(1)),
        count: row._count._all,
      }))
      .sort((a, b) => a.avg - b.avg)
      .slice(0, 2)

    return NextResponse.json({ weak })
  } catch (error) {
    console.warn('[weak-types] 查询失败', (error as { code?: string })?.code)
    return NextResponse.json({ weak: [] })
  }
}
