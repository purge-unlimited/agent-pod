import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { FORM, PRIVATE_FORM, SNAPSHOT, invoke } from '../src/browser/scripts.ts'

test('browser scripts hide field values in snapshots and approvals and block screenshots', () => {
  for (const name of ['otp', 'verification_code', 'apiKey', 'id_number', 'cardNumber', 'password']) {
    const input = {
      nodeType: 1, tagName: 'INPUT', type: 'text', name, value: 'PUBLIC_TEST_MARKER',
      checkVisibility: () => true, matches: () => true,
      getAttribute: (key: string) => key === 'name' ? name : null,
    }
    const document = { body: { firstChild: input }, documentElement: { scrollHeight: 10 }, querySelectorAll: () => [input] }
    const refs = new Map([['button', { form: { elements: [input] } }]])
    const context = { window: { __pod: { refs, of: new WeakMap(), next: 1 } }, document, location: { origin: 'https://example.invalid', pathname: '/' }, scrollY: 0, innerHeight: 10 }
    const snapshot = runInNewContext(invoke(SNAPSHOT, 5000, 1), context)
    const form = runInNewContext(invoke(FORM, 'button'), context)
    assert.match(snapshot.text, /已填/)
    assert.match(form[0].value, /已填/)
    assert.ok(!JSON.stringify([snapshot, form]).includes(input.value))
    assert.equal(runInNewContext(invoke(PRIVATE_FORM), context), true)
  }
})
