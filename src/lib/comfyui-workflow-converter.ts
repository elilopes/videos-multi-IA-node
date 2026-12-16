export type ComfyVisualNode = {
  id: number | string;
  type?: string;
  class_type?: string;
  mode?: number;
  inputs?: Array<{ name: string; link?: number | null; widget?: unknown; [key: string]: unknown }>;
  outputs?: Array<{ links?: Array<number | null> | null }>;
  widgets_values?: unknown[] | Record<string, unknown>;
};
export type ComfyVisualWorkflow = {
  nodes?: ComfyVisualNode[];
  links?: Array<[number, number, number, number, number, string] | { id: number; origin_id: number; origin_slot: number; target_id: number; target_slot: number }>;
  definitions?: unknown;
  extra?: unknown;
  [key: string]: unknown;
};
export type ComfyObjectInfo = Record<string, {
  input?: { required?: Record<string, unknown>; optional?: Record<string, unknown>; hidden?: Record<string, unknown> };
}>;
export type ComfyConversionIssue = { code: string; nodeId?: string; nodeType?: string; input?: string; message: string };
export type ComfyConversionResult = {
  ok: boolean;
  prompt: Record<string, { class_type: string; inputs: Record<string, unknown> }>;
  errors: ComfyConversionIssue[];
  warnings: ComfyConversionIssue[];
  sourceFormat: 'api' | 'visual';
};

const issue = (code: string, message: string, node?: ComfyVisualNode, input?: string): ComfyConversionIssue => ({
  code, message, ...(node ? { nodeId: String(node.id), nodeType: node.type } : {}), ...(input ? { input } : {}),
});
const isRecord = (value: unknown): value is Record<string, any> => !!value && typeof value === 'object' && !Array.isArray(value);
const schemaConfig = (schema: unknown): Record<string, any> => Array.isArray(schema) && isRecord(schema[1]) ? schema[1] : {};

export function isComfyApiPrompt(value: unknown): value is Record<string, { class_type: string; inputs: Record<string, unknown> }> {
  if (!isRecord(value) || !Object.keys(value).length) return false;
  return Object.values(value).every(node => isRecord(node) && typeof node.class_type === 'string' && isRecord(node.inputs));
}

/**
 * Converts the standard ComfyUI frontend graph to the execution prompt format.
 * Conversion is deliberately conservative: unknown nodes, subgraphs, bypassed
 * nodes and unresolved links are reported instead of silently dropping logic.
 */
export function convertComfyVisualWorkflow(
  workflow: ComfyVisualWorkflow,
  objectInfo: ComfyObjectInfo,
): ComfyConversionResult {
  const errors: ComfyConversionIssue[] = [];
  const warnings: ComfyConversionIssue[] = [];
  const prompt: ComfyConversionResult['prompt'] = {};
  const nodes = Array.isArray(workflow?.nodes) ? workflow.nodes : [];
  const rawLinks = Array.isArray(workflow?.links) ? workflow.links : [];
  if (!nodes.length) {
    return { ok: false, prompt, errors: [issue('empty_workflow', 'O workflow visual não contém nós.')], warnings, sourceFormat: 'visual' };
  }
  if (workflow.definitions && isRecord(workflow.definitions) && Object.keys(workflow.definitions).length) {
    errors.push(issue('subgraph_definitions', 'O workflow contém definições de subgrafos. A conversão automática de subgrafos não é suportada nesta versão.'));
  }

  const links = new Map<number, { from: string; slot: number; to: string; targetSlot: number }>();
  for (const raw of rawLinks) {
    const tuple = Array.isArray(raw)
      ? { id: raw[0], from: raw[1], slot: raw[2], to: raw[3], targetSlot: raw[4] }
      : raw;
    if (!tuple || !Number.isFinite(Number(tuple.id))) continue;
    links.set(Number(tuple.id), { from: String(tuple.from ?? tuple.origin_id), slot: Number(tuple.slot ?? tuple.origin_slot), to: String(tuple.to ?? tuple.target_id), targetSlot: Number(tuple.targetSlot ?? tuple.target_slot) });
  }

  const nodeIds = new Set<string>();
  for (const node of nodes) {
    const id = String(node.id);
    if (nodeIds.has(id)) errors.push(issue('duplicate_node_id', 'O workflow contém IDs de nós duplicados.', node));
    nodeIds.add(id);
    const type = String(node.type || node.class_type || '');
    if (!type) { errors.push(issue('missing_node_type', 'Nó sem tipo identificável.', node)); continue; }
    if (node.mode !== undefined && node.mode !== 0) {
      errors.push(issue('inactive_node_mode', 'O nó está em modo bypass/muted ou desativado. Reative-o no editor antes de converter.', node));
      continue;
    }
    const info = objectInfo[type];
    if (!info) { errors.push(issue('unknown_node', 'O servidor ComfyUI não reconhece este nó. Verifique se o custom node correspondente está instalado e carregado.', node)); continue; }
    if (type.toLowerCase().includes('subgraph') || type.toLowerCase().includes('group')) {
      errors.push(issue('subgraph_node', 'Nó de subgrafo/grupo não pode ser convertido automaticamente.', node)); continue;
    }

    const apiInputs: Record<string, unknown> = {};
    const visualInputs = Array.isArray(node.inputs) ? node.inputs : [];
    const visualByName = new Map(visualInputs.map(input => [input.name, input]));
    const widgetValues = node.widgets_values;
    let widgetIndex = 0;
    const schemas = [info.input?.required || {}, info.input?.optional || {}];
    for (const schema of schemas) {
      for (const [name, definition] of Object.entries(schema)) {
        const config = schemaConfig(definition);
        const visualInput = visualByName.get(name);
        if (visualInput?.link !== undefined && visualInput.link !== null) {
          const link = links.get(Number(visualInput.link));
          if (!link) {
            errors.push(issue('unresolved_link', 'A conexão da entrada não foi encontrada no grafo visual.', node, name));
          } else {
            apiInputs[name] = [link.from, link.slot];
          }
          continue;
        }
        if (config.widget) {
          let value: unknown;
          let hasValue = false;
          if (Array.isArray(widgetValues) && widgetIndex < widgetValues.length) {
            value = widgetValues[widgetIndex++];
            hasValue = true;
          } else if (isRecord(widgetValues) && name in widgetValues) {
            value = widgetValues[name];
            hasValue = true;
          } else if (visualInput && 'value' in visualInput) {
            value = visualInput.value;
            hasValue = true;
          }
          if (hasValue) apiInputs[name] = value;
          else if (config.default !== undefined) apiInputs[name] = config.default;
          else errors.push(issue('missing_widget_value', 'Não foi possível identificar o valor do controle "' + name + '".', node, name));
        } else if (visualInput && 'value' in visualInput) {
          apiInputs[name] = visualInput.value;
        } else if (config.forceInput) {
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
    if (!nodeIds.has(link.from) || !nodeIds.has(link.to)) {
      errors.push(issue('dangling_link', 'A conexão ' + id + ' aponta para um nó inexistente.'));
    }
  }
  return { ok: errors.length === 0 && Object.keys(prompt).length === nodes.length, prompt, errors, warnings, sourceFormat: 'visual' };
}

export function inspectComfyWorkflow(value: unknown): 'api' | 'visual' | 'invalid' {
  if (isComfyApiPrompt(value)) return 'api';
  if (isRecord(value) && Array.isArray(value.nodes) && Array.isArray(value.links)) return 'visual';
  if (isRecord(value) && isRecord(value.prompt)) return isComfyApiPrompt(value.prompt) ? 'api' : 'invalid';
  return 'invalid';
}
