const issue = (code, message, node, input) => ({
  code, message, ...(node ? { nodeId: String(node.id), nodeType: node.type } : {}), ...(input ? { input } : {}),
});
const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);
const schemaConfig = schema => Array.isArray(schema) && isRecord(schema[1]) ? schema[1] : {};

export function isComfyApiPrompt(value) {
  if (!isRecord(value) || !Object.keys(value).length) return false;
  return Object.values(value).every(node => isRecord(node) && typeof node.class_type === 'string' && isRecord(node.inputs));
}

/**
 * Converts a standard ComfyUI frontend graph into the /prompt execution format.
 * This converter is intentionally conservative: unsupported constructs are
 * reported rather than silently discarded.
 */
export function convertComfyVisualWorkflow(workflow, objectInfo = {}) {
  const errors = [];
  const warnings = [];
  const prompt = {};
  const nodes = Array.isArray(workflow?.nodes) ? workflow.nodes : [];
  const rawLinks = Array.isArray(workflow?.links) ? workflow.links : [];
  if (!nodes.length) return { ok: false, prompt, errors: [issue('empty_workflow', 'O workflow visual não contém nós.')], warnings, sourceFormat: 'visual' };

  const subgraphs = workflow.definitions?.subgraphs;
  if ((Array.isArray(subgraphs) && subgraphs.length > 0) || (isRecord(subgraphs) && Object.keys(subgraphs).length > 0)) {
    errors.push(issue('subgraph_definitions', 'O workflow contém definições de subgrafos. A conversão automática de subgrafos não é suportada nesta versão.'));
  }

  const links = new Map();
  for (const raw of rawLinks) {
    const tuple = Array.isArray(raw)
      ? { id: raw[0], from: raw[1], slot: raw[2], to: raw[3], targetSlot: raw[4] }
      : raw;
    if (!tuple || !Number.isFinite(Number(tuple.id))) continue;
    links.set(Number(tuple.id), { from: String(tuple.from ?? tuple.origin_id), slot: Number(tuple.slot ?? tuple.origin_slot), to: String(tuple.to ?? tuple.target_id), targetSlot: Number(tuple.targetSlot ?? tuple.target_slot) });
  }

  const nodeIds = new Set();
  for (const node of nodes) {
    const id = String(node.id);
    if (nodeIds.has(id)) errors.push(issue('duplicate_node_id', 'O workflow contém IDs de nós duplicados.', node));
    nodeIds.add(id);
    const type = String(node.type || node.class_type || '');
    if (!type) { errors.push(issue('missing_node_type', 'Nó sem tipo identificável.', node)); continue; }
    if (node.mode !== undefined && node.mode !== 0) {
      errors.push(issue('inactive_node_mode', 'O nó está em modo de execução condicional, bypass ou desativado (mode ' + node.mode + '). Ajuste o modo no editor antes de converter.', node));
      continue;
    }
    const info = objectInfo[type];
    if (!info) { errors.push(issue('unknown_node', 'O servidor ComfyUI não reconhece este nó. Verifique se o custom node correspondente está instalado e carregado.', node)); continue; }
    if (type.toLowerCase().includes('subgraph') || type.toLowerCase().includes('group')) {
      errors.push(issue('subgraph_node', 'Nó de subgrafo/grupo não pode ser convertido automaticamente.', node)); continue;
    }

    const apiInputs = {};
    const visualInputs = Array.isArray(node.inputs) ? node.inputs : [];
    const visualByName = new Map(visualInputs.map(input => [input.name, input]));
    const widgetValues = node.widgets_values;
    let widgetIndex = 0;
    const schemas = [info.input?.required || {}, info.input?.optional || {}];
    for (let schemaIndex = 0; schemaIndex < schemas.length; schemaIndex++) {
      const schema = schemas[schemaIndex];
      for (const [name, definition] of Object.entries(schema)) {
        const config = schemaConfig(definition);
        const visualInput = visualByName.get(name);
        let widgetValue;
        let hasWidgetValue = false;
        const isWidget = Boolean(config.widget || visualInput?.widget || (!visualInput && schemaIndex === 0) || (!visualInput && Array.isArray(widgetValues) && widgetIndex < widgetValues.length));
        if (isWidget) {
          if (Array.isArray(widgetValues) && widgetIndex < widgetValues.length) {
            widgetValue = widgetValues[widgetIndex++];
            hasWidgetValue = true;
          } else if (isRecord(widgetValues) && name in widgetValues) {
            widgetValue = widgetValues[name];
            hasWidgetValue = true;
          }
        }
        if (visualInput?.link !== undefined && visualInput.link !== null) {
          const link = links.get(Number(visualInput.link));
          if (!link) errors.push(issue('unresolved_link', 'A conexão da entrada não foi encontrada no grafo visual.', node, name));
          else if (link.to !== id) errors.push(issue('link_target_mismatch', 'A conexão aponta para outro nó, não para esta entrada.', node, name));
          else apiInputs[name] = [link.from, link.slot];
          continue;
        }
        if (isWidget) {
          if (hasWidgetValue) apiInputs[name] = widgetValue;
          else if (visualInput && 'value' in visualInput) apiInputs[name] = visualInput.value;
          else if (config.default !== undefined) apiInputs[name] = config.default;
          else errors.push(issue('missing_widget_value', 'Não foi possível identificar o valor do controle "' + name + '".', node, name));
        } else if (visualInput && 'value' in visualInput) {
          apiInputs[name] = visualInput.value;
        } else if (schemaIndex === 0) {
          errors.push(issue('missing_required_input', 'A entrada obrigatória "' + name + '" não possui conexão nem valor.', node, name));
        }
      }
    }
    if (Array.isArray(widgetValues) && widgetIndex < widgetValues.length) {
      warnings.push(issue('extra_widget_values', 'Há valores de widgets que não foram associados a entradas conhecidas; revise widgets dinâmicos ou customizados.', node));
    }
    prompt[id] = { class_type: type, inputs: apiInputs };
  }

  for (const [id, link] of links) {
    if (!nodeIds.has(link.from) || !nodeIds.has(link.to)) errors.push(issue('dangling_link', 'A conexão ' + id + ' aponta para um nó inexistente.'));
  }
  return { ok: errors.length === 0 && Object.keys(prompt).length === nodes.length, prompt, errors, warnings, sourceFormat: 'visual' };
}

export function inspectComfyWorkflow(value) {
  if (isComfyApiPrompt(value)) return 'api';
  if (isRecord(value) && Array.isArray(value.nodes) && Array.isArray(value.links)) return 'visual';
  if (isRecord(value) && isRecord(value.prompt)) return isComfyApiPrompt(value.prompt) ? 'api' : 'invalid';
  return 'invalid';
}
