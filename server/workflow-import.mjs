/**
 * Converts external workflow JSON to the MultiAI graph format.
 * Imported nodes are executable only when a registered native implementation
 * and an explicit source-schema adapter both exist.
 */
import { createWorkflow, validateWorkflow, WORKFLOW_FORMAT, WORKFLOW_VERSION } from './workflow-engine.mjs';

const NODE_ADAPTERS = Object.freeze({
  CheckpointLoaderSimple: {
    type: 'model.checkpoint.load',
    inputs: { ckpt_name: 'model', model: 'model', modelId: 'modelId' },
    outputs: { MODEL: 'model', model: 'model', 0: 'model' },
  },
  VAELoader: {
    type: 'model.vae.load',
    inputs: { vae_name: 'vae', vae: 'vae' },
    outputs: { VAE: 'vae', vae: 'vae', 0: 'vae' },
  },
  LoraLoader: {
    type: 'model.lora.apply',
    inputs: { lora_name: 'lora', lora: 'lora', strength_model: 'scale', scale: 'scale', model: 'model' },
    outputs: { MODEL: 'pipeline', model: 'pipeline', pipeline: 'pipeline', 0: 'pipeline' },
  },
  CLIPTextEncode: {
    type: 'conditioning.prompt',
    inputs: { text: 'text' },
    outputs: { CONDITIONING: 'prompt', prompt: 'prompt', 0: 'prompt' },
  },
  LoadImage: {
    type: 'image.load',
    inputs: { image: 'path', path: 'path' },
    outputs: { IMAGE: 'image', image: 'image', 0: 'image' },
  },
  ImageScale: {
    type: 'image.transform',
    inputs: { image: 'image', width: 'width', height: 'height' },
    outputs: { IMAGE: 'image', image: 'image', 0: 'image' },
  },
  ControlNetLoader: {
    type: 'model.controlnet.load',
    inputs: { control_net_name: 'controlnet', controlnet: 'controlnet', adapter: 'adapter' },
    outputs: { CONTROL_NET: 'controlnet', controlnet: 'controlnet', 0: 'controlnet' },
  },
});

const safeId = value => String(value).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 128) || 'node';
const own = (value, key) => Object.prototype.hasOwnProperty.call(value || {}, key);

function sourceInputName(node, slot) {
  if (Array.isArray(node.inputs)) return node.inputs[Number(slot)]?.name || null;
  if (node.inputs && typeof node.inputs === 'object') return Object.keys(node.inputs)[Number(slot)] || null;
  return null;
}
function sourceOutputName(node, slot) {
  if (Array.isArray(node.outputs)) return node.outputs[Number(slot)]?.name || null;
  return String(slot);
}
function readWidgetInputs(node) {
  if (!Array.isArray(node.inputs)) return { ...(node.inputs || {}) };
  const values = {};
  for (const input of node.inputs) {
    if (!input || typeof input !== 'object' || !input.name) continue;
    if (own(input, 'value')) values[input.name] = input.value;
  }
  const widgets = Array.isArray(node.widgets_values) ? node.widgets_values : [];
  let widgetIndex = 0;
  for (const input of node.inputs) {
    if (!input || typeof input !== 'object' || !input.name || !input.widget) continue;
    if (widgetIndex < widgets.length && values[input.name] === undefined) values[input.name] = widgets[widgetIndex];
    widgetIndex++;
  }
  return values;
}
function mapInputs(sourceType, rawInputs) {
  const adapter = NODE_ADAPTERS[sourceType];
  const mapped = {};
  const ignored = [];
  for (const [name, value] of Object.entries(rawInputs)) {
    if (Array.isArray(value) && value.length === 2 && (typeof value[0] === 'string' || typeof value[0] === 'number')) continue;
    const target = adapter?.inputs?.[name];
    if (target) mapped[target] = value;
    else if (value !== undefined && value !== null) ignored.push(name);
  }
  return { inputs: mapped, ignored };
}

export function convertWorkflowForImport(input, { name = 'Imported workflow', nodeTypes = {} } = {}) {
  let source = input;
  if (typeof source === 'string') {
    try { source = JSON.parse(source); } catch { throw new Error('JSON do workflow inválido.'); }
  }
  if (!source || typeof source !== 'object' || Array.isArray(source)) throw new Error('Workflow de origem precisa ser um objeto JSON.');
  if (source.format === WORKFLOW_FORMAT && source.version === WORKFLOW_VERSION) {
    return { workflow: source, report: { source: 'multiai', converted: 0, unsupported: [], warnings: [], canExecute: true } };
  }

  const apiPrompt = source.prompt && typeof source.prompt === 'object' && !Array.isArray(source.prompt);
  const graphNodes = apiPrompt ? source.prompt : source;
  const nodes = Array.isArray(graphNodes.nodes)
    ? graphNodes.nodes
    : Object.entries(graphNodes).filter(([, value]) => value && typeof value === 'object' && value.class_type).map(([id, value]) => ({ id, ...value }));
  if (!nodes.length) throw new Error('Nenhum nó reconhecido no JSON de origem.');

  const warnings = [];
  const sourceById = new Map();
  const sourceTypeById = new Map();
  const idBySource = new Map();
  nodes.forEach((node, index) => {
    const sourceId = String(node.id ?? index);
    const id = safeId(sourceId);
    sourceById.set(sourceId, node);
    sourceTypeById.set(sourceId, String(node.type || node.class_type || node.classType || 'Unknown'));
    idBySource.set(sourceId, id);
  });

  const unsupportedNodes = [];
  const converted = [];
  const normalized = nodes.map((node, index) => {
    const sourceId = String(node.id ?? index);
    const sourceType = sourceTypeById.get(sourceId);
    const adapter = NODE_ADAPTERS[sourceType];
    const targetType = adapter?.type || null;
    const spec = targetType ? nodeTypes[targetType] : null;
    const rawInputs = readWidgetInputs(node);
    const mapped = mapInputs(sourceType, rawInputs);
    const id = idBySource.get(sourceId);
    const reasons = [];

    if (!adapter) reasons.push('Não existe adaptador de conversão para este tipo de nó.');
    else if (!spec || typeof spec.execute !== 'function') reasons.push('O operador equivalente não está registrado no runtime nativo.');
    for (const inputName of mapped.ignored) reasons.push('Entrada de origem sem mapeamento nativo: ' + inputName + '.');
    if (spec) {
      for (const [inputName, value] of Object.entries(mapped.inputs)) {
        const definition = spec.inputs?.[inputName];
        if (!definition) reasons.push('O operador nativo não aceita a entrada ' + inputName + '.');
        else if (definition.type && !matchesInputType(value, definition.type)) reasons.push('A entrada ' + inputName + ' possui tipo incompatível.');
      }
    }

    const item = {
      id,
      type: spec && adapter ? targetType : 'import.unsupported',
      label: sourceType,
      inputs: mapped.inputs,
      metadata: { source: 'external-graph-json', sourceNodeId: sourceId, sourceType, ...(targetType ? { proposedTargetType: targetType } : {}) },
    };
    if (reasons.length) {
      Object.assign(item, { status: 'unsupported', executable: false, reason: reasons.join(' ') });
      unsupportedNodes.push({ id, sourceType, targetType, reason: item.reason });
    } else {
      item.metadata = { ...item.metadata, importStatus: 'adapted' };
      converted.push({ id, sourceType, targetType, status: 'adapted' });
    }
    return item;
  });

  const rawEdges = [];
  if (Array.isArray(graphNodes.links)) {
    for (const link of graphNodes.links) {
      if (!Array.isArray(link) || link.length < 5) {
        warnings.push('Conexão malformada ignorada.');
        continue;
      }
      const [linkId, from, fromSlot, to, toSlot] = link;
      rawEdges.push({ id: String(linkId), fromSource: String(from), fromSlot, toSource: String(to), toSlot });
    }
  } else if (apiPrompt) {
    for (const [targetSourceId, node] of Object.entries(graphNodes)) {
      for (const [inputName, value] of Object.entries(node.inputs || {})) {
        if (Array.isArray(value) && value.length === 2) {
          rawEdges.push({ id: safeId(targetSourceId) + '-' + inputName, fromSource: String(value[0]), fromSlot: value[1], toSource: targetSourceId, toSlot: inputName });
        }
      }
    }
  } else warnings.push('O JSON não contém links; conexões não puderam ser reconstruídas.');

  const edges = [];
  for (const edge of rawEdges) {
    const sourceNode = sourceById.get(edge.fromSource);
    const targetNode = sourceById.get(edge.toSource);
    const sourceType = sourceTypeById.get(edge.fromSource);
    const targetType = sourceTypeById.get(edge.toSource);
    const sourceAdapter = NODE_ADAPTERS[sourceType];
    const targetAdapter = NODE_ADAPTERS[targetType];
    const sourcePortName = apiPrompt ? String(edge.fromSlot) : sourceOutputName(sourceNode || {}, edge.fromSlot);
    const targetPortName = apiPrompt ? String(edge.toSlot) : sourceInputName(targetNode || {}, edge.toSlot);
    const fromPort = sourceAdapter?.outputs?.[sourcePortName] ?? sourceAdapter?.outputs?.[String(edge.fromSlot)];
    const toPort = targetAdapter?.inputs?.[targetPortName ?? String(edge.toSlot)];
    const sourceItem = normalized.find(item => item.id === idBySource.get(edge.fromSource));
    const targetItem = normalized.find(item => item.id === idBySource.get(edge.toSource));
    if (!sourceNode || !targetNode || !fromPort || !toPort || sourceItem?.executable === false || targetItem?.executable === false) {
      const reason = !sourceNode || !targetNode ? 'nó de origem/destino inexistente' : !fromPort ? 'porta de saída não compatível' : !toPort ? 'porta de entrada não compatível' : 'nó conectado não executável';
      warnings.push('Conexão ' + edge.id + ' não foi importada: ' + reason + '.');
      if (sourceItem && (!fromPort || sourceItem.executable === false) && sourceItem.status !== 'unsupported') {
        sourceItem.status = 'unsupported'; sourceItem.executable = false; sourceItem.reason = 'Conexão de saída sem adaptador nativo compatível.';
        unsupportedNodes.push({ id: sourceItem.id, sourceType, targetType: sourceAdapter?.type || null, reason: sourceItem.reason });
      }
      if (targetItem && (!toPort || sourceItem?.executable === false) && targetItem.status !== 'unsupported') {
        targetItem.status = 'unsupported'; targetItem.executable = false; targetItem.reason = 'Entrada conectada sem adaptador nativo compatível.';
        unsupportedNodes.push({ id: targetItem.id, sourceType: targetType, targetType: targetAdapter?.type || null, reason: targetItem.reason });
      }
      continue;
    }
    edges.push({
      id: safeId(edge.id),
      from: { node: idBySource.get(edge.fromSource), port: fromPort },
      to: { node: idBySource.get(edge.toSource), port: toPort },
    });
  }

  // Re-check edges after compatibility propagation so no edge targets a blocked node.
  const executableIds = new Set(normalized.filter(node => node.executable !== false).map(node => node.id));
  const validEdges = edges.filter(edge => executableIds.has(edge.from.node) && executableIds.has(edge.to.node));
  let workflow = createWorkflow({ name, nodes: normalized, edges: validEdges, outputs: [] });
  workflow.metadata = { importedFrom: 'external-graph-json', importedAt: new Date().toISOString(), sourceVersion: source.version || null };
  let validation = validateWorkflow(workflow, { nodeTypes });
  if (!validation.valid) {
    for (const node of workflow.nodes) {
      const nodeErrors = validation.errors.filter(message => message.includes(node.id + '.') || message.startsWith(node.id + ':'));
      if (!nodeErrors.length || node.executable === false) continue;
      node.status = 'unsupported';
      node.executable = false;
      node.reason = nodeErrors.join(' ');
      unsupportedNodes.push({ id: node.id, sourceType: node.metadata?.sourceType || node.type, targetType: node.type, reason: node.reason });
    }
    const stillExecutable = new Set(workflow.nodes.filter(node => node.executable !== false).map(node => node.id));
    workflow.edges = workflow.edges.filter(edge => stillExecutable.has(edge.from.node) && stillExecutable.has(edge.to.node));
    validation = validateWorkflow(workflow, { nodeTypes });
    if (!validation.valid) warnings.push(...validation.errors);
  }
  const uniqueUnsupported = [...new Map(unsupportedNodes.map(item => [item.id, item])).values()];
  const executableCount = workflow.nodes.filter(node => node.executable !== false).length;
  return {
    workflow,
    report: {
      source: 'external-graph-json',
      converted: converted.filter(item => workflow.nodes.some(node => node.id === item.id && node.executable !== false)).length,
      unsupported: uniqueUnsupported,
      warnings,
      canExecute: validation.valid && uniqueUnsupported.length === 0 && executableCount > 0,
    },
  };
}

function matchesInputType(value, declared) {
  const types = Array.isArray(declared) ? declared : [declared];
  return types.some(type => type === 'any' || type === 'null' && value === null ||
    type === 'array' && Array.isArray(value) ||
    type === 'object' && value !== null && typeof value === 'object' && !Array.isArray(value) ||
    type === 'number' && typeof value === 'number' && Number.isFinite(value) ||
    type === 'integer' && Number.isSafeInteger(value) ||
    typeof value === type);
}
