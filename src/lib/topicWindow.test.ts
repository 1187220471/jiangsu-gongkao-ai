import test from 'node:test'
import assert from 'node:assert/strict'
import { buildAngleBlock, buildStanceBlock, getRecentTopicsForType, getTopicPoolSize, getTopicWindow, needsLengthRetry, normalizeRelationshipQuestion, pickAskSelection, pickStance } from './ai'
import { pickFactsForQuestion, selectPolicyFacts } from './policyFacts'

const SOCIAL_TOPIC = '房地产高质量发展（如房票安置、收购存量商品房作保障房、好房子建设）'
const EMERGENCY_TOPIC = '安全生产事故（如高层建筑消防、燃气泄漏、厂中厂事故、危化品泄漏）'

test('题型池大小与别名归一', () => {
  assert.equal(getTopicPoolSize('social'), 62)
  assert.equal(getTopicPoolSize('emergency'), 43)
  assert.equal(getTopicPoolSize('comprehensive'), 62)
})

test('去重窗口按池子 40% 自适应，最少 5、最多 25', () => {
  assert.equal(getTopicWindow('social'), 25)
  assert.equal(getTopicWindow('emergency'), 17)
  assert.equal(getTopicWindow('relationship'), 5)
  assert.equal(getTopicWindow('self'), 5)
})

test('按题型筛选历史主题，不跨题型污染', () => {
  const recent = [SOCIAL_TOPIC, EMERGENCY_TOPIC, '火星移民与星际航行']
  assert.deepEqual(getRecentTopicsForType(recent, 'social'), [SOCIAL_TOPIC])
  assert.deepEqual(getRecentTopicsForType(recent, 'emergency'), [EMERGENCY_TOPIC])
})

test('检索支持限制候选数量（供随机抽取用）', () => {
  const all = selectPolicyFacts('碳达峰碳中和（如碳预算管理、零碳园区、绿电接入）')
  const one = selectPolicyFacts('碳达峰碳中和（如碳预算管理、零碳园区、绿电接入）', { maxCandidates: 1 })
  assert.ok(all.facts.length >= 2)
  assert.equal(one.facts.length, 1)
  assert.equal(one.facts[0].id, all.facts[0].id)
})

test('近期事实排除后，不再返回同一条事实', () => {
  const topic = '碳达峰碳中和（如碳排放双控、零碳园区工厂、可再生能源超煤电）'
  const first = selectPolicyFacts(topic)
  const firstIds = first.facts.map(fact => fact.id)
  const next = selectPolicyFacts(topic, { excludeFacts: firstIds })
  assert.ok(first.facts.length > 0)
  assert.ok(next.facts.length > 0)
  assert.ok(next.facts.every(fact => !firstIds.includes(fact.id)))
})

test('出题取事实时只锁定一座城市', () => {
  const candidates = selectPolicyFacts('安全生产事故（如高层建筑消防、燃气泄漏、厂中厂事故、危化品泄漏）', { maxCandidates: 8 })
  assert.ok(candidates.facts.length >= 2)
  for (let i = 0; i < 20; i++) {
    const picked = pickFactsForQuestion(candidates.facts, 'random')
    assert.ok(picked.length >= 1 && picked.length <= 2)
    assert.ok(picked.every(fact => fact.city === picked[0].city))
  }
})

test('主题库外置：数量、去重、领域与 factQuery 完整', async () => {
  const data = await import('../data/questionTopics.json')
  const topics = (data.default as { topics: Array<{ type: string; topic: string; domain: string; factQuery: string; status: string }> }).topics
  assert.ok(topics.length >= 250)
  const names = topics.map(item => item.topic)
  assert.equal(new Set(names).size, names.length)
  const domains = new Set(['经济产业','科技创新','数字经济','改革开放','区域协调','民生保障','教育人才','就业创业','生态文明','文化发展','社会治理','安全生产','法治建设','乡村振兴','干部队伍'])
  assert.ok(topics.every(item => domains.has(item.domain)))
  assert.ok(topics.filter(item => item.status === 'active').every(item => item.factQuery.length > 0))
})

test('基础问法锁定综合，进阶问法必须带角度', () => {
  const basic = pickAskSelection('social', 'basic')
  assert.equal(basic.mode, 'basic')
  assert.equal(basic.angle.label, '综合')

  const advanced = pickAskSelection('social', 'advanced', 'social_governance')
  assert.equal(advanced.mode, 'advanced')
  assert.equal(advanced.angle.label, '社会治理')
})

test('进阶问法配比：社会/态度/组织 30%，其他 10%', () => {
  const rate = (type: string) => {
    let advanced = 0
    for (let i = 0; i < 5000; i++) {
      if (pickAskSelection(type, 'random').mode === 'advanced') advanced++
    }
    return advanced / 5000
  }
  for (const type of ['social', 'attitude', 'organize']) {
    const value = rate(type)
    assert.ok(value > 0.26 && value < 0.34, `${type} 进阶比例异常: ${value}`)
  }
  for (const type of ['emergency', 'situational']) {
    const value = rate(type)
    assert.ok(value > 0.07 && value < 0.13, `${type} 进阶比例异常: ${value}`)
  }
})

test('角度提示词：基础不加视角，进阶要求改变信息重心', () => {
  const basic = buildAngleBlock(pickAskSelection('social', 'basic'))
  assert.ok(basic.includes('综合'))
  assert.ok(!basic.includes('从社会治理的角度'))

  const advanced = buildAngleBlock(pickAskSelection('social', 'advanced', 'policy_making'))
  assert.ok(advanced.includes('政策制定'))
  assert.ok(advanced.includes('信息重心'))
  assert.ok(advanced.includes('从政策制定'))
})

test('题目取向配比：社会/态度/组织正向 65%，应急全问题', () => {
  const rate = (type: string) => {
    let positive = 0
    for (let i = 0; i < 4000; i++) {
      if (pickStance(type, 'random').key === 'positive') positive++
    }
    return positive / 4000
  }
  for (const type of ['social', 'attitude', 'organize']) {
    const value = rate(type)
    assert.ok(value > 0.61 && value < 0.69, `${type} 正向比例异常: ${value}`)
  }
  assert.equal(rate('emergency'), 0)
})

test('正向题提示词：不设负面情节，要求认同与提炼经验', () => {
  const block = buildStanceBlock(pickStance('social', 'positive'))
  assert.ok(block.includes('正向肯定'))
  assert.ok(block.includes('不设置问题'))
  assert.ok(block.includes('认同肯定'))
  assert.ok(block.includes('不要为了制造难度编造问题'))

  const problem = buildStanceBlock(pickStance('social', 'problem'))
  assert.ok(problem.includes('问题导向'))
  assert.ok(problem.includes('具体矛盾'))
})

test('正向题不配现场执法/舆论引导角度', () => {
  for (let i = 0; i < 50; i++) {
    const picked = pickAskSelection('social', 'advanced', 'law_enforcement', 'positive')
    assert.notEqual(picked.angle.key, 'law_enforcement')
    assert.notEqual(picked.angle.key, 'public_opinion')
  }
})

test('人际关系问法归一：只留“你怎么办”', () => {
  assert.equal(normalizeRelationshipQuestion('对此，你怎么看、怎么办？'), '对此，你怎么办？')
  assert.equal(normalizeRelationshipQuestion('面对这种情况，你怎么看？'), '面对这种情况，你怎么办？')
  assert.equal(normalizeRelationshipQuestion('你会怎么办？'), '你会怎么办？')
  assert.equal(normalizeRelationshipQuestion('你怎么看？你会怎么办？'), '你怎么办？')
  assert.equal(normalizeRelationshipQuestion('你会怎么做？'), '你怎么办？')
  const appended = normalizeRelationshipQuestion('同事把任务推给你，你感到很委屈。')
  assert.ok(appended.endsWith('你怎么办？'))
})

test('字数重试阈值：明显偏短/偏长才触发', () => {
  assert.equal(needsLengthRetry('短'.repeat(149), 'basic'), true)
  assert.equal(needsLengthRetry('字'.repeat(190), 'basic'), false)
  assert.equal(needsLengthRetry('字'.repeat(189), 'advanced'), true)
  assert.equal(needsLengthRetry('字'.repeat(174), 'basic'), true)
  assert.equal(needsLengthRetry('字'.repeat(221), 'advanced'), false)
})
