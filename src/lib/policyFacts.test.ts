import test from 'node:test'
import assert from 'node:assert/strict'
import nationalFacts from '../data/nationalFacts.json'
import rawFacts from '../data/policyFacts.json'
import { buildFactBlock, pickFactsForQuestion, selectPolicyFacts } from './policyFacts'

test('场景开放候选以南京为首，出题时只取一座城市', () => {
  const result = selectPolicyFacts('场景开放与场景招商（如应用场景清单、场景基金、小切口场景落地）')
  assert.equal(result.level, 'city')
  assert.equal(result.facts[0].id, 'nj-01')
  const picked = pickFactsForQuestion(result.facts, 'deterministic')
  assert.ok(picked.length >= 1)
  assert.ok(picked.every(fact => fact.city === picked[0].city))
})

test('碳达峰候选都与零碳相关', () => {
  const result = selectPolicyFacts('碳达峰碳中和（如碳预算管理、零碳园区、绿电接入）')
  assert.equal(result.level, 'city')
  assert.ok(result.facts.length >= 1)
  assert.ok(result.facts.every(fact =>
    fact.tags.some(tag => ['双碳', '碳预算', '零碳园区', '绿电', '碳足迹'].includes(tag)),
  ))
})

test('没有城市匹配时回落省级事实', () => {
  const result = selectPolicyFacts('未来产业布局（如具身智能、量子科技、脑机接口、氢能、生物制造）')
  assert.equal(result.level, 'province')
  assert.ok(result.facts.some(fact => fact.id === 'prov-04'))
})

test('市级事实块允许真实城市名，省级使用“我省”规则', () => {
  const cityBlock = buildFactBlock(selectPolicyFacts('场景开放与场景招商'))
  assert.ok(cityBlock.includes('【事实依据'))
  assert.ok(cityBlock.includes('真实名称'))
  assert.ok(cityBlock.includes('一题最多使用两个数字'))

  const provinceBlock = buildFactBlock(selectPolicyFacts('未来产业布局（如具身智能、量子科技）'))
  assert.ok(provinceBlock.includes('我省'))
  assert.ok(!provinceBlock.includes('题干一律使用“某市”'))
})

test('无命中时返回空事实，不阻塞出题', () => {
  const result = selectPolicyFacts('火星移民与星际航行')
  assert.equal(result.facts.length, 0)
  assert.equal(buildFactBlock(result), '')
})

test('每条事实至少 3 个标签', () => {
  const facts = rawFacts as Array<{ tags?: string[] }>
  assert.ok(facts.length >= 150)
  assert.ok(facts.every(fact => Array.isArray(fact.tags) && fact.tags.length >= 3))
})

test('标签命中弥补措辞差异：自然灾害应对能检索到内涝/防汛事实', () => {
  const result = selectPolicyFacts('自然灾害应对（如台风暴雨、极端高温、暴雪冰冻、淮河防汛）')
  assert.ok(result.facts.length > 0)
  assert.ok(result.facts.some(fact =>
    fact.tags.some(tag => ['自然灾害', '防汛', '暴雨'].includes(tag)),
  ))
})

test('标签命中：人才服务活动能检索到人才类事实', () => {
  const result = selectPolicyFacts('人才服务活动（如人才社区建设、苏畅人才服务、青年人才引进）')
  assert.ok(result.facts.length > 0)
  assert.ok(result.facts.some(fact => fact.tags.includes('人才')))
})

test('国家时政事实库完整：数量、层级、标签、日期', () => {
  const facts = nationalFacts as Array<{ level: string; tags: string[]; date?: string; quote: string }>
  assert.ok(facts.length >= 250)
  assert.ok(facts.every(fact => fact.level === 'national'))
  assert.ok(facts.every(fact => Array.isArray(fact.tags) && fact.tags.length >= 3))
  assert.ok(facts.filter(fact => Boolean(fact.date)).length / facts.length >= 0.8)
  assert.ok(facts.every(fact => fact.quote.length >= 20))
})

test('态度观点优先命中全国事实', () => {
  const result = selectPolicyFacts('人工智能伦理与就业替代 人工智能 就业 伦理', { preferNational: true })
  assert.equal(result.level, 'national')
  assert.ok(result.facts.length >= 1)
  assert.ok(result.facts.every(fact => fact.level === 'national'))
})

test('国家级事实块使用“我国/某地”规则', () => {
  const result = selectPolicyFacts('人工智能伦理与就业替代 人工智能 就业 伦理', { preferNational: true })
  const block = buildFactBlock(result)
  assert.ok(block.includes('国家级时政'))
  assert.ok(block.includes('我国'))
  assert.ok(!block.includes('题干一律使用“某市”'))
})
