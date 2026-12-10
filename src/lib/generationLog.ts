import { createHash, randomUUID } from 'crypto'
import { prisma } from './db'

export interface GenerationLogInput {
  userId: string
  type: string
  topic: string
  askMode: string
  angle: string
  stance: string
  facts: string[]
  factLevel?: string
  question: string
  latencyMs: number
  retryCount: number
  success: boolean
  errorCode?: string
}

let warned = false

function warnOnce(error: unknown) {
  if (warned) return
  warned = true
  const code = (error as { code?: string })?.code
  console.warn(`[generationLog] 写入失败（表未建或数据库不可达）${code ? ` code=${code}` : ''}`)
}

/** 题干归一化后取 SHA-256，用于把“生成”与“批改”连起来，不存题干全文 */
export function hashQuestion(question: string): string {
  return createHash('sha256').update(question.replace(/\s+/g, '').trim()).digest('hex')
}

/**
 * 写一条出题日志。数据库表未建/不可达时静默降级，不阻断出题。
 * 返回的 id 即使未落库也会返回，前端可原样回传，批改时匹配不到就跳过。
 */
export function logGeneration(input: GenerationLogInput): string {
  const id = randomUUID()
  void prisma.generationLog.create({
      data: {
        id,
        userId: input.userId,
        type: input.type,
        topic: input.topic,
        askMode: input.askMode,
        angle: input.angle,
        stance: input.stance,
        facts: input.facts,
        factLevel: input.factLevel ?? null,
        questionHash: hashQuestion(input.question),
        questionChars: input.question.replace(/\s+/g, '').length,
        latencyMs: input.latencyMs,
        retryCount: input.retryCount,
        success: input.success,
        errorCode: input.errorCode ?? null,
      },
    }).catch(warnOnce)
  return id
}

/** 批改成功后，把最近的同题生成记录标记为已完成，用于算完成率 */
export function linkGenerationCompletion(params: {
  userId: string
  question: string
  score: number
  recordId: string
}): void {
  void (async () => {
    const hash = hashQuestion(params.question)
    const log = await prisma.generationLog.findFirst({
      where: { userId: params.userId, questionHash: hash, completedAt: null },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    })
    if (!log) return
    await prisma.generationLog.update({
      where: { id: log.id },
      data: {
        completedAt: new Date(),
        score: params.score,
        recordId: params.recordId,
      },
    })
  })().catch(warnOnce)
}
