/**
 * 面试题型的唯一真相源（2026-12-13）
 *
 * 全仓取用方式：
 * - 遍历展示：INTERVIEW_TYPES
 * - 英文 id → 中文名：interviewTypeLabel()
 * - 任意输入（中文名 / 旧 id / 标准 id）→ 标准 id：normalizeInterviewType()
 *
 * 禁止在页面或路由里另建题型映射表。新增/改名题型只改本文件。
 *
 * 注意区分：申论题型在 `src/lib/shenlunTypes.ts`（ShenlunQuestionType），
 * 是完全不同的一套分类，不要混用。
 */

export const INTERVIEW_TYPES = [
  { key: 'social', label: '社会现象类' },
  { key: 'attitude', label: '态度观点类' },
  { key: 'organize', label: '组织管理类' },
  { key: 'emergency', label: '应急应变类' },
  { key: 'relationship', label: '人际关系类' },
  { key: 'self', label: '自我认知类' },
  { key: 'situational', label: '情景模拟类' },
] as const

export type InterviewType = (typeof INTERVIEW_TYPES)[number]['key']

export const INTERVIEW_TYPE_LABELS: Record<InterviewType, string> = Object.fromEntries(
  INTERVIEW_TYPES.map((t) => [t.key, t.label]),
) as Record<InterviewType, string>

/** 旧客户端（小程序 1.0.2 等）仍在使用的题型 id 别名 */
export const INTERVIEW_TYPE_ALIASES: Record<string, InterviewType> = {
  comprehensive: 'social', // 旧「综合分析」= 社会现象 + 态度观点
  planning: 'organize',
  simulation: 'situational',
  material: 'social',
}

const LABEL_TO_KEY: Record<string, InterviewType> = Object.fromEntries(
  INTERVIEW_TYPES.map((t) => [t.label, t.key]),
) as Record<string, InterviewType>

/** 英文 id → 中文名；未知类型兜底为「社会现象类」（沿用历史行为） */
export function interviewTypeLabel(type: string): string {
  return INTERVIEW_TYPE_LABELS[type as InterviewType] || INTERVIEW_TYPE_LABELS.social
}

/**
 * 归一化题型输入：中文名 / 旧 id / 标准 id 都收敛到标准 id。
 * 无法识别时兜底 'social'（沿用 zhenti/evaluate 的历史行为）。
 */
export function normalizeInterviewType(raw: string | null | undefined): InterviewType {
  if (!raw) return 'social'
  const text = raw.trim()
  if (LABEL_TO_KEY[text]) return LABEL_TO_KEY[text]
  if (INTERVIEW_TYPE_ALIASES[text]) return INTERVIEW_TYPE_ALIASES[text]
  if (INTERVIEW_TYPE_LABELS[text as InterviewType]) return text as InterviewType
  return 'social'
}
