import test from 'node:test'
import assert from 'node:assert/strict'
import { audioDecodeErrorMessage, tencentAsrErrorMessage } from './audioErrors'

test('m4a 解码失败提示区分编码问题', () => {
  assert.ok(audioDecodeErrorMessage({ name: 'a.m4a' }).includes('ALAC/AMR'))
  assert.ok(audioDecodeErrorMessage({ name: 'a.mp3', type: 'audio/mpeg' }).includes('mp3/wav'))
})

test('腾讯云 ASR 错误码有可执行提示', () => {
  assert.ok(tencentAsrErrorMessage(4002, 'auth failed').includes('SecretKey'))
  assert.ok(tencentAsrErrorMessage(4003, 'service not activated').includes('未开通'))
  assert.ok(tencentAsrErrorMessage(4004, 'quota exhausted').includes('资源包'))
  assert.ok(tencentAsrErrorMessage(4006).includes('并发'))
  assert.ok(tencentAsrErrorMessage(6001).includes('境外'))
  assert.ok(tencentAsrErrorMessage(9999, 'boom').includes('[9999]'))
})
