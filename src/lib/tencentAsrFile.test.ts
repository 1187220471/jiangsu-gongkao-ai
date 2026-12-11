import test from 'node:test'
import assert from 'node:assert/strict'
import { buildTc3Headers, parseTencentFileResult } from './tencentAsrFile'

test('TC3 签名头：固定参数可复现', () => {
  const headers = buildTc3Headers({
    secretId: 'AKIDtest',
    secretKey: 'secret',
    action: 'CreateRecTask',
    payload: '{"TaskId":1}',
    timestamp: 1700000000,
  })
  assert.equal(headers['X-TC-Action'], 'CreateRecTask')
  assert.equal(headers['X-TC-Timestamp'], '1700000000')
  assert.equal(headers['X-TC-Region'], 'ap-shanghai')
  assert.equal(
    headers.Authorization,
    'TC3-HMAC-SHA256 Credential=AKIDtest/2023-11-14/asr/tc3_request, SignedHeaders=content-type;host, Signature=290b7fcfb617389a18fb8501e78d87fec32735156c951685b51a2dfe3b9499b0',
  )
})

test('录音文件结果去掉时间戳前缀并按行合并', () => {
  const raw = '[0:0.000,0:2.260,0] 各位考官好。\n[0:2.260,0:5.880,0] 我今天回答的题目是基层治理。\n'
  assert.equal(parseTencentFileResult(raw), '各位考官好。我今天回答的题目是基层治理。')
})

test('ResultDetail 兜底', () => {
  assert.equal(
    parseTencentFileResult('', [{ FinalSentence: '第一句。' }, { FinalSentence: '第二句。' }]),
    '第一句。第二句。',
  )
})
