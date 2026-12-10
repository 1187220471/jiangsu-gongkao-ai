import nationalFacts from '../data/nationalFacts.json'
import rawFacts from '../data/policyFacts.json'

export type PolicyFactLevel = 'province' | 'city' | 'national'

export interface PolicyFact {
  id: string
  level: PolicyFactLevel
  city: string
  topic: string
  fact: string
  quote: string
  section: string
  propositionability: string
  types: string[]
  hook: string
  tags: string[]
  domain?: string
  date?: string
  doc?: string
  source?: string
}

export interface FactSelection {
  level: PolicyFactLevel
  facts: PolicyFact[]
}

const FACTS = [...(rawFacts as unknown as PolicyFact[]), ...(nationalFacts as unknown as PolicyFact[])]

// 相似度阈值：实测相关事实 0.20+，不相关 0.00–0.06
const MATCH_THRESHOLD = 0.15
const DEFAULT_MAX_CANDIDATES = 5

const CITY_ALIASES: Record<string, string> = {
  连云港市: '连云港',
}

// 过于泛化的标签不参与命中，避免“企业偷排”命中“企业”这种误配
const STOP_TAGS = new Set([
  '企业', '数据', '开放', '园区', '平台', '中心', '基地',
  '工程', '行动', '服务', '建设', '管理', '项目', '城市',
])

function stripPunctuation(text: string): string {
  return text.replace(/[、，,。；;：:·\-—""''《》【】\[\]\s]/g, '')
}

function stripExamples(text: string): string {
  return stripPunctuation(text.replace(/（[^）]*）/g, '').replace(/\([^)]*\)/g, ''))
}

function bigrams(text: string): Set<string> {
  const normalized = stripPunctuation(text)
  const result = new Set<string>()
  for (let i = 0; i < normalized.length - 1; i++) {
    result.add(normalized.slice(i, i + 2))
  }
  return result
}

function overlap(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0
  let hit = 0
  for (const gram of Array.from(a)) {
    if (b.has(gram)) hit++
  }
  return hit / Math.sqrt(a.size * b.size)
}

/**
 * 标签命中分：主题里出现事实标签时给固定加分，弥补“自然灾害应对”对不上“防汛”这类措辞差异。
 * 命中 1 个 0.22，之后每个 +0.12，上限 0.6。
 */
function tagMatchCount(topic: string, tags: string[]): number {
  if (!tags || tags.length === 0) return 0
  let matched = 0
  for (const tag of tags) {
    if (STOP_TAGS.has(tag)) continue
    if (topic.includes(tag)) matched++
  }
  return matched
}

function tagScoreFromCount(matched: number): number {
  if (matched === 0) return 0
  return Math.min(0.6, 0.22 + 0.12 * (matched - 1))
}

/** 字面相似度：整句与“去掉括号举例”两版取较大值 */
function lexicalSimilarity(topic: string, fact: PolicyFact): number {
  const target = bigrams(`${fact.topic}${fact.fact}${fact.quote}`)
  return Math.max(
    overlap(bigrams(topic), target),
    overlap(bigrams(stripExamples(topic)), target),
  )
}

/**
 * 按主题选事实。
 * 1. 以「城市」为单位打分，取匹配度最高的城市，只返回该城市的事实——脱敏后都叫“某市”，跨城混用等于伪造归属。
 * 2. 同分时用字面相似度决胜，避免按文件顺序随机。
 * 3. 没有城市匹配时，回落到省级事实，题干改用“我省/江苏”。
 * 4. 不足阈值就返回空或更少条目，不为凑数补位。
 */
export function selectPolicyFacts(
  topic: string,
  options: { maxCandidates?: number; excludeFacts?: string[]; preferNational?: boolean } = {},
): FactSelection {
  const maxCandidates = options.maxCandidates ?? DEFAULT_MAX_CANDIDATES
  const excluded = new Set(options.excludeFacts ?? [])
  if (options.preferNational) {
    const national = selectNational(topic, maxCandidates, excluded)
    if (national.facts.length > 0) return national
  }
  const primary = selectWithExclusion(topic, maxCandidates, excluded)
  if (primary.facts.length > 0) return primary
  if (excluded.size > 0) {
    const retry = selectWithExclusion(topic, maxCandidates, new Set())
    if (retry.facts.length > 0) return retry
  }
  return selectNational(topic, maxCandidates, excluded)
}

/** 国家级时政：不参与城市/省级分组，单独打分；同一题只取一条 */
function selectNational(
  topic: string,
  maxCandidates: number,
  excluded: Set<string>,
): FactSelection {
  const scored = FACTS
    .filter(fact => fact.level === 'national' && !excluded.has(fact.id))
    .map(fact => {
      const lexical = lexicalSimilarity(topic, fact)
      const matched = tagMatchCount(topic, fact.tags)
      const usable = lexical >= 0.05 || matched >= 2
      return { fact, score: usable ? Math.max(lexical, tagScoreFromCount(matched)) : 0, lexical }
    })
    .filter(item => item.score >= MATCH_THRESHOLD)
    .sort((x, y) => y.score - x.score || y.lexical - x.lexical)

  if (scored.length === 0) return { level: 'national', facts: [] }
  const cutoff = Math.max(MATCH_THRESHOLD, scored[0].score * 0.7)
  return {
    level: 'national',
    facts: scored.filter(item => item.score >= cutoff).slice(0, maxCandidates).map(item => item.fact),
  }
}

function selectWithExclusion(
  topic: string,
  maxCandidates: number,
  excluded: Set<string>,
): FactSelection {
  const scored = FACTS
    .filter(fact => fact.level === 'city' && !excluded.has(fact.id))
    .map(fact => {
      const lexical = lexicalSimilarity(topic, fact)
      const matched = tagMatchCount(topic, fact.tags)
      // 质量下限：既没有字面重合、也只命中一个泛标签的，视为不相关
      const usable = lexical >= 0.05 || matched >= 2
      return { fact, score: usable ? Math.max(lexical, tagScoreFromCount(matched)) : 0, lexical }
    })
    .filter(item => item.score >= MATCH_THRESHOLD)
    .sort((x, y) => y.score - x.score || y.lexical - x.lexical)

  if (scored.length > 0) {
    // 不再锁定单一城市：候选跨城返回，具体出题时由 pickFactsForQuestion 保证“一题只用一座城市”
    const cutoff = Math.max(MATCH_THRESHOLD, scored[0].score * 0.7)
    return {
      level: 'city',
      facts: scored.filter(item => item.score >= cutoff).slice(0, maxCandidates).map(item => item.fact),
    }
  }

  const province = FACTS
    .filter(fact => fact.level === 'province' && !excluded.has(fact.id))
    .map(fact => {
      const lexical = lexicalSimilarity(topic, fact)
      const matched = tagMatchCount(topic, fact.tags)
      const usable = lexical >= 0.05 || matched >= 2
      return { fact, score: usable ? Math.max(lexical, tagScoreFromCount(matched)) : 0, lexical }
    })
    .filter(item => item.score >= MATCH_THRESHOLD)
    .sort((x, y) => y.score - x.score || y.lexical - x.lexical)
    .slice(0, maxCandidates)

  if (province.length > 0) {
    const cutoff = Math.max(MATCH_THRESHOLD, province[0].score * 0.7)
    return { level: 'province', facts: province.filter(item => item.score >= cutoff).map(item => item.fact) }
  }

  return { level: 'city', facts: [] }
}

/**
 * 从候选里为一道题挑事实：只取一座城市，1–2 条。
 * 跨城候选只用于增加选择面，绝不把两座城市的数据拼进同一道题。
 */
export function pickFactsForQuestion(
  candidates: PolicyFact[],
  mode: 'random' | 'deterministic' = 'random',
): PolicyFact[] {
  if (candidates.length === 0) return []
  const primary = mode === 'random'
    ? candidates[Math.floor(Math.random() * candidates.length)]
    : candidates[0]
  if (primary.level === 'national') return [primary]
  const sameCity = candidates.filter(fact => fact.city === primary.city && fact.id !== primary.id)
  const wantSecond = mode === 'random' ? Math.random() < 0.5 : sameCity.length > 0
  if (wantSecond && sameCity.length > 0) {
    const second = mode === 'random'
      ? sameCity[Math.floor(Math.random() * sameCity.length)]
      : sameCity[0]
    return [primary, second]
  }
  return [primary]
}

/** 生成注入 prompt 的事实块；无命中时返回空串，走原有逻辑 */
export function buildFactBlock(selection: FactSelection): string {
  if (selection.facts.length === 0) return ''

  const items = selection.facts
    .map((fact, index) => {
      const source = selection.level === 'city'
        ? '市级政府工作报告'
        : selection.level === 'province'
          ? '省级规划与政府工作报告'
          : `国家级时政${fact.date ? `（${fact.date}）` : ''}`
      return `${index + 1}. ${fact.fact}（来源：${source}）`
    })
    .join('\n')

  const scopeRule = selection.level === 'city'
    ? '- 本组事实来自某市，题干可直接使用该市真实名称，也可写“某市”；不得把数据安到其他城市'
    : selection.level === 'province'
      ? '- 本组事实为省级层面，题干使用“我省”“江苏”，不得写成“某市”'
      : '- 本组事实为国家级，题干使用“我国”“某地”，不得写成“我省”“某市”'

  return `

【事实依据（命题须以此为准）】
${items}

【事实使用规则】
${scopeRule}
- 上述数据必须原样使用，不得改写、不得新增未提供的数字，也不得补充其他城市的数据
- 事实用于设计场景与矛盾，不要整段复述原文；一题最多使用两个数字`
}
