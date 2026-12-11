import test from 'node:test'
import assert from 'node:assert/strict'
import { createCosUploadTarget, isCosConfigured, isOwnedCosKey } from './tencentCos'

test('COS 未配置时明确返回 false', () => {
  const old = {
    bucket: process.env.TENCENT_COS_BUCKET,
    region: process.env.TENCENT_COS_REGION,
    id: process.env.TENCENT_ASR_SECRET_ID,
    key: process.env.TENCENT_ASR_SECRET_KEY,
  }
  delete process.env.TENCENT_COS_BUCKET
  delete process.env.TENCENT_ASR_SECRET_ID
  delete process.env.TENCENT_ASR_SECRET_KEY
  assert.equal(isCosConfigured(), false)
  process.env.TENCENT_COS_BUCKET = old.bucket
  process.env.TENCENT_COS_REGION = old.region
  process.env.TENCENT_ASR_SECRET_ID = old.id
  process.env.TENCENT_ASR_SECRET_KEY = old.key
})

test('COS 直传签名：key 按用户隔离，PUT/GET 都是预签名 URL', async () => {
  process.env.TENCENT_COS_BUCKET = 'test-1250000000'
  process.env.TENCENT_COS_REGION = 'ap-shanghai'
  process.env.TENCENT_ASR_SECRET_ID = 'AKIDtest'
  process.env.TENCENT_ASR_SECRET_KEY = 'secret'

  const target = await createCosUploadTarget({ userId: 'user-1', fileName: '录音.m4a', size: 1024 })
  assert.ok(target.key.startsWith('asr/user-1/'))
  assert.ok(target.key.endsWith('.m4a'))
  assert.ok(target.uploadUrl.includes('q-sign-algorithm=sha1'))
  assert.ok(target.objectUrl.includes('q-sign-algorithm=sha1'))
  assert.ok(isOwnedCosKey(target.key, 'user-1'))
  assert.equal(isOwnedCosKey(target.key, 'user-2'), false)
  assert.equal(isOwnedCosKey('asr/user-1/../user-2/a.m4a', 'user-1'), false)
})
