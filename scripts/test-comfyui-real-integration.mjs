import assert from 'node:assert/strict';
import { convertComfyVisualWorkflow } from '../src/lib/comfyui-workflow-converter.mjs';

const baseUrl = (process.env.COMFYUI_URL || 'http://127.0.0.1:8189').replace(/\/$/, '');
const timeoutMs = Number(process.env.COMFYUI_INTEGRATION_TIMEOUT_MS || 180000);
const startedAt = Date.now();

async function request(path, options) {
  const response = await fetch(baseUrl + path, options);
  const text = await response.text();
  let data;
  try { data = text ? JSON.parse(text) : {}; }
  catch { throw new Error('ComfyUI retornou resposta não JSON em ' + path + ': ' + text.slice(0, 500)); }
  if (!response.ok) {
    throw new Error('ComfyUI HTTP ' + response.status + ' em ' + path + ': ' + JSON.stringify(data).slice(0, 2000));
  }
  return data;
}

async function waitForServer() {
  let lastError;
  while (Date.now() - startedAt < timeoutMs) {
    try {
      const info = await request('/object_info');
      if (info.MultiAITestSource && info.MultiAITestSink) return info;
      throw new Error('ComfyUI iniciou, mas os nós de integração não foram carregados.');
    } catch (error) {
      lastError = error;
      await new Promise(resolve => setTimeout(resolve, 1500));
    }
  }
  throw new Error('ComfyUI não ficou pronto dentro do prazo: ' + (lastError?.message || 'sem resposta'));
}

const objectInfo = await waitForServer();
const workflow = {
  last_node_id: 2,
  last_link_id: 1,
  nodes: [
    {
      id: 1,
      type: 'MultiAITestSource',
      mode: 0,
      inputs: [{ name: 'value', type: 'INT', link: null, widget: { name: 'value' } }],
      outputs: [{ name: 'value', type: 'INT', links: [1] }],
      widgets: [{ name: 'value' }],
      widgets_values: [42],
    },
    {
      id: 2,
      type: 'MultiAITestSink',
      mode: 0,
      inputs: [{ name: 'value', type: 'INT', link: 1 }],
      outputs: [],
      widgets_values: [],
    },
  ],
  links: [[1, 1, 0, 2, 0, 'INT']],
  groups: [],
  version: 0.4,
};

const converted = convertComfyVisualWorkflow(workflow, objectInfo);
assert.equal(converted.ok, true, 'Conversão do workflow visual falhou: ' + JSON.stringify(converted.errors));
assert.deepEqual(converted.prompt['1'].inputs, { value: 42 });
assert.deepEqual(converted.prompt['2'].inputs, { value: ['1', 0] });

const queued = await request('/prompt', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    prompt: converted.prompt,
    client_id: 'multiai-comfyui-real-integration',
  }),
});
assert.ok(queued.prompt_id, 'ComfyUI não retornou prompt_id: ' + JSON.stringify(queued));

let historyEntry;
while (Date.now() - startedAt < timeoutMs) {
  const history = await request('/history/' + encodeURIComponent(queued.prompt_id));
  historyEntry = history[queued.prompt_id];
  if (historyEntry) break;
  await new Promise(resolve => setTimeout(resolve, 1000));
}
assert.ok(historyEntry, 'ComfyUI não registrou o workflow no histórico.');
assert.equal(historyEntry.status?.completed, true, 'ComfyUI não concluiu o workflow: ' + JSON.stringify(historyEntry.status));
const sinkOutput = historyEntry.outputs?.['2'];
assert.ok(sinkOutput, 'O nó de saída não apareceu no histórico: ' + JSON.stringify(historyEntry.outputs));
assert.ok(
  JSON.stringify(sinkOutput).includes('42'),
  'O resultado executado pelo ComfyUI não contém o valor esperado 42: ' + JSON.stringify(sinkOutput),
);

console.log(JSON.stringify({
  ok: true,
  comfyui: baseUrl,
  promptId: queued.prompt_id,
  nodeTypes: ['MultiAITestSource', 'MultiAITestSink'],
  executedValue: 42,
  elapsedMs: Date.now() - startedAt,
}, null, 2));
