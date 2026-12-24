const issue = (code, message, node, input) => ({
  code, message, ...(node ? { nodeId: String(node.id), nodeType: node.type } : {}), ...(input ? { input } : {}),
});
const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);
const schemaConfig = schema => Array.isArray(schema) && isRecord(schema[1]) ? schema[1] : {};
const schemaType = schema => Array.isArray(schema) ? String(schema[0] || '').toUpperCase() : '';
const isWidgetSchema = (definition, visualInput) => {
  const config = schemaConfig(definition);
  if (config.forceInput === true) return false;
  if (config.widget || visualInput?.widget) return true;
  return Array.isArray(definition?.[0]) || ['INT', 'FLOAT', 'STRING', 'BOOLEAN', 'COMBO'].includes(schemaType(definition));
};

export function isComfyApiPrompt(value) {
  if (!isRecord(value) || !Object.keys(value).length) return false;
  return Object.values(value).every(node => isRecord(node) && typeof node.class_type === 'string' && isRecord(node.inputs));
}

/**
 * Converts a standard ComfyUI frontend graph into the /prompt execution format.
 * This converter is intentionally conservative: unsupported constructs are
 * reported rather than silently discarded.
 */
export function convertComfyVisualWorkflow(workflow, objectInfo = {}, options = {}) {
  const errors = [];
  const warnings = [];
  const prompt = {};
  const nodes = Array.isArray(workflow?.nodes) ? workflow.nodes : [];
  const rawLinks = Array.isArray(workflow?.links) ? workflow.links : [];
  if (!Array.isArray(workflow?.nodes) || !Array.isArray(workflow?.links)) {
    return { ok: false, prompt, errors: [issue('invalid_visual_graph', 'O JSON visual precisa conter arrays válidos de nodes e links.')], warnings, sourceFormat: 'visual' };
  }
  if (!nodes.length) return { ok: false, prompt, errors: [issue('empty_workflow', 'O workflow visual não contém nós.')], warnings, sourceFormat: 'visual' };

  const subgraphs = workflow.definitions?.subgraphs;
  const hasSubgraphDefinitions = (Array.isArray(subgraphs) && subgraphs.length > 0) || (isRecord(subgraphs) && Object.keys(subgraphs).length > 0);
  const hasSubgraphInstances = Array.isArray(workflow.subgraphs) && workflow.subgraphs.length > 0;
  if (hasSubgraphDefinitions || hasSubgraphInstances) {
    errors.push(issue('unsupported_subgraphs', 'O workflow contém subgrafos reutilizáveis. Esta versão ainda não os expande recursivamente para o formato /prompt; abra o subgrafo no editor ComfyUI e exporte uma versão achatada antes de executar.'));
  }

  const links = new Map();
  for (const raw of rawLinks) {
    const tuple = Array.isArray(raw)
      ? { id: raw[0], from: raw[1], slot: raw[2], to: raw[3], targetSlot: raw[4] }
      : raw;
    if (!tuple || tuple.id === undefined || tuple.id === null || tuple.id === '' || !Number.isFinite(Number(tuple.id))) {
      errors.push(issue('malformed_link', 'Uma conexão do workflow possui formato inválido e não pode ser convertida.'));
      continue;
    }
    const id = Number(tuple.id);
    if (links.has(id)) {
      errors.push(issue('duplicate_link_id', 'O workflow contém IDs de conexão duplicados.'));
      continue;
    }
    const from = tuple.from ?? tuple.origin_id;
    const rawSlot = tuple.slot ?? tuple.origin_slot;
    const slot = Number(rawSlot);
    const to = tuple.to ?? tuple.target_id;
    const rawTargetSlot = tuple.targetSlot ?? tuple.target_slot;
    const targetSlot = Number(rawTargetSlot);
    if (from === undefined || from === null || to === undefined || to === null || rawSlot === undefined || rawSlot === null || rawTargetSlot === undefined || rawTargetSlot === null || !Number.isInteger(slot) || slot < 0 || !Number.isInteger(targetSlot) || targetSlot < 0) {
      errors.push(issue('malformed_link', 'A conexão ' + id + ' não identifica nós e slots de origem/destino válidos.'));
      continue;
    }
    links.set(id, { from: String(from), slot, to: String(to), targetSlot });
  }

  const nodeIds = new Set();
  for (const node of nodes) {
    if (!isRecord(node)) {
      errors.push(issue('malformed_node', 'O workflow contém um item de nó que não é um objeto JSON válido.'));
      continue;
    }
    if (node.id === undefined || node.id === null || node.id === '') {
      errors.push(issue('missing_node_id', 'Um nó do workflow não possui ID válido.', node));
      continue;
    }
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
    if (type.toLowerCase().includes('subgraph')) {
      errors.push(issue('subgraph_node', 'Nó de subgrafo/grupo não pode ser convertido automaticamente.', node)); continue;
    }

    const apiInputs = {};
    const rawVisualInputs = Array.isArray(node.inputs) ? node.inputs : [];
    if (rawVisualInputs.some(input => !isRecord(input) || typeof input.name !== 'string' || !input.name)) {
      errors.push(issue('malformed_node_input', 'O nó contém uma entrada visual sem nome ou em formato inválido.', node));
    }
    const visualInputs = rawVisualInputs.filter(input => isRecord(input) && typeof input.name === 'string' && input.name);
    const visualNames = new Set();
    for (const input of visualInputs) {
      if (visualNames.has(input.name)) errors.push(issue('duplicate_visual_input', 'O nó possui entradas visuais com nomes duplicados.', node, input.name));
      visualNames.add(input.name);
      if (input.link !== undefined && input.link !== null && (input.link === '' || !Number.isFinite(Number(input.link)))) {
        errors.push(issue('malformed_input_link', 'A entrada visual possui um ID de conexão inválido.', node, input.name));
      }
    }
    const visualByName = new Map(visualInputs.map(input => [input.name, input]));
    const visualInputIndexes = new Map(rawVisualInputs.map((input, index) => [input?.name, index]).filter(([name]) => typeof name === 'string'));
    const widgetValues = node.widgets_values;
    // ComfyUI serializes widgets_values in frontend widget order, which may differ
    // from object_info's required/optional schema order (especially custom nodes).
    const widgetMetadata = Array.isArray(node.widgets) ? node.widgets : [];
    const widgetIndexes = new Map();
    widgetMetadata.forEach((widget, index) => {
      if (isRecord(widget) && typeof widget.name === 'string' && widget.name && !widgetIndexes.has(widget.name)) {
        widgetIndexes.set(widget.name, index);
      }
    });
    const consumedWidgetIndexes = new Set();
    let fallbackWidgetIndex = 0;
    const schemas = [info.input?.required || {}, info.input?.optional || {}];
    for (let schemaIndex = 0; schemaIndex < schemas.length; schemaIndex++) {
      const schema = schemas[schemaIndex];
      for (const [name, definition] of Object.entries(schema)) {
        const config = schemaConfig(definition);
        const visualInput = visualByName.get(name);
        let widgetValue;
        let hasWidgetValue = false;
        const isWidget = isWidgetSchema(definition, visualInput);
        if (isWidget) {
          if (Array.isArray(widgetValues) && widgetIndexes.has(name)) {
            const index = widgetIndexes.get(name);
            if (index < widgetValues.length) {
              widgetValue = widgetValues[index];
              consumedWidgetIndexes.add(index);
              hasWidgetValue = true;
            }
          } else if (Array.isArray(widgetValues) && widgetMetadata.length === 0 && fallbackWidgetIndex < widgetValues.length) {
            widgetValue = widgetValues[fallbackWidgetIndex];
            consumedWidgetIndexes.add(fallbackWidgetIndex++);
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
          else if (link.targetSlot !== visualInputIndexes.get(name)) errors.push(issue('link_target_slot_mismatch', 'A conexão aponta para outro slot de entrada neste nó.', node, name));
          else apiInputs[name] = [link.from, link.slot];
          continue;
        }
        if (isWidget) {
          if (hasWidgetValue) apiInputs[name] = widgetValue;
          else if (visualInput && 'value' in visualInput) apiInputs[name] = visualInput.value;
          else if (config.default !== undefined) apiInputs[name] = config.default;
          else errors.push(issue('missing_widget_value', 'Não foi possível identificar o valor do controle "' + name + '".', node, name));
          const comboOptions = Array.isArray(definition?.[0]) ? definition[0] : Array.isArray(config.options) ? config.options : null;
          const explicitlyMapped = options.allowComboInputs instanceof Set
            ? options.allowComboInputs.has(id + '.' + name)
            : Array.isArray(options.allowComboInputs) && options.allowComboInputs.includes(id + '.' + name);
          if (comboOptions && name in apiInputs && !comboOptions.some(option => Object.is(option, apiInputs[name])) && !explicitlyMapped) {
            errors.push(issue('invalid_combo_value', 'O valor selecionado para "' + name + '" não existe nas opções retornadas por /object_info. Para mídia que será enviada nesta execução, informe um mapeamento explícito.', node, name));
          }
        } else if (visualInput && 'value' in visualInput) {
          apiInputs[name] = visualInput.value;
        } else if (schemaIndex === 0) {
          errors.push(issue('missing_required_input', 'A entrada obrigatória "' + name + '" não possui conexão nem valor.', node, name));
        }
      }
    }
    if (Array.isArray(widgetValues)) {
      const hasUnmappedValues = widgetMetadata.length
        ? widgetValues.some((_, index) => !consumedWidgetIndexes.has(index) && widgetMetadata[index]?.name)
        : fallbackWidgetIndex < widgetValues.length;
      if (hasUnmappedValues) {
        errors.push(issue('unmapped_dynamic_widgets', 'Há valores de widgets dinâmicos/customizados sem entrada correspondente no /object_info. A conversão foi bloqueada para evitar executar parâmetros incorretos.', node));
      }
    }
    prompt[id] = { class_type: type, inputs: apiInputs };
  }

  const nodesById = new Map(nodes.filter(isRecord).filter(node => node.id !== undefined && node.id !== null && node.id !== '').map(node => [String(node.id), node]));
  for (const [id, link] of links) {
    const source = nodesById.get(link.from);
    const target = nodesById.get(link.to);
    if (!source || !target) {
      errors.push(issue('dangling_link', 'A conexão ' + id + ' aponta para um nó inexistente.'));
      continue;
    }
    if (Array.isArray(source.outputs) && link.slot >= source.outputs.length) {
      errors.push(issue('invalid_source_slot', 'A conexão ' + id + ' aponta para uma saída inexistente no nó de origem.', source));
    }
    const targetInput = Array.isArray(target.inputs) ? target.inputs[link.targetSlot] : undefined;
    if (!isRecord(targetInput)) {
      errors.push(issue('invalid_target_slot', 'A conexão ' + id + ' aponta para uma entrada inexistente no nó de destino.', target));
    } else if (Number(targetInput.link) !== id) {
      errors.push(issue('link_target_mismatch', 'O slot de destino não referencia o mesmo ID de conexão do grafo.', target, targetInput.name));
    }
    const sourceOutput = Array.isArray(source.outputs) ? source.outputs[link.slot] : undefined;
    const sourceType = objectInfo[String(source.type || source.class_type || '')]?.output?.[link.slot];
    const targetType = (() => {
      const targetInfo = objectInfo[String(target.type || target.class_type || '')];
      const targetName = isRecord(targetInput) ? targetInput.name : undefined;
      const definition = targetName === undefined ? undefined : (targetInfo?.input?.required?.[targetName] ?? targetInfo?.input?.optional?.[targetName]);
      return Array.isArray(definition) ? definition[0] : undefined;
    })();
    const socketType = value => typeof value === 'string' ? value.toUpperCase() : '';
    const fromType = socketType(sourceType);
    const toType = socketType(targetType);
    const compatible = !fromType || !toType || fromType === toType ||
      ['*', 'ANY'].includes(fromType) || ['*', 'ANY'].includes(toType);
    if (!compatible) {
      errors.push(issue('link_type_mismatch', 'A conexão ' + id + ' liga uma saída do tipo ' + fromType + ' a uma entrada do tipo ' + toType + '.', target, isRecord(targetInput) ? targetInput.name : undefined));
    }
    if (Array.isArray(sourceOutput?.links) && !sourceOutput.links.map(Number).includes(id)) {
      errors.push(issue('link_source_mismatch', 'A saída de origem não referencia o ID de conexão declarado no grafo.', source));
    }
  }
  return { ok: errors.length === 0 && Object.keys(prompt).length === nodes.length, prompt, errors, warnings, sourceFormat: 'visual' };
}

export function inspectComfyWorkflow(value) {
  if (isComfyApiPrompt(value)) return 'api';
  if (isRecord(value) && Array.isArray(value.nodes) && Array.isArray(value.links)) return 'visual';
  if (isRecord(value) && isRecord(value.prompt)) return isComfyApiPrompt(value.prompt) ? 'api' : 'invalid';
  return 'invalid';
}
