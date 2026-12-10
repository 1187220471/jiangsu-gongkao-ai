import test from 'node:test'
import assert from 'node:assert/strict'
import { hashQuestion } from './generationLog'

test('题干 hash：空白归一化后稳定', () => {
  const a = hashQuestion('某市推进 房票安置，群众反映房源少。')
  const b = hashQuestion('某市推进房票安置，群众反映房源少。')
  assert.equal(a, b)
  assert.equal(a.length, 64)
  assert.notEqual(a, hashQuestion('另一道题'))
})
