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


function normalizeGraphLink(raw) {
  if (Array.isArray(raw)) return { id: raw[0], from: raw[1], slot: raw[2], to: raw[3], targetSlot: raw[4], type: raw[5] };
  if (isRecord(raw)) return {
    id: raw.id, from: raw.origin_id ?? raw.from, slot: raw.origin_slot ?? raw.slot,
    to: raw.target_id ?? raw.to, targetSlot: raw.target_slot ?? raw.targetSlot, type: raw.type,
  };
  return null;
}

function expandComfySubgraphs(workflow) {
  const definitionsValue = workflow?.definitions?.subgraphs;
  const definitions = Array.isArray(definitionsValue)
    ? definitionsValue
    : isRecord(definitionsValue)
      ? Object.entries(definitionsValue).map(([id, value]) => ({ ...value, id: value?.id || id }))
      : [];
  const definitionsById = new Map(definitions.filter(isRecord).filter(item => typeof item.id === 'string').map(item => [item.id, item]));
  const instances = new Map((Array.isArray(workflow?.subgraphs) ? workflow.subgraphs : [])
    .filter(isRecord).map(item => [String(item.id), String(item.subgraphId || '')]));
  const rootNodes = workflow.nodes;
  const rootLinks = workflow.links.map(normalizeGraphLink).filter(Boolean);
  const subgraphNodes = rootNodes.filter(node => {
    if (!isRecord(node)) return false;
    const type = String(node.type || node.class_type || '');
    return instances.has(String(node.id)) || definitionsById.has(type);
  });
  if (!subgraphNodes.length) {
    if (definitions.length) return { workflow, errors: [issue('unsupported_subgraphs', 'O workflow contém definições de subgrafo sem instâncias identificáveis. Reexporte o arquivo pelo editor ComfyUI para preservar os vínculos entre instâncias e definições.')] };
    return { workflow, errors: [] };
  }
  if (rootLinks.length !== workflow.links.length) return { workflow, errors: [issue('malformed_subgraph_parent_link', 'O workflow contém conexões inválidas ao expandir subgrafos.')] };

  const flattenedNodes = rootNodes.filter(node => !subgraphNodes.includes(node)).map(node => ({
    ...structuredClone(node),
    inputs: Array.isArray(node?.inputs) ? node.inputs.map(input => isRecord(input) ? { ...input, link: null } : input) : node?.inputs,
    outputs: Array.isArray(node?.outputs) ? node.outputs.map(output => isRecord(output) ? { ...output, links: [] } : output) : node?.outputs,
  }));
  const flattenedLinks = [];
  const outputMapByNode = new Map();
  const subgraphIds = new Set(subgraphNodes.map(node => String(node.id)));
  let nextLinkId = Math.max(0, ...rootLinks.map(link => Number(link.id)).filter(Number.isFinite)) + 1;
  const addLink = (from, slot, to, targetSlot, type) => {
    const id = nextLinkId++;
    flattenedLinks.push([id, String(from), Number(slot), String(to), Number(targetSlot), type || '*']);
    const target = flattenedNodes.find(node => String(node.id) === String(to));
    if (target && Array.isArray(target.inputs) && isRecord(target.inputs[targetSlot])) target.inputs[targetSlot].link = id;
    const source = flattenedNodes.find(node => String(node.id) === String(from));
    if (source && Array.isArray(source.outputs) && isRecord(source.outputs[slot])) {
      const current = Array.isArray(source.outputs[slot].links) ? source.outputs[slot].links.filter(value => value !== null) : [];
      source.outputs[slot].links = [...current, id];
    }
  };

  for (const node of subgraphNodes) {
    const instanceId = String(node.id);
    const definitionId = instances.get(instanceId) || String(node.type || node.class_type || '');
    const definition = definitionsById.get(definitionId);
    if (!definition || !Array.isArray(definition.nodes) || !Array.isArray(definition.links) ||
        !Array.isArray(definition.inputs) || !Array.isArray(definition.outputs)) {
      return { workflow, errors: [issue('invalid_subgraph_definition', 'A definição do subgrafo ' + definitionId + ' está incompleta (nodes, links, inputs ou outputs ausentes).', node)] };
    }
    if (definition.nodes.some(inner => {
      if (!isRecord(inner)) return false;
      const innerType = String(inner.type || inner.class_type || '');
      return definitionsById.has(innerType) || (Array.isArray(definition.subgraphs) && definition.subgraphs.some(item => String(item.id) === String(inner.id)));
    })) {
      return { workflow, errors: [issue('nested_subgraph_not_supported', 'Este subgrafo contém outro subgrafo aninhado. A expansão recursiva será habilitada após validar o encadeamento de entradas e saídas entre níveis.', node)] };
    }
    if (Array.isArray(node.proxyWidgets) && node.proxyWidgets.length || Array.isArray(definition.widgets) && definition.widgets.length) {
      return { workflow, errors: [issue('subgraph_proxy_widgets_not_supported', 'Este subgrafo expõe widgets internos (proxyWidgets). A conversão atual aceita entradas e saídas conectadas, mas não altera widgets internos por proxy.', node)] };
    }

    const incoming = new Map();
    for (const link of rootLinks.filter(item => String(item.to) === instanceId)) incoming.set(Number(link.targetSlot), link);
    const prefix = 'sg' + instanceId.replace(/[^a-zA-Z0-9_-]/g, '_') + '__';
    const internalId = value => prefix + String(value);
    const internalNodes = definition.nodes.filter(isRecord).map(inner => {
      const clone = structuredClone(inner);
      clone.id = internalId(inner.id);
      if (Array.isArray(clone.outputs)) clone.outputs = clone.outputs.map(output => isRecord(output) ? { ...output, links: [] } : output);
      if (Array.isArray(clone.inputs)) clone.inputs = clone.inputs.map(input => isRecord(input) ? { ...input, link: null } : input);
      return clone;
    });
    flattenedNodes.push(...internalNodes);
    const internalById = new Map(definition.nodes.filter(isRecord).map(inner => [String(inner.id), internalId(inner.id)]));
    const outputSources = new Map();
    for (const raw of definition.links) {
      const link = normalizeGraphLink(raw);
      if (!link || link.id === undefined || link.from === undefined || link.to === undefined) {
        return { workflow, errors: [issue('malformed_subgraph_link', 'O subgrafo ' + definitionId + ' contém uma conexão inválida.', node)] };
      }
      if (String(link.from) === 'inputs') {
        const outer = incoming.get(Number(link.slot));
        const innerTarget = internalById.get(String(link.to));
        if (!innerTarget) return { workflow, errors: [issue('invalid_subgraph_input_target', 'Uma entrada do subgrafo aponta para um nó interno inexistente.', node)] };
        const targetNode = flattenedNodes.find(item => String(item.id) === innerTarget);
        const targetInput = targetNode?.inputs?.[Number(link.targetSlot)];
        if (!isRecord(targetInput)) return { workflow, errors: [issue('invalid_subgraph_input_slot', 'Uma entrada do subgrafo aponta para um slot interno inexistente.', node)] };
        if (outer) {
          const sourceNode = flattenedNodes.find(item => String(item.id) === String(outer.from));
          if (!sourceNode) return { workflow, errors: [issue('subgraph_input_source_unresolved', 'A origem de uma entrada conectada ao subgrafo não foi encontrada.', node)] };
          addLink(outer.from, outer.slot, innerTarget, link.targetSlot, link.type || outer.type);
        } else {
          const outerInput = Array.isArray(node.inputs) ? node.inputs[Number(link.slot)] : undefined;
          if (isRecord(outerInput) && 'value' in outerInput) targetInput.value = outerInput.value;
          else targetInput.value = null;
        }
      } else if (String(link.to) === 'outputs') {
        outputSources.set(Number(link.targetSlot), { nodeId: internalById.get(String(link.from)), slot: Number(link.slot), type: link.type });
      } else {
        const source = internalById.get(String(link.from));
        const target = internalById.get(String(link.to));
        if (!source || !target) return { workflow, errors: [issue('dangling_subgraph_link', 'Uma conexão interna do subgrafo aponta para um nó inexistente.', node)] };
        addLink(source, link.slot, target, link.targetSlot, link.type);
      }
    }
    outputMapByNode.set(instanceId, outputSources);
  }

  for (const link of rootLinks) {
    const sourceIsSubgraph = subgraphIds.has(String(link.from));
    const targetIsSubgraph = subgraphIds.has(String(link.to));
    if (targetIsSubgraph) continue;
    if (sourceIsSubgraph) {
      const output = outputMapByNode.get(String(link.from))?.get(Number(link.slot));
      if (!output?.nodeId) return { workflow, errors: [issue('unresolved_subgraph_output', 'Uma saída do subgrafo não está conectada a um nó interno.', rootNodes.find(item => String(item?.id) === String(link.from)))] };
      addLink(output.nodeId, output.slot, link.to, link.targetSlot, output.type || link.type);
    } else {
      addLink(link.from, link.slot, link.to, link.targetSlot, link.type);
    }
  }

  const expanded = { ...workflow, nodes: flattenedNodes, links: flattenedLinks };
  delete expanded.subgraphs;
  if (isRecord(expanded.definitions)) {
    expanded.definitions = { ...expanded.definitions };
    delete expanded.definitions.subgraphs;
    if (!Object.keys(expanded.definitions).length) delete expanded.definitions;
  }
  return { workflow: expanded, errors: [] };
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
  if (!Array.isArray(workflow?.nodes) || !Array.isArray(workflow?.links)) {
    return { ok: false, prompt, errors: [issue('invalid_visual_graph', 'O JSON visual precisa conter arrays válidos de nodes e links.')], warnings, sourceFormat: 'visual' };
  }
  const expanded = expandComfySubgraphs(workflow);
  // Keep validating the original graph after a subgraph diagnostic so users receive
  // the complete set of conversion errors instead of an early, partial report.
  errors.push(...expanded.errors);
  workflow = expanded.workflow;
  const nodes = workflow.nodes;
  const rawLinks = workflow.links;
  if (!nodes.length) return { ok: false, prompt, errors: [issue('empty_workflow', 'O workflow visual não contém nós.')], warnings, sourceFormat: 'visual' };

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
