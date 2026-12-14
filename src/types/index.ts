import { INTERVIEW_TYPE_LABELS, type InterviewType } from '@/data/interviewTypes'

export interface User {
  id: string
  username: string
  nickname?: string
}

export interface RecordItem {
  id: string
  questionType: string
  question: string
  referenceAnswer?: string
  userAnswer?: string
  evaluation?: string
  score?: number
  createdAt: string
}

// 题型标签统一来自 src/data/interviewTypes.ts；此处仅追加 UI 层的「自定义题目」。
export type QuestionType = InterviewType | 'custom'

export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  ...INTERVIEW_TYPE_LABELS,
  custom: '自定义题目',
}
