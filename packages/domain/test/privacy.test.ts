import assert from 'node:assert/strict'
import { test } from 'node:test'
import { admitMemory } from '../src/memory.ts'
import { hasPrivateData, maskedJson, maskSecrets, SECRET_PLACEHOLDER } from '../src/secrets.ts'

test('nested audit values are hidden without damaging JSON', () => {
  const marker = 'PUBLIC_TEST_MARKER'
  const detail = { nested: [{ verificationCode: marker, privateKey: [marker] }], count: 2 }
  assert.equal(hasPrivateData(detail), true)
  const safe = JSON.parse(maskedJson(detail))
  assert.equal(safe.nested[0].verificationCode, SECRET_PLACEHOLDER)
  assert.equal(safe.count, 2)
  assert.ok(!maskedJson(detail).includes(marker))
})

test('memory rejects labelled codes and signed links while allowing ordinary notes', () => {
  for (const text of ['验证码为' + '0'.repeat(6), 'https://example.invalid/?signature=PUBLIC_TEST_MARKER']) {
    assert.equal(admitMemory(text, 'task').ok, false)
    assert.ok(maskSecrets(text).text.includes(SECRET_PLACEHOLDER))
  }
  assert.equal(admitMemory('项目将在周五验收', 'owner').ok, true)
})
