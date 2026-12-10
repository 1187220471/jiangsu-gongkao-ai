import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

function pct(part: number, total: number): string {
  if (!total) return '-'
  return `${((part / total) * 100).toFixed(0)}%`
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[index]
}

async function main() {
  const daysArg = process.argv.find(arg => arg.startsWith('--days='))
  const days = Number(daysArg?.split('=')[1] || 7)
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000)

  let logs
  try {
    logs = await prisma.generationLog.findMany({
      where: { createdAt: { gte: since } },
      orderBy: { createdAt: 'asc' },
    })
  } catch (error) {
    const code = (error as { code?: string })?.code
    console.error(`读取 GenerationLog 失败${code ? `（${code}）` : ''}：表可能还没建，先在可达网络下执行 prisma db push。`)
    process.exitCode = 1
    return
  }

  if (logs.length === 0) {
    console.log(`近 ${days} 天没有生成日志。`)
    return
  }

  const success = logs.filter(log => log.success)
  const completed = success.filter(log => log.completedAt)
  const scored = completed.filter(log => typeof log.score === 'number')
  const withFacts = success.filter(log => log.facts.length > 0)
  const retried = success.filter(log => log.retryCount > 0)
  const chars = success.map(log => log.questionChars)
  const latencies = success.map(log => log.latencyMs)
  const avgScore = scored.length
    ? scored.reduce((sum, log) => sum + (log.score || 0), 0) / scored.length
    : 0

  console.log(`# 出题周报（近 ${days} 天）\n`)
  console.log(`- 生成请求：${logs.length}，成功 ${success.length}，成功率 ${pct(success.length, logs.length)}`)
  console.log(`- 事实命中：${withFacts.length} / ${success.length}（${pct(withFacts.length, success.length)}）`)
  console.log(`- 完成率：${completed.length} / ${success.length}（${pct(completed.length, success.length)}）`)
  console.log(`- 平均分：${scored.length ? avgScore.toFixed(1) : '-'}（样本 ${scored.length}）`)
  console.log(`- 平均字数：${chars.length ? Math.round(chars.reduce((a, b) => a + b, 0) / chars.length) : '-'}`)
  console.log(`- 重试率：${pct(retried.length, success.length)}`)
  console.log(`- 延迟 P50/P95：${percentile(latencies, 50)}ms / ${percentile(latencies, 95)}ms\n`)

  const byType = new Map<string, typeof logs>()
  for (const log of logs) {
    const list = byType.get(log.type) || []
    list.push(log)
    byType.set(log.type, list)
  }

  console.log('| 题型 | 生成 | 成功率 | 事实命中 | 完成率 | 平均分 | 重试率 |')
  console.log('|---|---|---|---|---|---|---|')
  for (const [type, list] of Array.from(byType.entries()).sort((a, b) => b[1].length - a[1].length)) {
    const ok = list.filter(log => log.success)
    const done = ok.filter(log => log.completedAt)
    const scoredList = done.filter(log => typeof log.score === 'number')
    const avg = scoredList.length
      ? (scoredList.reduce((sum, log) => sum + (log.score || 0), 0) / scoredList.length).toFixed(1)
      : '-'
    console.log(
      `| ${type} | ${list.length} | ${pct(ok.length, list.length)} | ${pct(ok.filter(log => log.facts.length > 0).length, ok.length)} | ${pct(done.length, ok.length)} | ${avg} | ${pct(ok.filter(log => log.retryCount > 0).length, ok.length)} |`,
    )
  }

  console.log('\n> 样本 <20 的分组只看趋势，不据此下结论。')
}

main()
  .catch(error => {
    console.error('报表生成失败：', error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
