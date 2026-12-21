import test from 'node:test';
import assert from 'node:assert/strict';
import { getProviderAccountStatuses } from './provider-account-status.mjs';

test('reads Kling active package balance and marks its reporting delay', async () => {
  const now = Date.UTC(2026, 11, 21);
  const result = await getProviderAccountStatuses({
    now,
    configuredProviders: ['kling'],
    providerCall: async (id, endpoint, method) => {
      assert.equal(id, 'kling');
      assert.equal(method, 'GET');
      assert.match(endpoint, /^\/account\/costs\?start_time=/);
      return { ok: true, body: { code: 0, data: { resource_pack_subscribe_infos: [
        { status: 'online', resource_pack_name: 'Video pack', remaining_quantity: 72, total_quantity: 100 },
        { status: 'expired', resource_pack_name: 'Expired pack', remaining_quantity: 50, total_quantity: 50 },
      ] } } };
    },
  });
  assert.equal(result.providers[0].balance, 72);
  assert.equal(result.providers[0].packageCount, 1);
  assert.match(result.providers[0].note, /12 horas/);
});

test('reads Runway organization credit balance', async () => {
  const result = await getProviderAccountStatuses({
    configuredProviders: ['runway'],
    providerCall: async (id, endpoint) => {
      assert.equal(id, 'runway');
      assert.equal(endpoint, '/v1/organization');
      return { ok: true, body: { creditBalance: 1234, tier: { name: 'pro' } } };
    },
  });
  assert.equal(result.providers[0].balance, 1234);
  assert.equal(result.providers[0].unit, 'créditos');
});

test('does not fabricate balances for Veo, Replicate or fal', async () => {
  const result = await getProviderAccountStatuses({
    configuredProviders: ['veo', 'replicate', 'fal'],
    providerCall: async () => { throw new Error('should not call unsupported balance API'); },
  });
  assert.deepEqual(result.providers.map(item => item.status), ['not_supported', 'not_supported', 'not_supported']);
});
