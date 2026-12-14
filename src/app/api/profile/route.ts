import { NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { requireAuth } from '@/lib/auth'
import { getQuotaInfo } from '@/lib/quota'

// 读取 request.headers / URL，禁止构建期静态化
export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  try {
    const auth = requireAuth(request)
    if (!auth.success) {
      return auth.response
    }

    const user = await prisma.user.findUnique({
      where: { id: auth.userId },
      select: {
        id: true,
        username: true,
        nickname: true,
        createdAt: true,
        accessLevel: true,
        accessExpire: true,
      },
    })

    if (!user) {
      return NextResponse.json({ error: '用户不存在' }, { status: 404 })
    }

    // 使用统一的额度查询（避免重复计算逻辑）
    const quotaInfo = await getQuotaInfo(auth.userId)

    // 并行获取使用统计
    // 面试为百分制，直接取平均；申论各题满分不同（10/15/20/25/40），
    // 只能按 score/maxScore 算得分率，否则小分值题会被系统性低估。
    const [totalPractices, interviewAvgResult, shenlunRateRows] = await Promise.all([
      prisma.practiceRecord.count({
        where: { userId: user.id },
      }),
      prisma.practiceRecord.aggregate({
        where: {
          userId: user.id,
          score: { not: null },
          NOT: { questionType: { startsWith: 'shenlun-' } },
        },
        _avg: {
          score: true,
        },
      }),
      prisma.$queryRaw<Array<{ rate: number | null }>>`
        SELECT ROUND(AVG(score::numeric / "maxScore") * 100)::int AS rate
        FROM "Record"
        WHERE "userId" = ${user.id}
          AND "questionType" LIKE ${'shenlun-%'}
          AND score IS NOT NULL
          AND "maxScore" IS NOT NULL
          AND "maxScore" > 0
      `,
    ])

    const interviewAvg = interviewAvgResult._avg.score

    const avgScore = interviewAvg != null ? Math.round(interviewAvg) : null
    const shenlunScoreRate = shenlunRateRows[0]?.rate ?? null

    return NextResponse.json({
      user: {
        id: user.id,
        username: user.username,
        nickname: user.nickname,
        createdAt: user.createdAt.toISOString().split('T')[0],
      },
      access: {
        hasAccess: quotaInfo?.hasAccess || false,
        accessLevel: user.accessLevel,
        accessExpire: user.accessExpire ? user.accessExpire.toISOString().split('T')[0] : null,
        remainingFree: quotaInfo?.remainingFree || 0,
      },
      stats: {
        totalPractices,
        // 面试（含真题复盘）平均分，百分制
        avgScore,
        // 申论得分率（0-100 整数），已按各题满分归一，可与面试分横向对照
        shenlunScoreRate,
      },
    })
  } catch (error) {
    console.error('Get profile error:', error)
    return NextResponse.json(
      { error: '获取个人信息失败' },
      { status: 500 }
    )
  }
}
