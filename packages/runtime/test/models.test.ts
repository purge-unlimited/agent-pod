import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { HostContext, ModelCatalog } from '../src/dsh.ts'
import { ModelResolver } from '../src/core/models.ts'

const catalog: ModelCatalog = {
  default: { provider: 'deepseek-account', model: 'deepseek-chat' },
  routableProviders: ['deepseek-account'],
  groups: [
    {
      id: 'deepseek-account',
      name: 'DeepSeek',
      models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }],
    },
  ],
  failures: [],
}

function resolver(ctx: HostContext): ModelResolver {
  return new ModelResolver({
    ctx,
    settings: () => ({ defaultModel: null, liteModel: null, dreamModel: null }) as never,
    effortFor: () => null,
  })
}

test('DSH 0.3 model catalog comes from modelController', async () => {
  let legacyCalled = false
  const ctx = {
    modelController: { catalog: async () => catalog },
    sessionController: {
      modelCatalog: async () => {
        legacyCalled = true
        throw new Error('legacy catalog should not be used')
      },
    },
    get: () => undefined,
  } as unknown as HostContext

  assert.deepEqual(await resolver(ctx).catalog(), catalog)
  assert.equal(legacyCalled, false)
})

test('DSH 0.2 modelCatalog remains available as a fallback', async () => {
  const ctx = {
    sessionController: { modelCatalog: async () => catalog },
    get: () => undefined,
  } as unknown as HostContext

  assert.deepEqual(await resolver(ctx).catalog(), catalog)
})
