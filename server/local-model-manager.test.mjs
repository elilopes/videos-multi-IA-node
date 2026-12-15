import test from 'node:test';
import assert from 'node:assert/strict';
import { createLocalModelManager } from './local-model-manager.mjs';

test('automatic model manager only allows reviewed official model IDs', async () => {
  const manager = createLocalModelManager();
  await assert.rejects(() => manager.download({ modelId: '../outside' }), /ID de modelo inválido/);
  await assert.rejects(() => manager.download({ modelId: 'unmapped-model' }), /não possui um repositório oficial único validado/);
  await assert.rejects(() => manager.download({ modelId: 'wan21', revision: '../main' }), /Revisão inválida/);
  await assert.rejects(() => manager.download({ modelId: 'wan21-14b', variant: 'unknown' }), /Variante não mapeada/);
});
