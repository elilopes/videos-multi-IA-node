import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createComfyCustomNodeManager } from '../server/comfyui-custom-node-manager.mjs';
import { convertComfyVisualWorkflow } from '../src/lib/comfyui-workflow-converter.mjs';
import { probeTorchHardware } from '../server/comfyui-hardware.mjs';
import { diagnoseComfyMissingModels, estimateComfyModelCompatibility } from '../server/comfyui-model-manager.mjs';

const baseUrl = (process.env.COMFYUI_URL || 'http://127.0.0.1:8189').replace(/\/$/, '');
const timeoutMs = Number(process.env.COMFYUI_INTEGRATION_TIMEOUT_MS || 240000);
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
      if (info.MultiAITestSource && info.MultiAITestSink && info.MultiAITestPassThrough && info.MultiAITestFailure) return info;
      throw new Error('ComfyUI iniciou, mas os nós de integração não foram carregados.');
    } catch (error) {
      lastError = error;
      await new Promise(resolve => setTimeout(resolve, 1500));
    }
  }
  throw new Error('ComfyUI não ficou pronto dentro do prazo: ' + (lastError?.message || 'sem resposta'));
}

async function executeOnComfyUI(objectInfo, workflow, label, expectedValue) {
  const converted = convertComfyVisualWorkflow(workflow, objectInfo);
  assert.equal(converted.ok, true, label + ': conversão falhou: ' + JSON.stringify(converted.errors));
  const queued = await request('/prompt', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      prompt: converted.prompt,
      client_id: 'multiai-comfyui-real-integration',
    }),
  });
  assert.ok(queued.prompt_id, label + ': ComfyUI não retornou prompt_id: ' + JSON.stringify(queued));

  let historyEntry;
  while (Date.now() - startedAt < timeoutMs) {
    const history = await request('/history/' + encodeURIComponent(queued.prompt_id));
    historyEntry = history[queued.prompt_id];
    if (historyEntry) break;
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  assert.ok(historyEntry, label + ': ComfyUI não registrou o workflow no histórico.');
  assert.equal(historyEntry.status?.completed, true, label + ': execução não concluída: ' + JSON.stringify(historyEntry.status));
  const sinkOutput = historyEntry.outputs?.[Object.keys(converted.prompt).find(id => converted.prompt[id].class_type === 'MultiAITestSink')];
  assert.ok(sinkOutput, label + ': nó de saída não apareceu no histórico: ' + JSON.stringify(historyEntry.outputs));
  assert.ok(
    JSON.stringify(sinkOutput).includes(String(expectedValue)),
    label + ': resultado não contém ' + expectedValue + ': ' + JSON.stringify(sinkOutput),
  );
  return { promptId: queued.prompt_id, executedValue: expectedValue, promptNodes: Object.keys(converted.prompt).length };
}

const objectInfo = await waitForServer();

async function executeExpectedFailure(objectInfo, workflow, label) {
  const converted = convertComfyVisualWorkflow(workflow, objectInfo);
  assert.equal(converted.ok, true, label + ': conversão falhou: ' + JSON.stringify(converted.errors));
  const queued = await request('/prompt', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt: converted.prompt, client_id: 'multiai-comfyui-failure-test' }),
  });
  assert.ok(queued.prompt_id, label + ': ComfyUI não retornou prompt_id: ' + JSON.stringify(queued));
  let entry;
  while (Date.now() - startedAt < timeoutMs) {
    const history = await request('/history/' + encodeURIComponent(queued.prompt_id));
    entry = history[queued.prompt_id];
    if (entry) break;
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  assert.ok(entry, label + ': falha não foi registrada no histórico.');
  assert.notEqual(entry.status?.completed, true, label + ': o nó que deveria falhar concluiu.');
  assert.ok(
    /error|exception|failed/i.test(JSON.stringify(entry.status || {}) + JSON.stringify(entry.messages || [])),
    label + ': histórico não contém diagnóstico de falha: ' + JSON.stringify(entry.status),
  );
  return { promptId: queued.prompt_id, status: entry.status?.status_str || 'error', recoveredByNextWorkflow: false };
}


const simpleWorkflow = {
  last_node_id: 2,
  last_link_id: 1,
  nodes: [
    {
      id: 1, type: 'MultiAITestSource', mode: 0,
      inputs: [{ name: 'value', type: 'INT', link: null, widget: { name: 'value' } }],
      outputs: [{ name: 'value', type: 'INT', links: [1] }],
      widgets: [{ name: 'value' }], widgets_values: [42],
    },
    {
      id: 2, type: 'MultiAITestSink', mode: 0,
      inputs: [{ name: 'value', type: 'INT', link: 1 }], outputs: [], widgets_values: [],
    },
  ],
  links: [[1, 1, 0, 2, 0, 'INT']],
  groups: [],
  version: 0.4,
};

const passA = '71000000-0000-0000-0000-000000000001';
const passB = '71000000-0000-0000-0000-000000000002';
const passDefinition = id => ({
  id,
  version: 1,
  inputNode: { id: -10, bounding: [0, 0, 75, 100] },
  outputNode: { id: -20, bounding: [0, 0, 75, 100] },
  inputs: [{ id: id + '-input', name: 'value', type: 'INT' }],
  outputs: [{ id: id + '-output', name: 'value', type: 'INT' }],
  nodes: [{
    id: 20, type: 'MultiAITestPassThrough', mode: 0,
    inputs: [{ name: 'value', type: 'INT', link: 1 }],
    outputs: [{ name: 'value', type: 'INT', links: [2] }],
  }],
  links: [
    { id: 1, origin_id: -10, origin_slot: 0, target_id: 20, target_slot: 0, type: 'INT' },
    { id: 2, origin_id: 20, origin_slot: 0, target_id: -20, target_slot: 0, type: 'INT' },
  ],
});

const siblingSubgraphsWorkflow = {
  id: '71000000-0000-0000-0000-000000000099',
  version: 1,
  state: { lastNodeId: 4, lastLinkId: 12, lastGroupId: 0, lastRerouteId: 0 },
  nodes: [
    { id: 1, type: 'MultiAITestSource', mode: 0, inputs: [{ name: 'value', type: 'INT', link: null, widget: { name: 'value' } }], widgets: [{ name: 'value' }], widgets_values: [42], outputs: [{ name: 'value', type: 'INT', links: [10] }] },
    { id: 2, type: passA, mode: 0, inputs: [{ name: 'value', type: 'INT', link: 10 }], outputs: [{ name: 'value', type: 'INT', links: [11] }] },
    { id: 3, type: passB, mode: 0, inputs: [{ name: 'value', type: 'INT', link: 11 }], outputs: [{ name: 'value', type: 'INT', links: [12] }] },
    { id: 4, type: 'MultiAITestSink', mode: 0, inputs: [{ name: 'value', type: 'INT', link: 12 }], outputs: [] },
  ],
  links: [
    { id: 10, origin_id: 1, origin_slot: 0, target_id: 2, target_slot: 0, type: 'INT' },
    { id: 11, origin_id: 2, origin_slot: 0, target_id: 3, target_slot: 0, type: 'INT' },
    { id: 12, origin_id: 3, origin_slot: 0, target_id: 4, target_slot: 0, type: 'INT' },
  ],
  definitions: { subgraphs: [passDefinition(passA), passDefinition(passB)] },
};

const proxyDefinitionId = '72000000-0000-0000-0000-000000000001';
const proxyWidgetWorkflow = {
  id: '72000000-0000-0000-0000-000000000099',
  version: 1,
  state: { lastNodeId: 2, lastLinkId: 20, lastGroupId: 0, lastRerouteId: 0 },
  nodes: [
    {
      id: 10, type: proxyDefinitionId, mode: 0,
      inputs: [], outputs: [{ name: 'value', type: 'INT', links: [20] }],
      properties: { proxyWidgets: [['30', 'value']] },
      widgets_values: [42],
    },
    {
      id: 11, type: 'MultiAITestSink', mode: 0,
      inputs: [{ name: 'value', type: 'INT', link: 20 }], outputs: [],
    },
  ],
  links: [{ id: 20, origin_id: 10, origin_slot: 0, target_id: 11, target_slot: 0, type: 'INT' }],
  definitions: { subgraphs: [{
    id: proxyDefinitionId,
    version: 1,
    inputNode: { id: -10, bounding: [0, 0, 75, 100] },
    outputNode: { id: -20, bounding: [0, 0, 75, 100] },
    inputs: [],
    outputs: [{ id: proxyDefinitionId + '-output', name: 'value', type: 'INT' }],
    widgets: [{ id: 30, name: 'value' }],
    nodes: [{
      id: 30, type: 'MultiAITestSource', mode: 0,
      inputs: [{ name: 'value', type: 'INT', link: null, widget: { name: 'value' } }],
      widgets: [{ name: 'value' }], widgets_values: [0],
      outputs: [{ name: 'value', type: 'INT', links: [1] }],
    }],
    links: [{ id: 1, origin_id: 30, origin_slot: 0, target_id: -20, target_slot: 0, type: 'INT' }],
  }] },
};

const customNodeRoot = process.env.COMFYUI_RUNTIME_ROOT || '/tmp/ComfyUI';
const customNodePython = process.env.COMFYUI_PYTHON || 'python';
const versionSource = readFileSync(path.join(customNodeRoot, 'comfyui_version.py'), 'utf8');
const comfyVersion = versionSource.match(/__version__\s*=\s*['"]([^'"]+)['"]/)?.[1];
assert.ok(comfyVersion, 'Versão do ComfyUI não encontrada para o teste do gerenciador.');
const packageTemp = mkdtempSync(path.join(os.tmpdir(), 'multiai-custom-node-ci-'));
const packageZip = path.join(packageTemp, 'custom-node.zip');
const createFixtureZip = String.raw`
import json,sys,zipfile
target,version=sys.argv[1],sys.argv[2]
root="multiai-test-custom-node-main/"
with zipfile.ZipFile(target,"w",zipfile.ZIP_DEFLATED) as z:
 z.writestr(root+"__init__.py","NODE_CLASS_MAPPINGS = {}\n")
 z.writestr(root+"requirements.txt","")
 z.writestr(root+"pyproject.toml",'[project]\nname = "multiai-test-custom-node"\nversion = "1.0.0"\nrequires-python = ">=3.10,<3.14"\ndependencies = []\n')
 z.writestr(root+"multiai-node.json",json.dumps({"name":"MultiAI CI Test Node","version":"1.0.0","minComfyUIVersion":version,"maxComfyUIVersion":version}))
`;
let customNodeManagerResult;
try {
  execFileSync(customNodePython, ['-c', createFixtureZip, packageZip, comfyVersion], { stdio: 'pipe' });
  const zipBytes = readFileSync(packageZip);
  const manager = createComfyCustomNodeManager({
    getRuntime: async () => ({ installed: true, root: customNodeRoot, python: customNodePython }),
    fetchImpl: async () => new Response(zipBytes, { status: 200, headers: { 'content-length': String(zipBytes.length) } }),
  });
  const installed = await manager.install({ repository: 'https://github.com/multiai-test/ComfyUI-TestCustomNode', ref: 'main', name: 'multiai-test-custom-node' });
  assert.equal(installed.installed, 'multiai-test-custom-node');
  assert.equal(installed.compatibility.compatibility.compatible, true);
  const inventory = await manager.list();
  assert.ok(inventory.nodes.some(node => node.id === 'multiai-test-custom-node' && node.managed));
  const updated = await manager.update({ repository: 'https://github.com/multiai-test/ComfyUI-TestCustomNode', ref: 'main', name: 'multiai-test-custom-node' });
  assert.equal(updated.updated, true);
  const verification = await manager.verify();
  assert.equal(verification.pipCheck.ok, true, 'pip check falhou após instalar o custom node de teste.');
  const removed = await manager.remove({ name: 'multiai-test-custom-node' });
  assert.equal(removed.removed, 'multiai-test-custom-node');
  assert.ok(!(await manager.list()).nodes.some(node => node.id === 'multiai-test-custom-node'));
  customNodeManagerResult = { installed: installed.installed, updated: updated.updated, compatiblePython: installed.compatibility.pythonVersion, comfyVersion, pipCheck: verification.pipCheck.ok, removed: removed.removed };
} finally {
  rmSync(packageTemp, { recursive: true, force: true });
}


const failingWorkflow = {
  last_node_id: 2,
  last_link_id: 1,
  nodes: [
    { id: 1, type: 'MultiAITestSource', mode: 0, inputs: [{ name: 'value', type: 'INT', link: null, widget: { name: 'value' } }], outputs: [{ name: 'value', type: 'INT', links: [1] }], widgets: [{ name: 'value' }], widgets_values: [13] },
    { id: 2, type: 'MultiAITestFailure', mode: 0, inputs: [{ name: 'value', type: 'INT', link: 1 }], outputs: [], widgets_values: [] },
  ],
  links: [[1, 1, 0, 2, 0, 'INT']],
  groups: [],
  version: 0.4,
};

const results = [];
results.push(await executeOnComfyUI(objectInfo, simpleWorkflow, 'workflow visual simples', 42));
results.push(await executeOnComfyUI(objectInfo, siblingSubgraphsWorkflow, 'cadeia de dois subgrafos irmãos no formato atual', 42));
results.push(await executeOnComfyUI(objectInfo, proxyWidgetWorkflow, 'proxyWidgets exposto no formato atual', 42));
const failureResult = await executeExpectedFailure(objectInfo, failingWorkflow, 'custom node com falha controlada');
const recoveryResult = await executeOnComfyUI(objectInfo, simpleWorkflow, 'recuperação após falha do custom node', 42);
failureResult.recoveredByNextWorkflow = recoveryResult.executedValue === 42;
assert.equal(failureResult.recoveredByNextWorkflow, true, 'ComfyUI não recuperou a execução após falha anterior.');
const hardware = await probeTorchHardware(customNodePython, customNodeRoot);
assert.equal(hardware.accelerator, 'cpu', 'Este job de homologação deve executar explicitamente em CPU.');
const modelDiagnostics = diagnoseComfyMissingModels({ '1': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'fixture-missing.safetensors' } } }, { checkpoints: [] });
assert.equal(modelDiagnostics.missingCount, 1, 'Diagnóstico de modelo ausente não identificou o checkpoint.');
const cpuCompatibility = estimateComfyModelCompatibility({ folder: 'checkpoints', hardware, memory: { totalGB: 32 } });
assert.equal(cpuCompatibility.status, 'cpu-only');
const simulatedGpuCompatibility = estimateComfyModelCompatibility({ folder: 'checkpoints', hardware: { available: true, accelerator: 'cuda', devices: [{ memoryTotalMB: 16384 }] }, memory: { totalGB: 64 } });
assert.equal(simulatedGpuCompatibility.status, 'compatible');
for (const builtin of ['KSampler', 'CheckpointLoaderSimple', 'LoadImage', 'SaveImage']) assert.ok(objectInfo[builtin], 'Node oficial ausente do inventário: ' + builtin);

console.log(JSON.stringify({
  ok: true,
  comfyui: baseUrl,
  scenarios: results,
  customNodeManager: customNodeManagerResult,
  failureRecovery: { failure: failureResult, recovery: recoveryResult },
  hardware: { accelerator: hardware.accelerator, available: hardware.available, torchVersion: hardware.torchVersion, devices: hardware.devices },
  models: { missingModelDiagnostic: modelDiagnostics.missing, cpuCompatibility: cpuCompatibility.status, simulatedGpuCompatibility: simulatedGpuCompatibility.status },
  officialNodes: ['KSampler', 'CheckpointLoaderSimple', 'LoadImage', 'SaveImage'],
  elapsedMs: Date.now() - startedAt,
}, null, 2));
