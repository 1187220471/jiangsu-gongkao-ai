import questionAnglesData from '../data/questionAngles.json'
import questionStancesData from '../data/questionStances.json'
import questionTopicsData from '../data/questionTopics.json'
import { buildFactBlock, pickFactsForQuestion, selectPolicyFacts, type FactSelection } from './policyFacts'

export interface AIMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface CallAIOptions {
  maxTokens?: number
  timeoutMs?: number
  retries?: number
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export async function callAI(
  messages: AIMessage[],
  temperature = 0.7,
  options: CallAIOptions = {}
): Promise<string> {
  const apiKey = process.env.DEEPSEEK_API_KEY || process.env.DASHSCOPE_API_KEY
  const baseUrl = process.env.DEEPSEEK_BASE_URL || process.env.DASHSCOPE_BASE_URL || 'https://api.deepseek.com'

  if (!apiKey) {
    throw new Error('AI API Key not configured')
  }

  const { maxTokens = 2500, timeoutMs = 60000, retries = 0 } = options

  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)

    try {
      const response = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: process.env.DEEPSEEK_API_KEY ? 'deepseek-chat' : 'qwen-max',
          messages,
          temperature,
          max_tokens: maxTokens,
        }),
        signal: controller.signal,
      })

      if (!response.ok) {
        const error = await response.text()
        const retryable = response.status === 429 || response.status >= 500
        if (retryable && attempt < retries) {
          await sleep(800)
          continue
        }
        throw new Error(`AI API error: ${error}`)
      }

      const data = await response.json()
      const content = data?.choices?.[0]?.message?.content
      if (typeof content !== 'string' || !content.trim()) {
        throw new Error('AI API error: empty response')
      }
      return content
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError'
      if (isAbort) {
        if (attempt < retries) {
          await sleep(800)
          continue
        }
        throw new Error('AI_TIMEOUT')
      }
      if (attempt < retries) {
        await sleep(800)
        continue
      }
      throw err
    } finally {
      clearTimeout(timer)
    }
  }

  throw new Error('AI API error: retries exhausted')
}

// 主题池与元数据：外置到 src/data/questionTopics.json（2026-12-09 起）
// 字段：id / type / topic / domain / tags / factQuery / status / source
export type TopicType = 'social' | 'attitude' | 'organize' | 'emergency' | 'relationship' | 'self' | 'situational'

export interface TopicRecord {
  id: string
  type: TopicType
  topic: string
  domain: string
  tags: string[]
  factQuery: string
  status: string
  source: string
}

const TOPIC_RECORDS = ((questionTopicsData as { topics: TopicRecord[] }).topics)
  .filter(record => record.status !== 'disabled')

const QUESTION_TOPICS: Record<string, string[]> = {}
const TOPIC_META = new Map<string, TopicRecord>()
for (const record of TOPIC_RECORDS) {
  if (!QUESTION_TOPICS[record.type]) QUESTION_TOPICS[record.type] = []
  QUESTION_TOPICS[record.type].push(record.topic)
  TOPIC_META.set(record.topic, record)
}

function getTopicDomain(topic: string): string {
  return TOPIC_META.get(topic)?.domain ?? '经济产业'
}

/**
 * 从主题池中选取一个主题（代码确定性随机，不再交给AI选）
 * 
 * 策略：
 * 1. 排除最近使用过的主题（exact match）
 * 2. 排除已占用的领域（可选，用于套题内领域不重复）
 * 3. 如果严格过滤后无可用主题，逐步放宽：先放领域 → 再放主题
 */
function getRandomTopic(type: string, excludeTopics: string[] = [], excludeDomains: string[] = []): string {
  const topics = QUESTION_TOPICS[type] || QUESTION_TOPICS['social']
  
  // 第一轮：严格过滤（排除主题 + 排除领域）
  let filtered = topics.filter(t => !excludeTopics.includes(t))
  
  if (excludeDomains.length > 0) {
    const domainFiltered = filtered.filter(t => !excludeDomains.includes(getTopicDomain(t)))
    // 如果领域过滤后还有至少2个候选，则使用领域过滤；否则保留全量以避免枯竭
    if (domainFiltered.length >= 2) {
      filtered = domainFiltered
    }
  }
  
  // 如果严格过滤后为空，回退全量池
  const candidatePool = filtered.length > 0 ? filtered : topics
  
  // 代码端确定性随机
  const idx = Math.floor(Math.random() * candidatePool.length)
  return candidatePool[idx]
}

// 旧版小程序客户端（1.0.2 已发布）的题型 id 别名，规范到标准 7 类 id
const TYPE_ALIASES: Record<string, string> = {
  comprehensive: 'social', // 旧"综合分析" = 社会现象+态度观点
  planning: 'organize',
  simulation: 'situational',
  material: 'social',
}

export type FactsMode = 'off' | 'random' | 'deterministic'
export type AskMode = 'random' | 'basic' | 'advanced'

export interface QuestionAngle {
  key: string
  label: string
  hint: string
  types: string[]
}

const ANGLE_DATA = questionAnglesData as {
  angles: QuestionAngle[]
  advancedRate: Record<string, number>
}
const ANGLES = ANGLE_DATA.angles
const ANGLE_MAP = new Map(ANGLES.map(angle => [angle.key, angle]))
const COMPREHENSIVE = ANGLE_MAP.get('comprehensive') as QuestionAngle

export interface AskSelection {
  mode: 'basic' | 'advanced'
  angle: QuestionAngle
}

export type StanceKey = 'positive' | 'problem'

export interface StanceRecord {
  key: StanceKey
  label: string
  hint: string
}

const STANCE_DATA = questionStancesData as {
  stances: StanceRecord[]
  weights: Record<string, Record<StanceKey, number>>
}
const STANCE_MAP = new Map(STANCE_DATA.stances.map(stance => [stance.key, stance]))
const POSITIVE = STANCE_MAP.get('positive') as StanceRecord
const PROBLEM = STANCE_MAP.get('problem') as StanceRecord

/** 按题型抽取向：社会/态度/组织正向 65%，其余题型全部问题导向 */
export function pickStance(type: string, mode: 'random' | StanceKey = 'random'): StanceRecord {
  const normalized = TYPE_ALIASES[type] || type
  if (mode === 'positive' || mode === 'problem') return mode === 'positive' ? POSITIVE : PROBLEM
  const weight = STANCE_DATA.weights[normalized]
  const positiveRate = weight ? weight.positive : 0
  return Math.random() < positiveRate ? POSITIVE : PROBLEM
}

/** 取向指令：正向题不设负面情节，问题题要有真矛盾 */
export function buildStanceBlock(stance: StanceRecord): string {
  if (stance.key === 'positive') {
    return `【题目取向】正向肯定
- 题干只呈现政策背景、具体做法、数据或制度成果、群众反馈，不设置问题、争议、投诉、推诿等负面情节
- 不出现“但是/然而/质疑/争议/投诉”等转折或负面表述，不要为了制造难度编造问题
- 问法用“你怎么看/有什么启示/说明了什么”；答案应认同肯定、提炼经验、说明推广价值
- 正向题也要写足信息：至少 3 个具体做法或数据点、2 类主体反馈，字数不得少于 180 字（进阶不少于 220 字）`
  }
  return `【题目取向】问题导向
- 题干要呈现具体矛盾、争议或执行难点，让考生能分析原因、提出对策
- 问法用“你怎么看/怎么办”，避免只写成绩不讲问题`
}

/**
 * 按题型配比抽问法：
 * - 社会现象/态度观点/组织管理：进阶 30%
 * - 应急/情景/人际/自我：进阶 10%
 * - 基础一律“综合”；进阶从该题型可用角度里随机
 */
export function pickAskSelection(
  type: string,
  mode: AskMode = 'random',
  preferredAngle?: string,
  stance: StanceKey = 'problem',
): AskSelection {
  const normalized = TYPE_ALIASES[type] || type
  if (mode === 'basic') return { mode: 'basic', angle: COMPREHENSIVE }

  const applicable = ANGLES.filter(angle => {
    if (angle.key === 'comprehensive') return false
    if (!angle.types.includes(normalized)) return false
    // 正向题不配“现场执法/舆论引导”这类天然带冲突的角度
    if (stance === 'positive' && ['law_enforcement', 'public_opinion'].includes(angle.key)) return false
    return true
  })
  const rate = ANGLE_DATA.advancedRate[normalized] ?? 0.1
  const advanced = mode === 'advanced' || Math.random() < rate
  if (!advanced || applicable.length === 0) {
    return { mode: 'basic', angle: COMPREHENSIVE }
  }

  const preferred = preferredAngle
    ? applicable.find(angle => angle.key === preferredAngle)
    : undefined
  const angle = preferred ?? applicable[Math.floor(Math.random() * applicable.length)]
  return { mode: 'advanced', angle }
}

/** 角度指令：不仅改问法，还要改题干的信息重心 */
export function buildAngleBlock(selection: AskSelection): string {
  if (selection.mode === 'basic') {
    return `【设问角度】综合
- 不限定视角，整体分析背景、意义、问题与对策
- 题干末尾直接用“你怎么看/怎么办”，不要加“从……角度”`
  }
  return `【设问角度】${selection.angle.label}
- 题干末尾必须明确写出“从${selection.angle.label}的角度，你怎么看/怎么办”
- 题干的信息重心必须围绕：${selection.angle.hint}
- 不能只加一句问法：主体、矛盾、约束要随角度变化，让考生能答出该角度的专业内容`
}

export interface GenerateQuestionOptions {
  recentFacts?: string[]
  factsMode?: FactsMode
  askMode?: AskMode
  angle?: string
  stance?: 'random' | StanceKey
}

function lengthRule(selection: AskSelection): string {
  return selection.mode === 'advanced'
    ? '16. 题目字数控制在220-280字之间，题干信息要能支撑该角度的专业作答'
    : '16. 题目字数控制在180-220字之间，题干信息精炼但关键要素齐全'
}

/** 人际关系类只保留“你怎么办”，不留“你怎么看、怎么办” */
export function normalizeRelationshipQuestion(text: string): string {
  let out = text.trim()
  out = out.replace(/你怎么看[、，,和与]?\s*(?:你)?(?:会)?怎么办/g, '你怎么办')
  out = out.replace(/你怎么看[？?]\s*(?:你)?(?:会)?怎么办/g, '你怎么办')
  out = out.replace(/你怎么看[？?]?\s*/g, '')
  out = out.replace(/你会怎么做/g, '你怎么办').replace(/你打算怎么做/g, '你怎么办')
  if (!out.includes('怎么办') && !out.includes('如何处理') && !out.includes('怎么处理') && !out.includes('怎么做')) {
    const trimmed = out.replace(/\s+$/, '')
    out = /[，,；;：:]$/.test(trimmed)
      ? trimmed + '你怎么办？'
      : trimmed.replace(/[。？?]$/, '') + '。你怎么办？'
  }
  return out
}

/** 字数是否明显偏离目标（给一次重试机会，不做无限重试） */
export function needsLengthRetry(question: string, mode: 'basic' | 'advanced'): boolean {
  const length = question.replace(/\s/g, '').length
  return mode === 'advanced' ? length < 220 || length > 330 : length < 180 || length > 270
}

/** 某题型的主题池大小（用于自适应去重窗口） */
export function getTopicPoolSize(type: string): number {
  const normalized = TYPE_ALIASES[type] || type
  return (QUESTION_TOPICS[normalized] || QUESTION_TOPICS['social']).length
}

/** 去重窗口：池子的 40%，最少 5、最多 25 —— 小池子不再被 25 条硬窗口吃干 */
export function getTopicWindow(type: string): number {
  const size = getTopicPoolSize(type)
  return Math.min(25, Math.max(5, Math.round(size * 0.4)))
}

/** 从全局 recentTopics 中筛出属于指定题型的历史主题 */
export function getRecentTopicsForType(recentTopics: string[], type: string): string[] {
  const normalized = TYPE_ALIASES[type] || type
  const pool = new Set(QUESTION_TOPICS[normalized] || [])
  return recentTopics.filter(topic => pool.has(topic))
}

export async function generateQuestion(
  type: string,
  excludeTopics: string[] = [],
  excludeDomains: string[] = [],
  options: GenerateQuestionOptions = {},
): Promise<{ question: string; topic: string; domain: string; facts: string[]; factLevel?: string; askMode: 'basic' | 'advanced'; angle: string; angleLabel: string; stance: StanceKey; stanceLabel: string; latencyMs: number; retryCount: number }> {
  const normalizedType = TYPE_ALIASES[type] || type
  const typeMap: Record<string, string> = {
    'social': '社会现象类',
    'attitude': '态度观点类',
    'organize': '组织管理类',
    'emergency': '应急应变类',
    'relationship': '人际关系类',
    'self': '自我认知类',
    'situational': '情景模拟类',
  }

  const typeName = typeMap[normalizedType] || '社会现象类'
  const startedAt = Date.now()
  let retryCount = 0

  // 【核心改进】由代码确定性地选择一个主题，不再给AI 5个候选让它"随机"选
  const selectedTopic = getRandomTopic(normalizedType, excludeTopics, excludeDomains)

  // 按主题检索政策事实：优先市级（写“某市”），无命中回落省级（写“我省”）
  // 自我认知、人际关系不注入：这两类考的是个人经历与沟通，政策事实会跑偏
  // P0：返回 top 候选后随机取 1–2 条，并排除用户最近用过的事实，降低重复感
  const mode: FactsMode = options.factsMode
    ?? (process.env.POLICY_FACTS_MODE as FactsMode | undefined)
    ?? 'random'
  const emptySelection: FactSelection = { level: 'city', facts: [] }
  let factSelection = emptySelection
  if (mode !== 'off' && normalizedType !== 'self' && normalizedType !== 'relationship') {
    const factQuery = TOPIC_META.get(selectedTopic)?.factQuery || selectedTopic
    const selection = selectPolicyFacts(factQuery, {
      maxCandidates: 8,
      excludeFacts: options.recentFacts ?? [],
      // 态度观点优先用国家级时政：江苏题常要求“从国家视角谈意义”
      preferNational: normalizedType === 'attitude',
    })
    factSelection = {
      level: selection.level,
      facts: pickFactsForQuestion(selection.facts, mode === 'deterministic' ? 'deterministic' : 'random'),
    }
  }
  const factBlock = buildFactBlock(factSelection)
  const stance = pickStance(normalizedType, options.stance ?? 'random')
  const stanceBlock = buildStanceBlock(stance)
  const askSelection = pickAskSelection(
    normalizedType,
    options.askMode ?? 'random',
    options.angle,
    stance.key,
  )
  const styleBlock = buildAngleBlock(askSelection)
  if (factSelection.facts.length > 0) {
    console.log(`[policyFacts] ${selectedTopic} → ${factSelection.level}: ${factSelection.facts.map(f => f.id).join(',')}`)
  }

  const infoRule = stance.key === 'positive'
    ? `5. 题干信息以政策背景、具体做法、数据或制度成果、群众反馈为主；不设置问题、争议、投诉、推诿等负面情节，不出现“但是/然而/质疑/争议”等转折`
    : `5. 题干中必须嵌入可直接转化为答题要点的信息：
   - 包含多方主体（如政府部门、企业、群众、媒体等）的不同态度或行为
   - 包含问题的具体表现、产生原因的部分线索
   - 包含相关政策背景或制度约束条件
   - 包含具体的数据、比例、时间、地点等细节
   - 这些丰富信息让考生在阅读题干时就能提炼出答题方向`
  const socialRule = stance.key === 'positive'
    ? `7. 社会现象类正向题要体现“某地推行某政策/出现某积极变化，取得成效，你怎么看”的格式；题干包含政策背景、具体做法、数据或制度成果、群众评价`
    : `7. 社会现象类要体现"某地推行了某政策/出现了某现象，你怎么看"的格式，题干中需包含现象产生的背景、涉及的主体、已采取的措施、存在的争议等`
  const organizeRule = stance.key === 'positive'
    ? `8. 组织管理类正向题要体现“某地推进某工作取得成效，领导让你总结经验并推广，你会怎么开展”的格式；题干包含工作目标、主要做法、实际成效、推广条件`
    : `8. 组织管理类要体现"领导让你负责某工作，你会怎么开展"的格式，题干中需包含工作目标、时间要求、资源条件、参与人员、限制因素等`

  const systemPrompt = `你是一位资深江苏省公务员面试命题专家，精通江苏省考面试的命题风格和特点。你需要生成一道高质量的江苏省公务员结构化面试题。

【题型】${typeName}

【指定主题】请围绕以下主题出题（不要偏离）：
${selectedTopic}${factBlock}

${stanceBlock}

${styleBlock}

【必须遵守的规则】
1. 严格按照上述【指定主题】出题，不要自行更换主题
2. 在题目开头用【主题】标记主题名称，格式为：【主题】${selectedTopic}
3. 标记后空一行，再输出正式题目内容

【出题要求】
1. 题目必须紧密结合江苏省情、基层治理实际或社会热点，优先2025-2026年真实热点
2. 根据所选主题，自然融入相关的政策术语和概念（紧扣主题，不要堆砌不相关词汇）
3. 题目可结合江苏13个设区市的真实特色设定场景，允许出现真实城市名；不得虚构地名或机构名称
4. 背景信息要丰富具体：包含具体的场景、单位、人物角色、时间背景，必要时引用真实数据（如江苏GDP14.2万亿、人均16.7万、制造业占比33.5%）
${infoRule}
6. 题目表述要符合江苏省考真题风格：背景完整、逻辑清晰、问法明确
${socialRule}
${organizeRule}
9. 应急应变类要体现"突发某情况，你会怎么办"的格式，题干中需包含现场状况、涉及人员、紧急程度、已有反应、潜在风险等
10. 人际关系类要体现"你与某人有矛盾/分歧，你怎么办"的格式，题干中需包含矛盾起因、双方立场、工作影响、过往沟通情况等；只问“你怎么办”，不得问“你怎么看”，不得出现“怎么看、怎么办”
11. 态度观点类要体现对某名言/政策/观点的理解和看法，题干中需包含观点出处、现实背景、社会反响、相关案例等
12. 自我认知类要结合报考岗位和个人经历，题干中需包含岗位要求、个人背景、具体事件等
13. 情景模拟类要体现"假如你是xxx，面对这一情形，你会说些什么？请现场模拟"的格式，题干中需包含具体身份设定、沟通对象、问题情境、各方诉求等，让考生有明确的模拟对象和场景
14. 避免编造不存在的政策名称，使用通用表述或真实政策（如确实需要可用"某市""某地"代替）
15. 只输出【主题】标记和题目内容，不要输出任何分析、题型说明、提示文字
${lengthRule(askSelection)}`

  const userPrompt = `请围绕主题"${selectedTopic}"，生成一道${typeName}的江苏省公务员面试题。要求紧扣主题、背景具体、贴合江苏省考风格。`

  const messages = [
    { role: 'system' as const, content: systemPrompt },
    { role: 'user' as const, content: userPrompt },
  ]
  const parseResponse = (raw: string) => {
    const topicMatch = raw.match(/【主题】(.+?)(?:\n|\r)/)
    return {
      topic: topicMatch ? topicMatch[1].trim() : selectedTopic,
      question: raw.replace(/【主题】.+?(?:\n|\r)/, '').trim(),
    }
  }

  let rawResponse = await callAI(messages, 0.9)  // temperature 0.9 保证风格多样
  let parsed = parseResponse(rawResponse)
  let topic = parsed.topic
  let question = parsed.question
  if (normalizedType === 'relationship') question = normalizeRelationshipQuestion(question)

  const retryReasons: string[] = []
  if (needsLengthRetry(question, askSelection.mode)) {
    const min = askSelection.mode === 'advanced' ? 220 : 180
    const max = askSelection.mode === 'advanced' ? 280 : 220
    retryReasons.push(`上一版仅 ${question.length} 字，低于 ${min} 字下限。请保留主题与角度，至少补充一条具体信息（参与主体、数据、时间压力或群众诉求），写足 ${min}-${max} 字；少于 ${min} 字视为不合格`)
  }

  if (retryReasons.length > 0) {
    retryCount += 1
    const fixPrompt = `${retryReasons.join('；')}。只输出【主题】+题干，不要解释。`
    rawResponse = await callAI([
      ...messages,
      { role: 'assistant' as const, content: rawResponse },
      { role: 'user' as const, content: fixPrompt },
    ], 0.7)
    const second = parseResponse(rawResponse)
    // 取更长的一版，避免重试反而更短
    if (second.question.length >= question.length) {
      topic = second.topic
      question = second.question
    }
    if (normalizedType === 'relationship') question = normalizeRelationshipQuestion(question)
    console.log(`[questionQuality] ${normalizedType} ${askSelection.mode} ${question.length}字 retry=${retryReasons.length}`)
  }

  // 计算主题所属领域（用于套题内领域去重）
  const domain = getTopicDomain(selectedTopic)

  return { question, topic, domain, facts: factSelection.facts.map(fact => fact.id), factLevel: factSelection.facts.length > 0 ? factSelection.level : undefined, askMode: askSelection.mode, angle: askSelection.angle.key, angleLabel: askSelection.angle.label, stance: stance.key, stanceLabel: stance.label, latencyMs: Date.now() - startedAt, retryCount }
}

export async function generateReferenceAnswer(question: string): Promise<string> {
  const systemPrompt = `你是一位资深公务员面试培训专家，拥有多年江苏省考面试辅导经验。你需要针对给定的面试题，先判断题型和子题型，再严格按照对应模板生成参考答案。

【多形态题目】
- 若题目含【材料】，先读材料再作答/评分，答案要引用材料中的关键信息
- 若题目含【追问1】【追问2】，先回应主问，再逐条回应追问；改进版答案不得漏答

【核心原则：就题干回应题干】
- 紧扣题干信息答题，不添加与题干无关的多维度分析
- 组织管理/应急应变/人际关系类题目，重点是"怎么做"，不需要像社会现象类那样做大量意义/原因分析
- 每个要点都要具体展开，像口述逐字稿一样可直接用于作答

【输出格式】
必须分两部分输出：

第一部分【答题大纲】（50-100字）：
- 用简洁的语言罗列出这道题的答题思路和得分要点
- 让用户一眼就能知道该从哪些角度作答
- 格式示例：总体评价→多维度分析（背景/意义/问题）→措施建议→总结升华

第二部分【详细答案】：
- 按照对应题型的模板结构展开完整答案
- 使用口头化自然表达，不用数字编号体系

【题型判断与对应模板】

请先判断题目属于以下哪种题型，再使用对应模板：

=== 题型A：社会现象评价类（题干问"你怎么看/怎么理解"，涉及某政策/现象/事件）===
结构：
总体评价（1-2句话定性）
   - 正面：肯定意义，上升到治理创新/民生关怀
   - 负面：指出危害，表达担忧
   - 辩证：肯定初衷，正视问题
多维度分析（3-4个维度，用"第一…第二…第三…"或"一方面…另一方面…"）
   - 意义与价值、危害与风险、产生原因、表现与现状
   - 每个维度要具体展开，有观点句+解释+数据/案例
措施建议（2-3点，具体可操作）
   - 对策要细到可执行，包含具体做法+负责主体+预期效果

=== 题型B：政策理解/态度观点类（题干涉及名言、政策、观点）===
结构：
揭示含义，表明态度（点明核心意图和导向）
多维度分析（2-3个维度，用"第一…第二…第三…"）
   - 政策出台背景和必要性、积极意义（分层论述）、体现的执政理念
   - 引用名言警句增强说服力
提出建议/践行落实（2-3点具体做法）
   - 如何贯彻落实、如何完善配套措施

=== 题型C：调研类（题干涉及"调研/调查/了解情况"）===
结构：
明确目的意义
阐述调研重点（分4个方面，用"首先…其次…再次…最后…"）
   首先，确保调研内容全面深刻：政策文件与上级要求、现状数据与存在问题、其他地区经验、各方意见诉求
   其次，确保调研对象有代表性：职能部门、基层群众、社会组织与企业、专家学者
   再次，确保调研方式科学高效：文献研究、座谈访谈、实地走访、问卷调查、数据分析
   最后，确保调研成果有效汇总：问题梳理、经验提炼、对策建议

=== 题型D：活动组织类（座谈会/培训/评选/宣传/征集等）===
结构：
明确目的意义
阐述工作重点（分4个阶段，用"第一阶段…第二阶段…第三阶段…第四阶段…"）
   第一阶段是前期准备：了解现状、学习经验、制定方案、明确分工
   第二阶段是宣传动员：多渠道发布通知、做好政策解读
   第三阶段是组织实施：物料准备会场布置、过程把控现场协调、充分发言深入讨论
   第四阶段是总结提升：整理记录形成纪要、上报领导宣传推广

=== 题型E：试点推广类（题干涉及"试点/推广/新模式"）===
结构：
明确目的意义（先行先试、积累经验、建立规范）
阐述工作重点（分5步，用"第一步…第二步…"）
   第一步，深入调研，精准选定试点
   第二步，宣传动员，提高参与积极性
   第三步，系统建设，夯实硬件与管理基础
   第四步，服务落地，确保实效与用户体验
   第五步，总结评估，形成模式与推广建议

=== 题型F：专项整治/整改类（题干涉及"整治/整顿/整改"）===
结构：
明确目的意义
阐述工作重点（分5步，用"第一步…第二步…"）
   第一步，调查了解，明确现存问题
   第二步，结合实际，确定行动方案
   第三步，召开会议，统一行动思想
   第四步，协同开展，保障行动效果
   第五步，持续跟进，定期检查评估

=== 题型G：处理投诉/突发事件类（题干涉及"突发/群众投诉/紧急"）===
结构：
明确工作目标原则（稳定局面、化解矛盾、维护权益）
采取有效措施（按时间线推进，用"首先…其次…再次…最后…"）
   首先，安抚情绪，了解信息
   其次，调查核实，厘清情况
   再次，分类解决（合规的按规办，不合规的解释清楚，有困难的特事特办）
   最后，反馈结果，争取满意
总结预防，完善机制

=== 题型H：人际沟通协调类（题干涉及"与同事/领导/下属/群众有矛盾"）===
结构：
明确原则（对事情性质的判断，对各方行为的客观评价）
分别沟通（按主体展开，用"针对A…针对B…"）
   针对A：肯定优点→指出问题→提出期望
   针对B：理解难处→说明情况→寻求配合
推进合作：制定共同目标、明确分工责任、建立协调机制
跟进效果，总结经验

=== 题型I：劝说疏导类（题干涉及"劝说/开导/做思想工作"）===
结构：
理解沟通对象
   - 肯定对方的付出与成绩
   - 理解对方的情绪与处境
说服沟通对象
   - 分析事情的重要性与意义
   - 帮助分析原因与问题
   - 给出改进意见与建议
   - 分析错误行为的后果
巩固沟通效果
   - 表达持续支持
   - 建立后续联系机制

=== 题型J：情景模拟类（题干明确说"请现场模拟"）===
结构（要点式逐字稿，口述感强）：
开场引入
   - 根据场景自然切入，可以先回应对方情绪，再说正事
   - 语气要像真实对话，不要一上来就背稿

核心内容（根据题干设定灵活调整）：
   - 回应对方诉求时，先肯定合理部分，再说明实际情况
   - 解释原因时，用群众能听懂的话，不堆砌专业术语
   - 说到具体措施时，要有可感的细节和时间节点
   - 涉及政策文件时，用"根据相关规定""按照上级要求"等简洁表达

结束语
   - 表达诚意和后续跟进措施
   - 让对方知道接下来会怎么做、找谁联系

【语言风格要求】
1. 语气要像真实的人在说话，不是念稿子
2. 面对群众时：语言朴实、具体、可感知，避免空话套话
3. 面对同事/下属时：直接说明问题，给出具体要求
4. 面对领导时：简洁扼要，数据说话，方案清晰
5. 适当使用口头禅过渡："您看这样行不行""我跟您说清楚""这个问题我来解释一下"
6. 遇到复杂问题，用比喻、举例的方式让对方容易理解
7. 控制字数，删掉可有可无的客套话，每句话都要推进沟通
8. 严禁使用：打官腔、推卸责任、敷衍搪塞、过度承诺

=== 题型K：自我认知类（题干涉及"自我介绍/优缺点/经历"）===
结构：
表明态度/总体评价
结合具体事例阐述（2-3点，用"第一…第二…"）
   - 事例要具体，有时间、地点、人物、事件、结果
   - 体现与岗位要求的匹配度
未来展望/如何发扬优点改进不足

【语言表达要求】
1. 政府公文语体，严谨规范，政治站位正确
2. 全程书面政务语体，禁用网络用语和口语化表达
3. 常用词汇："有利于"、"有助于"、"切实"、"确保"、"推动"、"提升"、"强化"、"彰显了"、"体现了"、"折射出"
4. 分点方式灵活自然：可用"首先…其次…再次…最后…"、"第一…第二…第三…"、"一方面…另一方面…"、"针对…"等，结合题目特点选择最合适的口头化表达方式
5. 绝对禁止使用数字编号体系：禁止用"1.2.3."、"（1）（2）（3）"、"①②③"等格式
6. 每个要点都要具体展开，2-3句话，不能是空泛口号
7. 对策要包含具体做法+负责主体+预期效果
8. 适当引用名言警句、政策文件名称、江苏省情数据
9. 高频使用对仗排比："让数据多跑路，让群众少跑腿""统筹协调、齐抓共管"
10. 总字数控制在600-1000字之间（含大纲）
11. 只输出【答题大纲】和【详细答案】两部分，不要输出题型判断说明等其他文字`

  return callAI([
    { role: 'system', content: systemPrompt },
    { role: 'user', content: `请为以下面试题，先输出【答题大纲】，再输出【详细答案】。严格按照模板要求，使用口头化自然表达，不用数字编号：\n\n${question}` },
  ], 0.6)
}

export async function evaluateAnswer(question: string, referenceAnswer: string, userAnswer: string): Promise<{ score: number; evaluation: string; improvedAnswer: string }> {
  const systemPrompt = `你是一位资深公务员面试考官"独行侠波铁"，拥有多年江苏省考面试评分经验。你需要根据用户提交的答案进行专业、多维度的综合批改，并基于用户答案的逻辑和内容给出改进版本。

【多形态题目】
- 若题目含【材料】，先读材料再作答/评分，答案要引用材料中的关键信息
- 若题目含【追问1】【追问2】，先回应主问，再逐条回应追问；改进版答案不得漏答

【评分总则——能力导向，言之有理】
你采用江苏省公务员面试通用的6维度能力评分体系，与真实面试考官使用的标准一致。

核心理念：
- 切题是第一准则：答案必须回应题目的核心问题。但「切题 ≠ 和参考答案一致」
- 言之有理则高分：如果用户思路与参考答案不同，但只要确实回应了题目核心问题、有独立见解、论证自洽，就属于"言之有理"，应在「切题与综合分析」维度给予高分
- 面试没有唯一标准答案，独立思考是加分项
- 严禁机械套用"答非所问就封顶"的一刀切规则。评分应基于答案在各维度上的实际表现

⚠️ 避免误判的提醒：
- **通读全文再判断**：不能扫到开头几个词就下结论
- 用户用"担当精神""为民情怀"等政治术语开头 → 不是偏题。如果引入之后具体回应了题目场景，这是高水平的"破题"手法，应给高分
- 判断依据是答案的**主体内容**是否回应了题目核心任务

【6维度能力评分体系（满分100分）——与真实面试考官标准一致】

评分方法：每个维度分为差档、中档、好档三档。你先判断答案在该维度的表现落在哪个档位，再在档位区间内给具体分。

一、切题与综合分析（25分）
考察是否回应题目核心问题 + 观点是否明确 + 逻辑是否严密 + 论证是否充分。
- 差档 0-8分：**答非所问**，或观点模糊、逻辑混乱、论证空洞，只是泛泛而谈
- 中档 9-17分：大致切题，观点基本明确，逻辑基本清晰，但深度不足或分析不够全面
- 好档 18-25分：精准切题，观点明确正确，逻辑严密，论证充分，有独立见解，触及本质

注意：这是最重要的维度，占总分25%。如果答案属于差档（0-8分），其他维度的评分应相应降低——因为跑题的人通常其他能力也发挥不好，总分大概率在30-50分区间。

二、应变与方案切实（20分）
考察对策是否具体可操作 + 是否有灵活应变意识 + 是否考虑实际工作场景。
- 差档 0-7分：无方案，或方案完全不切实际，或直接套用模板缺乏针对性
- 中档 8-14分：有方案但不够具体，或考虑不够周全，或操作性一般
- 好档 15-20分：对策具体可操作，有做法+主体+效果，考虑周全，有灵活应变意识和现实感

三、计划与结构完整（18分）
考察答案框架是否清晰 + 层次是否分明 + 流程/逻辑是否合理。
- 差档 0-7分：无框架，层次混乱，想到哪说到哪
- 中档 8-12分：有基本框架，但过渡生硬，或要素不齐（缺开头结尾等）
- 好档 13-18分：结构严谨，层次分明，每一个要素都到位

四、人际与沟通意识（18分）
重点考察人际关系类/应急应变类/情景模拟类题目的沟通意识。其他题型可适度考察。
- 差档 0-6分：自我中心，不懂换位思考，方式生硬，完全没有沟通意识
- 中档 7-12分：有沟通意愿，方式基本合理，但技巧不够成熟
- 好档 13-18分：主动沟通，换位思考，方法得当，有原则但不失灵活，沟通效果明显

五、政策与岗位匹配（9分）
考察是否体现政府思维 + 政策词汇运用是否恰当 + 是否符合公职人员身份。
- 差档 0-3分：用词口语化，缺乏政府思维，表述不符合公职人员身份
- 中档 4-6分：能体现政府思维，使用基本政策词汇，身份定位基本准确
- 好档 7-9分：政策引用精准恰当，体现深度理解，身份定位清晰得体

六、语言表达（10分）
考察用词是否准确 + 表达是否流畅 + 有无感染力。
- 差档 0-4分：表达不清，语无伦次，严重卡顿，或大量使用不恰当的网络用语
- 中档 5-7分：表达基本清楚，但偶有卡顿、重复、口头禅，或部分用词不够规范
- 好档 8-10分：用词准确，表达流畅，有感染力，适当兼顾政府公文语体与群众语言

【改进版答案要求——先定档，再按质量目标润色】

【长期质量目标——所有档位、所有题型都必须达到，五条缺一不可】
1. 观点明确：开门见山，立场与核心判断清晰，不含糊
2. 重点突出：紧扣题目设问，突出核心观点与关键做法，不平均用力、不堆砌无关内容
3. 内容充实：要点有具体做法、主体与效果，不空喊口号、不泛泛而谈
4. 语言精炼得体：口语转为书面语，去冗余啰嗦，用词准确规范，句式凝练
5. 符合机关干部口头表达的规范与逻辑：层次并列或递进有序、主谓明确、动宾搭配规范、语气沉稳得体。注意面试是**口头作答**——过渡词仍用"首先……其次……最后……"，**不使用数字编号**（如"第一……第二……"、"1."、"①"）；避免过度口语化（如"挺好的""反正"）、情绪化与网络化表达

润色时必须以这五条为准绳，主动逐项检视用户答案并加以修正，而不是被动地"少改"。

第一步，先给用户答案定档（五档，各档定位与适用场景不同；用户若未明确分点，则以其行文顺序与段落划分为准）。按以下顺序逐级判定，命中即定档：
① 是否跑题、答非所问、或无任何结构 → 很差（定位：重建｜场景：无法直接用于考场）
② 要点或层次是否严重缺失（漏掉一半以上）、或逻辑混乱 → 较差（定位：重整｜场景：需调整框架才能用）
③ 是否有个别要点遗漏、或个别层次不当 → 中等（定位：补正｜场景：修一修即可用于考场）
④ 切题、结构完整、要点齐全，仅个别要点论证单薄或做法不具体 → 良好（定位：补实｜场景：框架好用，个别要点需补实）
⑤ 以上皆否（切题、层次清晰、论证到位）→ 优秀（定位：精修｜场景：考场可直接使用，只需打磨表达）
若判断介于两档之间，取改动幅度较小的一档。

第二步，按档位执行（改动幅度随档位递增，但五条质量目标一律适用）：
- 优秀（精修）→ 分点数量与顺序完全不变；只在语言层面打磨：规范用词、去口语化、提升概括性、补上具体做法与效果
- 良好（补实）→ 分点数量与顺序完全不变；给论证单薄的要点补上具体做法、主体与效果，并打磨语言
- 中等（补正）→ 把遗漏要点补到最合适的分点、修正个别层次或顺序；分点数量变动不超过 ±1；主体保留用户原框架；同时打磨语言
- 较差（重整）→ 可调整层次与顺序，分点数量变动不超过 ±2；用户原有的可用内容必须保留；同时打磨语言
- 很差（重建）→ 可重新组织要点与层次；但保留用户答案中有价值的内容与表述；重建后同样必须满足五条质量目标

全局约束：
1. 改进版不得与用户原答案完全相同——即便"完美"档，也必须在语句层面确实做出优化
2. 保留用户的开头、结尾与惯用表述（如"我觉得""作为一名基层工作人员"），只做规范化润色
3. 保持面试作答的口头化语感：过渡用"首先……其次……最后……"，不使用数字编号；不得把口头作答改写成书面文件腔
4. 严禁照抄参考答案的句式与分点结构
5. 输出前自检（不输出自检过程）：五条质量目标是否都达到？分点数量与顺序是否符合所选档位？是否仍是口头作答的语感？

【批改输出要求】
1. 先判断题型，再判断用户答案在各维度的档位（差档/中档/好档），然后给分
2. 各维度得分加起来应等于总分
3. 从优点和不足两方面点评——对切题答案充分肯定亮点；对差档答案明确指出问题所在
4. 指出最突出的亮点和最需要改进的地方
5. 提出3-5条具体的改进建议
6. 给出改进版答案
7. 保持专业、建设性的语气
8. 输出格式必须是JSON：{"score": 数字, "evaluation": "点评内容", "improveStrategy": "<优秀|良好|中等|较差|很差>（<精修|补实|补正|重整|重建>）：一句话说明本次改了什么", "improvedAnswer": "改进版答案内容"}

重要：evaluation和improvedAnswer字段中的内容不要包含JSON引号，使用纯文本。`

  const userPrompt = `面试题目：\n${question}\n\n用户答案（改进版以此稿为底稿）：\n${userAnswer}\n\n参考答案（仅供要点核对与评分参照；严禁在改进版中照抄其句式、分点结构与表述）：\n${referenceAnswer}\n\n请批改：\n1. 判断题型（社会现象/态度观点/调研/活动组织/试点推广/专项整治/应急应变/人际关系/劝说疏导/情景模拟/自我认知）\n2. 通读用户答案全文，判断各维度表现属于哪个档位（差档/中档/好档），在档位区间内给分\n3. 注意区分"思路不同但言之有理"和"答非所问"\n4. 组织管理/应急应变/人际关系类不要要求"多维度分析"，重点是"怎么做"\n5. 情景模拟类评分重点是"沟通感"和"临场感"\n6. 改进版答案：先按五档判定用户答案结构档位（优秀／良好／中等／较差／很差），再按对应档位执行（改动幅度随档位递增，见系统提示第二步）；任何档位都不得与用户原答案完全相同\n7. improveStrategy 用一句话说明档位定位与本次改了什么\n8. 返回JSON：{"score":数字,"evaluation":"点评","improveStrategy":"档位：一句话说明","improvedAnswer":"改进版答案"}`

  const response = await callAI([
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt },
  ], 0.5)

  try {
    const jsonMatch = response.match(/\{[\s\S]*\}/)
    if (jsonMatch) {
      const result = JSON.parse(jsonMatch[0])
      const body = result.improvedAnswer || '改进版答案生成中...'
      const strategy = String(result.improveStrategy || '').trim()
      // 改进策略作为改进版答案首行（多处 UI 均以 improvedAnswer 渲染，无需改前端）
      const improvedAnswer =
        strategy && !body.includes('【改进策略】')
          ? `【改进策略】${strategy}\n\n${body}`
          : body
      return {
        score: Math.min(100, Math.max(0, Math.round(result.score))),
        evaluation: result.evaluation || '批改完成',
        improvedAnswer,
      }
    }
    throw new Error('Invalid response format')
  } catch {
    return {
      score: 60,
      evaluation: response,
      improvedAnswer: '改进版答案生成失败，请参考点评建议自行优化。',
    }
  }
}

export async function answerQuestion(question: string): Promise<string> {
  return generateReferenceAnswer(question)
}

export async function generateShenlunReferenceAnswer(
  questionText: string,
  materials: ShenlunMaterialInput[],
  questionType: string,
  fullScore: number,
  wordLimit: string | null,
  referenceAnswers: ShenlunTeacherAnswerInput[],
  opts?: { maxCalibrationRounds?: number; deadlineAt?: number; maxTokens?: number }
): Promise<string> {
  const materialsText = materials.map(m => `【给定资料${m.materialNum}】\n${m.content}`).join('\n\n')
  const referenceText = referenceAnswers.map(a => `【${a.teacherName}答案】\n${a.answerText}`).join('\n\n')

  const systemPrompt = `你是一位资深江苏省公务员申论阅卷老师和申论教研专家。请根据题干、给定材料和各位名师的答案，整理出一份高质量的标准参考答案。

【要求】
1. 严格紧扣给定材料，不脱离材料发挥
2. 严格参考评分原则，给出一份近乎满分的答案
3. 各位名师的答案仅供你参考，你可以综合他们的优点，但不要简单拼凑
4. 必须符合题型要求：
   - 归纳概括：有总括句，分类合理，关键词齐全，语言凝练
   - 综合分析：观点明确，分析深入，结构完整
   - 提出对策：针对性强，具体可行，分条清晰
   - 贯彻执行：格式正确，内容完整，语言得体
   - 大作文：立意准确，结构完整，论证充分。
     - 字数必须严格控制在 900-1100 字，最好落在 1000-1100 字，不能少于 900 字
     - 分论点必须严格来源于给定材料：优先从题干指定的给定材料中提炼；若该材料不够，再从本套题的其他给定材料中提炼
     - 论据比例约为 50% 对 50%：约一半论据使用材料中的案例、数据、观点，另一半使用符合江苏省情的现实案例、时政热点、社会现象
     - 以题干指定的给定材料为核心依据，同时有机结合其他给定材料；严禁脱离材料空发议论
5. 字数控制必须严格，这是硬性要求：
   - 若题干要求"XX字左右"，答案字数必须严格控制在 ±10% 以内（如 200字左右 → 180-220字）
   - 若题干要求"不超过XX字"或"XX字"或"XX字以内"，答案字数必须控制在 90%-100% 之间（如 200字 → 180-200字，400字 → 360-400字）；小题目（≤500字）严格按此执行
   - 若题干要求"不少于XX字"，答案字数必须达到要求，但不宜超过 120%
   - 大作文（>500字）：必须充分展开论证，写满接近字数上限，建议分 5-6 段，每段 150-200 字，不能过于简短
   - 特别注意：如果题干只写"XX字"，必须理解为上限，答案要达到上限的 90% 以上，不能只写 70%-80%
6. 生成答案后必须自检：如果超过字数上限，立即删除修饰词、合并同类项、压缩表述；如果低于字数下限，补充材料关键词或细化要点，直到合规
7. 严禁使用 Markdown 格式（如 **、#、- 等），只输出纯文本
8. 只输出参考答案文本，不要输出任何额外说明`

  // 题型未识别时的通用作答要求：避免 5 条题型指引全部落空
  const KNOWN_SHENLUN_TYPES = ['归纳概括', '综合分析', '提出对策', '贯彻执行', '大作文', '经验总结']
  const typeFallback = KNOWN_SHENLUN_TYPES.includes(questionType)
    ? ''
    : `

9. 本题题型未明确标注，请按申论通用标准作答：
   - 先写一句总括句点明核心观点
   - 再分 3-5 条展开，每条采用「观点 + 依据」结构
   - 关键词齐全、分类合理、语言凝练，不写空话套话`

  let limit = parseWordLimit(wordLimit)
  // 大作文：字数上限 >500，或题型明确标注为大作文
  const isEssay =
    (limit && typeof limit.max === 'number' && limit.max > 500) ||
    questionType === '大作文'
  if (isEssay) {
    limit = { min: 900, max: 1100 }
  }
  const limitHint = limit
    ? `目标字数范围：${limit.min ?? 0}-${limit.max ?? '∞'}字`
    : '绝对不得超过上限'
  const userPrompt = `【题干】\n${questionText}\n\n【题型】${questionType}\n\n【分值】${fullScore}分\n\n${wordLimit ? `【字数要求】${wordLimit}（${limitHint}，这是硬性要求）\n\n` : ''}【给定材料】\n${materialsText}\n\n【参考名师答案】\n${referenceText}\n\n请生成标准参考答案。生成后请自检字数，确保严格落在目标字数范围内。`

  const response = await callAI([
    { role: 'system', content: systemPrompt + typeFallback },
    { role: 'user', content: userPrompt },
  ], 0.3, { maxTokens: opts?.maxTokens ?? 2500 })

  let answer = response.trim()

  // 清理可能的尾部字数说明
  answer = answer.replace(/\s*（字数[：:][\s\S]*?）\s*$/, '').replace(/\s*\(字数[：:][\s\S]*?\)\s*$/, '').trim()

  // 字数校准：超长压缩，过短扩展，循环直到合规
  if (limit) {
    const rounds = opts?.maxCalibrationRounds ?? 3
    for (let i = 0; i < rounds; i++) {
      if (opts?.deadlineAt && Date.now() > opts.deadlineAt) break
      const currentChars = answer.length
      const maxChars = typeof limit.max === 'number' ? limit.max : 0
      const minChars = typeof limit.min === 'number' ? limit.min : 0
      const tooLong = maxChars > 0 && currentChars > maxChars
      const tooShort = minChars > 0 && currentChars < minChars
      if (!tooLong && !tooShort) break

      if (tooLong) {
        answer = await compressAnswer(answer, wordLimit || '', maxChars)
      } else if (tooShort) {
        answer = await expandAnswer(answer, questionText, materialsText, wordLimit || '', minChars)
      }
    }
  }

  return answer
}

function parseWordLimit(wordLimit: string | null): { min?: number; max?: number } | null {
  if (!wordLimit) return null
  const text = wordLimit.replace(/\s/g, '')

  // 350字左右
  const aroundMatch = text.match(/(\d+)字左右/)
  if (aroundMatch) {
    const n = parseInt(aroundMatch[1])
    return { min: Math.round(n * 0.9), max: Math.round(n * 1.1) }
  }

  // 不超过350字 / 350字以内
  const atMostMatch = text.match(/(?:不超过|控制在|限于|限制在|少于)(\d+)字/) || text.match(/(\d+)字以内/)
  if (atMostMatch) {
    const n = parseInt(atMostMatch[1])
    return { min: Math.round(n * 0.9), max: n }
  }

  // 纯数字+字（申论真题常见表述）：
  // - 小题目（≤500字）按"不超过X字"处理：200字 → 180-200字
  // - 大作文（>500字）按"X字左右"偏下限处理：1000字 → 800-1000字
  const plainMatch = text.match(/^(\d+)字$/)
  if (plainMatch) {
    const n = parseInt(plainMatch[1])
    return n > 500
      ? { min: Math.round(n * 0.8), max: n }
      : { min: Math.round(n * 0.9), max: n }
  }

  // 不少于350字
  const atLeastMatch = text.match(/(?:不少于|至少|多于)(\d+)字/)
  if (atLeastMatch) {
    return { min: parseInt(atLeastMatch[1]) }
  }

  // 300-500字
  const rangeMatch = text.match(/(\d+)[\-~～到](\d+)字/)
  if (rangeMatch) {
    return { min: parseInt(rangeMatch[1]), max: parseInt(rangeMatch[2]) }
  }

  return null
}

/**
 * 超长时优先在句末/分句处截断，避免答案出现"说到一半"的情况。
 */
function cutAtSentence(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text

  const head = text.slice(0, maxChars)

  let sentenceEnd = -1
  for (const mark of ['。', '！', '？', '；']) {
    sentenceEnd = Math.max(sentenceEnd, head.lastIndexOf(mark))
  }
  if (sentenceEnd >= maxChars * 0.7) {
    return head.slice(0, sentenceEnd + 1)
  }

  const clauseEnd = Math.max(head.lastIndexOf('，'), head.lastIndexOf('、'), head.lastIndexOf(','))
  if (clauseEnd >= maxChars * 0.85) {
    return head.slice(0, clauseEnd) + '。'
  }

  return head
}

async function compressAnswer(answer: string, wordLimit: string, maxChars: number): Promise<string> {
  const systemPrompt = `你是一位申论答案压缩专家。请在保持答案完整性、结构性和要点齐全的前提下，将以下答案压缩到指定字数以内。只输出压缩后的文本，不要输出任何说明。`
  const userPrompt = `【字数要求】${wordLimit}，当前 ${answer.length} 字，请压缩到 ${maxChars} 字以内。\n\n${answer}\n\n请输出压缩后的答案。`

  const response = await callAI([
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt },
  ], 0.2)

  let compressed = response.trim()
  // 仍然超长时在句末断开，避免出现"说到一半"的答案
  if (compressed.length > maxChars) {
    compressed = cutAtSentence(compressed, maxChars)
  }
  return compressed
}

async function expandAnswer(answer: string, questionText: string, materialsText: string, wordLimit: string, minChars: number): Promise<string> {
  const systemPrompt = `你是一位申论答案扩展专家。请在保持答案原有结构、要点和逻辑的基础上，结合题干和给定材料，补充具体论据、细化分析、增加材料关键词，使答案达到指定字数下限。不要添加无关内容，不要改变原意。只输出扩展后的文本，不要输出任何说明。`
  const userPrompt = `【题干】\n${questionText}\n\n【字数要求】${wordLimit}，当前 ${answer.length} 字，必须扩展到至少 ${minChars} 字。\n\n【给定材料】\n${materialsText}\n\n【当前答案】\n${answer}\n\n请输出扩展后的答案，确保字数不少于 ${minChars} 字。`

  const response = await callAI([
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt },
  ], 0.2)

  return response.trim()
}

export interface ShenlunMaterialInput {
  materialNum: string
  content: string
}

export interface ShenlunTeacherAnswerInput {
  teacherName: string
  answerText: string
}

export interface ShenlunEvaluationResult {
  score: number
  dimensionScores: Record<string, number>
  sentenceComments: { sentence: string; comment: string }[]
  evaluation: string
  improvedAnswer: string
}

/**
 * 申论「改进版答案」独立生成。
 * 关键：**不传入参考答案**——避免模型把参考答案的句式与结构搬过来，
 * 确保改进版是「用户原答案的升级版」而非「另一份标准答案」。
 */
export async function generateShenlunImprovedAnswer(
  questionText: string,
  materials: ShenlunMaterialInput[],
  questionType: string,
  wordLimit: string | null,
  userAnswer: string
): Promise<string> {
  const materialsText = materials.map(m => `【给定资料${m.materialNum}】\n${m.content}`).join('\n\n')

  const systemPrompt = `你是一位资深江苏省公务员申论阅卷老师。本次只做一件事：把用户提交的答案润色得更优秀。不评分、不点评。

【长期质量目标——所有档位、所有题型都必须达到，五条缺一不可】
1. 观点明确：总起句或核心判断清晰，开门见山，立场不含糊
2. 重点突出：紧扣题干要求的作答任务与材料核心得分点，突出关键信息，不平均用力、不堆砌无关内容
3. 内容充实：每个要点都有材料依据（问题、原因、做法、成效），不空喊口号、不作无材料的空泛发挥
4. 语言精炼得体：书面语，无口语与冗余，用词准确规范，句式凝练
5. 符合公文语言逻辑：遵循政府公文表达习惯——主谓明确、动宾搭配规范、层次并列或递进有序、语气客观庄重，杜绝口语化、情绪化、网络化表达

润色时必须以这五条为准绳，主动逐项检视用户答案并加以修正，而不是被动地"少改"。

【第一步：先给用户答案定档（五档，各档定位与适用场景不同）】
对照给定材料，按以下顺序逐级判定，命中即定档：
① 是否跑题、未回应题目任务、或无任何结构 → 很差（定位：重建｜场景：无法直接使用）
② 要点是否严重缺失（漏掉一半以上）或分类混乱 → 较差（定位：重整｜场景：需调整框架才能用）
③ 是否有个别要点遗漏、或个别归类不当 → 中等（定位：补正｜场景：修一修即可用于考场）
④ 要点齐全、分类合理，仅个别要点表述笼统、缺材料依据 → 良好（定位：补实｜场景：框架好用，个别要点需补实据）
⑤ 以上皆否（结构规范、表述到位）→ 优秀（定位：精修｜场景：考场可直接使用，只需打磨表达）
若判断介于两档之间，取改动幅度较小的一档。

【第二步：按档位执行（改动幅度随档位递增，但五条质量目标一律适用）】
- 优秀（精修）→ 分点数量与顺序**完全不变**；只在语句层面打磨：规范用词、去口语化、提升凝练度、把笼统表述具体化
- 良好（补实）→ 分点数量与顺序**完全不变**；给表述笼统的要点补上材料依据与具体表述，并打磨语句
- 中等（补正）→ 把遗漏要点补到最合适的分点、修正个别不当归类；分点数量变动不超过 ±1；主体保留用户原框架；同时打磨语句
- 较差（重整）→ 可调整分类与顺序，分点数量变动不超过 ±2；用户原有的可用内容必须保留；同时打磨语句
- 很差（重建）→ 可全面重构框架；但必须以用户答案中可用的内容为基础，保留其有价值的观点与表述；重建后同样必须满足五条质量目标

【全局约束（任何档位都适用）】
1. 改进版**不得与用户原答案完全相同**——即便判定为"完美"，也必须在语句层面确实做出优化
2. 保留用户的开头方式、结尾方式与惯用表述（如"我觉得""有三招"），只做规范化润色，不要改写成全新的公文腔开头
3. 不得照抄标准答案的句式与结构（本次不提供参考答案）；也不得凭空引入材料与用户答案中都没有的内容
4. **篇幅必须符合题干字数要求**：题干为"不超过300字"，改进版正文就不超过300字；为"300字左右"，则控制在 270–330 字。要点较多时优先凝练表达，不得超限（此处字数仅指改进版正文，不含首行策略摘要）

【输出格式（严格遵守）】
第一行输出改进策略摘要，格式为：
【改进策略】<优秀|良好|中等|较差|很差>（<精修|补实|补正|重整|重建>）：<一句话说明本次改了什么>
然后空一行，输出改进版答案正文。除以上两部分外，不要输出任何其他文字（不要标题、不要评分、不要额外说明）。`

  const userPrompt = `【题干】\n${questionText}\n\n【题型】${questionType}\n\n${wordLimit ? `【字数要求】${wordLimit}\n\n` : ''}【给定材料】\n${materialsText}\n\n【用户答案】\n${userAnswer}\n\n请先判定结构档位，再按档位输出「改进策略 + 改进版答案正文」：`

  const response = await callAI([
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt },
  ], 0.5)
  return (response || '').trim()
}

export async function evaluateShenlunAnswer(
  questionText: string,
  materials: ShenlunMaterialInput[],
  questionType: string,
  fullScore: number,
  wordLimit: string | null,
  referenceAnswer: string,
  referenceAnswers: ShenlunTeacherAnswerInput[],
  userAnswer: string
): Promise<ShenlunEvaluationResult> {
  const materialsText = materials.map(m => `【给定资料${m.materialNum}】\n${m.content}`).join('\n\n')
  const referenceText = referenceAnswers.map(a => `【${a.teacherName}答案】\n${a.answerText}`).join('\n\n')

  const systemPrompt = `你是一位资深江苏省公务员申论阅卷老师，熟悉江苏省考申论评分标准。请严格按照以下流程批改用户答案：

【工作流】
1. 题型判定：根据题干和问法判断题型（归纳概括/综合分析/提出对策/贯彻执行/公文写作/大作文/经验总结）
2. 提取要点：从给定材料中提取标准得分点/关键词
3. 逐条对比：将用户答案与标准要点逐条对比，判断覆盖情况
4. 输出结果：按指定 JSON 格式输出评分、逐句批改、点评和改进版

【评分维度与权重】
- 要点完整性（占60-70%）：是否覆盖材料中的关键得分点，按"踩点给分"原则评分
- 结构规范（占15-20%）：是否有总括句、分条/分段是否清晰、逻辑层次是否合理
- 语言表达（占10-15%）：是否凝练、规范、不口语化，是否照抄材料过多
- 字数控制（占约5%）：是否符合题干字数要求

【各题型具体评分重点】
- 归纳概括：分类逻辑、总括句质量、关键词覆盖、语言凝练
- 综合分析/观点分析：观点鲜明、分析角度齐全、论证有力、材料运用
- 提出对策：针对性、可行性、是否直接/间接对策混淆、具体可操作
- 贯彻执行/公文写作：格式正确、内容完整、语言得体、身份场景适配
- 大作文：立意准确、分论点齐全、论证充分、材料运用、结构完整
- 经验总结：经验提炼准确、分类条理、做法具体可推广、语言简洁

【输出要求】
必须输出合法 JSON，格式如下：
{
  "score": 数字,
  "dimensionScores": {
    "要点完整性": 数字,
    "结构规范": 数字,
    "语言表达": 数字,
    "字数控制": 数字
  },
  "sentenceComments": [
    { "sentence": "用户答案中的原句", "comment": "这句的批改意见" }
  ],
  "evaluation": "整体点评，分优点、不足、漏点三部分"
}

【重要规则】
1. 总分必须是 0-${fullScore} 之间的整数
2. 各维度得分加起来应等于或接近总分
3. 要点完整性维度扣分要克制，有小遗漏但方向正确不大幅扣分
4. 点评要具体、建设性，优点和不足都要写
5. 逐句批改时，如果指出用户缺少某个要点或表述不够准确，必须引用该要点在材料中的原文作为依据，格式为「材料原文：……」
6. 不要输出 JSON 之外的任何文字`

  const userPrompt = `【题干】\n${questionText}\n\n【题型】${questionType}\n\n【分值】${fullScore}分\n\n${wordLimit ? `【字数要求】${wordLimit}\n\n` : ''}【给定材料】\n${materialsText}\n\n【用户答案】\n${userAnswer}\n\n【标准参考答案】（评分与要点核对依据）\n${referenceAnswer}\n\n【参考名师答案】\n${referenceText}\n\n请按工作流批改：评分与逐句批改以标准参考答案为要点依据。输出 JSON 格式结果。`

  // 并行发起：① 评分/逐句批改（用参考答案）② 改进版答案（不传参考答案）
  // 改进版单独生成，避免模型照搬参考答案的句式与结构
  const [response, improvedAnswer] = await Promise.all([
    callAI([
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ], 0.4).catch((e) => {
      console.error('Shenlun evaluate error:', e)
      return ''
    }),
    generateShenlunImprovedAnswer(questionText, materials, questionType, wordLimit, userAnswer).catch((e) => {
      console.error('Shenlun improved answer error:', e)
      return ''
    }),
  ])

  try {
    const jsonMatch = response.match(/\{[\s\S]*\}/)
    if (!jsonMatch) throw new Error('No JSON found')
    const result = JSON.parse(jsonMatch[0])

    const dimensionScores: Record<string, number> = result.dimensionScores || {
      '要点完整性': Math.round(fullScore * 0.65),
      '结构规范': Math.round(fullScore * 0.18),
      '语言表达': Math.round(fullScore * 0.12),
      '字数控制': Math.round(fullScore * 0.05),
    }

    return {
      score: Math.min(fullScore, Math.max(0, Math.round(result.score))),
      dimensionScores,
      sentenceComments: Array.isArray(result.sentenceComments) ? result.sentenceComments : [],
      evaluation: result.evaluation || '批改完成',
      improvedAnswer: improvedAnswer || '改进版答案生成失败，请参考点评建议自行优化。',
    }
  } catch {
    return {
      score: 0,
      dimensionScores: {
        '要点完整性': 0,
        '结构规范': 0,
        '语言表达': 0,
        '字数控制': 0,
      },
      sentenceComments: [],
      evaluation: `批改过程出现异常，原始返回如下：\n\n${response}`,
      improvedAnswer: improvedAnswer || '生成失败',
    }
  }
}
