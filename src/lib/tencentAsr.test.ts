import test from 'node:test'
import assert from 'node:assert/strict'
import { buildTencentAsrUrl } from './tencentAsr'
import { FREE_TIER_ENGINES, emptyTencentAsrSliceState, isPaidEngine, mergeTencentAsrSlice, mergeTencentAsrText, parseTencentAsrMessage } from './tencentAsrShared'

test('腾讯云 ASR 2.0 签名 URL 包含必需参数且 SecretKey 不泄漏', () => {
  const result = buildTencentAsrUrl({
    secretId: 'sid',
    secretKey: 'skey',
    appId: '123',
    timestamp: 1700000000,
    nonceValue: 12345,
    expiredInSeconds: 600,
    voiceId: 'v-1',
  })

  assert.ok(result.url.startsWith('wss://asr.cloud.tencent.com/asr/v2/123?'))
  assert.ok(result.url.includes('engine_model_type=16k_zh_en_2.0'))
  assert.ok(result.url.includes('voice_format=1'))
  assert.ok(result.url.includes('needvad=1'))
  assert.ok(result.url.includes('signature=T1Z432rHIlE9r65ouG7WyZX0Rus%3D'))
  assert.ok(!result.url.includes('skey'))
})

test('签名随 SecretKey 与参数变化', () => {
  const base = {
    secretId: 'sid',
    appId: '123',
    timestamp: 1700000000,
    nonceValue: 12345,
    expiredInSeconds: 600,
    voiceId: 'v-1',
  }
  const a = buildTencentAsrUrl({ ...base, secretKey: 'a' })
  const b = buildTencentAsrUrl({ ...base, secretKey: 'b' })
  const c = buildTencentAsrUrl({ ...base, secretKey: 'a', voiceId: 'v-2' })
  assert.notEqual(a.url, b.url)
  assert.notEqual(a.url, c.url)
})

test('基础版引擎（免费额度）也能用同一套 PCM 签名', () => {
  const free = buildTencentAsrUrl({
    secretId: 'sid',
    secretKey: 'skey',
    appId: '123',
    engineModelType: '16k_zh',
    timestamp: 1700000000,
    nonceValue: 12345,
    voiceId: 'v-1',
  })
  assert.ok(free.url.includes('engine_model_type=16k_zh&'))
  assert.ok(free.url.includes('voice_format=1'))
  assert.ok(free.url.includes('signature='))
})

test('引擎计费属性：2.0 为付费，16k_zh 为免费额度', () => {
  assert.equal(isPaidEngine('16k_zh_en_2.0'), true)
  assert.equal(isPaidEngine('16k_zh_en_speaker_2.0'), true)
  assert.equal(isPaidEngine('bigmodel'), true)
  assert.equal(isPaidEngine('16k_zh'), false)
  assert.ok(FREE_TIER_ENGINES.includes('16k_zh'))
})

test('解析 V2 普通模式：result.voice_text_str', () => {
  const parsed = parseTencentAsrMessage({
    code: 0,
    result: { slice_type: 2, index: 0, voice_text_str: '各位考官好，我今天回答的题目是。' },
  })
  assert.equal(parsed.text, '各位考官好，我今天回答的题目是。')
  assert.equal(parsed.sliceType, 2)
  assert.equal(parsed.final, false)
})

test('解析 final 帧与 sentences 兜底', () => {
  assert.equal(parseTencentAsrMessage({ code: 0, final: 1 }).final, true)
  assert.equal(parseTencentAsrMessage({ code: 0, sentences: { sentence: '你好' } }).text, '你好')
})

test('分片合并：只有 slice_type=2 固化，避免覆盖', () => {
  let state = { completed: '', full: '' }
  state = mergeTencentAsrText(state.completed, '各位', 1)
  state = mergeTencentAsrText(state.completed, '各位考官', 1)
  assert.equal(state.full, '各位考官')
  state = mergeTencentAsrText(state.completed, '各位考官好。', 2)
  assert.equal(state.completed, '各位考官好。')
  state = mergeTencentAsrText(state.completed, '第二段', 0)
  assert.equal(state.full, '各位考官好。第二段')
})

test('分片合并：新分片不重复上一片，片内只取增量', () => {
  let state = emptyTencentAsrSliceState()
  const step = (text: string, sliceType: number, index = 0) =>
    mergeTencentAsrSlice(state, {
      code: 0, message: '', text, final: false, sliceType, index,
    })

  let r = step('近年来，江苏省推进美丽江苏建设', 1)
  state = r.state
  assert.equal(r.newPart, '近年来，江苏省推进美丽江苏建设')

  r = step('近年来，江苏省推进美丽江苏建设助力打造先行区。', 2)
  state = r.state
  assert.equal(r.newPart, '助力打造先行区。')
  assert.equal(r.fullText, '近年来，江苏省推进美丽江苏建设助力打造先行区。')

  // 新分片开头与上一片相似，也不能重复上一片
  r = step('近年来，江苏省推进美丽江苏建设', 0, 1)
  state = r.state
  assert.equal(r.newPart, '近年来，江苏省推进美丽江苏建设')
  assert.equal(r.fullText, '近年来，江苏省推进美丽江苏建设助力打造先行区。近年来，江苏省推进美丽江苏建设')
})
