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
      ? Object.entries(definitionsValue).map(([id, value]) => ({ ...value, id: value?.id ?? id }))
      : [];
  const definitionsById = new Map(definitions.filter(isRecord)
    .filter(item => item.id !== undefined && item.id !== null)
    .map(item => [String(item.id), item]));
  const rawInstances = Array.isArray(workflow?.subgraphs)
    ? workflow.subgraphs
    : isRecord(workflow?.subgraphs)
      ? Object.entries(workflow.subgraphs).map(([id, value]) => ({ ...value, id: value?.id ?? id }))
      : [];
  const rootInstances = new Map(rawInstances.filter(isRecord).filter(item => item.id !== undefined && item.id !== null)
    .map(item => [String(item.id), String(item.subgraphId ?? item.subgraph_id ?? item.type ?? '')]));
  const errors = [];
  const maxDepth = 64;
  const maxExpandedNodes = 50000;
  let expandedNodeCount = 0;

  const getDefinitionId = (node, instances) =>
    instances.get(String(node.id)) ||
    String(node.subgraphId ?? node.subgraph_id ?? node.properties?.subgraphId ?? (node.type || node.class_type || ''));
  const isSubgraphNode = (node, instances) =>
    isRecord(node) && (instances.has(String(node.id)) ||
      definitionsById.has(String(node.subgraphId ?? node.subgraph_id ?? node.properties?.subgraphId ?? (node.type || node.class_type || ''))));
  const normalizeLinks = (links, owner) => {
    if (!Array.isArray(links)) {
      errors.push(issue('invalid_subgraph_links', 'A definição de subgrafo não possui uma lista válida de conexões.', owner));
      return [];
    }
    const normalized = links.map(normalizeGraphLink);
    if (normalized.some(link => !link || link.id === undefined || link.from === undefined || link.to === undefined ||
        !Number.isInteger(Number(link.slot)) || Number(link.slot) < 0 ||
        !Number.isInteger(Number(link.targetSlot)) || Number(link.targetSlot) < 0)) {
      errors.push(issue('malformed_subgraph_link', 'Uma definição de subgrafo contém uma conexão inválida.', owner));
      return [];
    }
    const ids = new Set();
    for (const link of normalized) {
      const id = String(link.id);
      if (ids.has(id)) errors.push(issue('duplicate_subgraph_link_id', 'Uma definição de subgrafo contém IDs de conexão duplicados.', owner));
      ids.add(id);
    }
    return normalized;
  };
  const rebuildExpandedLinks = (expandedNodes, expandedLinks, owner) => {
    const byId = new Map(expandedNodes.map(node => [String(node.id), node]));
    for (const node of expandedNodes) {
      if (Array.isArray(node.inputs)) for (const input of node.inputs) if (isRecord(input)) input.link = null;
      if (Array.isArray(node.outputs)) for (const output of node.outputs) if (isRecord(output)) output.links = [];
    }
    const rebuilt = [];
    for (const raw of expandedLinks) {
      const link = normalizeGraphLink(raw);
      const source = byId.get(String(link?.from));
      const target = byId.get(String(link?.to));
      if (!link || !source || !target || !isRecord(source.outputs?.[Number(link.slot)]) || !isRecord(target.inputs?.[Number(link.targetSlot)])) {
        errors.push(issue('subgraph_link_endpoint_missing', 'Uma conexão expandida aponta para um nó ou slot inexistente.', owner));
        continue;
      }
      const id = rebuilt.length + 1;
      rebuilt.push(makeLink(id, link.from, link.slot, link.to, link.targetSlot, link.type));
      target.inputs[Number(link.targetSlot)].link = id;
      source.outputs[Number(link.slot)].links.push(id);
    }
    return rebuilt;
  };
  const cloneNode = (node, id) => {
    const clone = structuredClone(node);
    clone.id = id;
    if (Array.isArray(clone.outputs)) clone.outputs = clone.outputs.map(output => isRecord(output) ? { ...output, links: [] } : output);
    if (Array.isArray(clone.inputs)) clone.inputs = clone.inputs.map(input => isRecord(input) ? { ...input, link: null } : input);
    return clone;
  };
  const makeLink = (id, from, slot, to, targetSlot, type) =>
    [id, String(from), Number(slot), String(to), Number(targetSlot), type || '*'];
const parseProxyWidgetMappings = raw => {
  if (Array.isArray(raw)) return { mappings: raw, malformed: false };
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? { mappings: parsed, malformed: false }
        : { mappings: [], malformed: true };
    } catch {
      return { mappings: [], malformed: true };
    }
  }
  return { mappings: [], malformed: raw !== undefined && raw !== null };
};
const normalizeProxyWidgetMapping = mapping => {
  if (Array.isArray(mapping) && mapping.length >= 2 &&
      mapping[0] !== undefined && mapping[1] !== undefined) {
    return { nodeId: String(mapping[0]), widgetName: String(mapping[1]) };
  }
  if (isRecord(mapping)) {
    const nodeId = mapping.nodeId ?? mapping.node_id ?? mapping.id;
    const widgetName = mapping.widgetName ?? mapping.widget_name ?? mapping.name;
    if (nodeId !== undefined && widgetName !== undefined) {
      return { nodeId: String(nodeId), widgetName: String(widgetName) };
    }
  }
  return null;
};


  function expandDefinition(instance, definitionId, path, stack, depth) {
    if (depth > maxDepth) {
      errors.push(issue('subgraph_depth_limit', 'A hierarquia de subgrafos excede o limite de profundidade seguro (' + maxDepth + ').', instance));
      return null;
    }
    if (stack.includes(definitionId)) {
      errors.push(issue('recursive_subgraph_reference', 'Foi detectada uma referência circular entre definições de subgrafos: ' + [...stack, definitionId].join(' → ') + '.', instance));
      return null;
    }
    const definition = definitionsById.get(definitionId);
    if (!definition || !Array.isArray(definition.nodes) ||
        (definition.links !== undefined && !Array.isArray(definition.links)) ||
        (definition.inputs !== undefined && !Array.isArray(definition.inputs)) ||
        (definition.outputs !== undefined && !Array.isArray(definition.outputs))) {
      errors.push(issue('invalid_subgraph_definition', 'A definição do subgrafo ' + definitionId + ' está incompleta ou contém arrays inválidos (nodes, links, inputs ou outputs).', instance));
      return null;
    }
    // Current SerialisableGraph documents omit empty optional collections. Clone
    // definition nodes before applying instance values so the saved source JSON
    // remains untouched by the execution-only expansion.
    const localNodes = definition.nodes.filter(isRecord).map(node => structuredClone(node));
    if (localNodes.length !== definition.nodes.length) {
      errors.push(issue('malformed_subgraph_node', 'A definição contém nós internos inválidos.', instance));
      return null;
    }
    const localLinks = normalizeLinks(definition.links ?? [], instance);
    const inputBoundaryIds = new Set(['inputs', String(definition.inputNode?.id ?? -10)]);
    const outputBoundaryIds = new Set(['outputs', String(definition.outputNode?.id ?? -20)]);
    const exposedWidgets = Array.isArray(definition.widgets) ? definition.widgets : [];
    const rawProxyWidgets = instance?.properties?.proxyWidgets ?? instance?.proxyWidgets;
    const parsedProxyWidgets = parseProxyWidgetMappings(rawProxyWidgets);
    const proxyWidgets = parsedProxyWidgets.mappings;
    if (parsedProxyWidgets.malformed) {
      errors.push(issue('invalid_subgraph_proxy_widget', 'O campo proxyWidgets não contém uma lista válida de mapeamentos.', instance));
    }
    if (exposedWidgets.length && !proxyWidgets.length) {
      errors.push(issue('subgraph_proxy_widget_mapping_missing', 'A definição expõe widgets, mas a instância não contém proxyWidgets para mapear seus valores.', instance));
    }
    const seenProxyTargets = new Set();
    for (let index = 0; index < proxyWidgets.length; index++) {
      const mapping = normalizeProxyWidgetMapping(proxyWidgets[index]);
      if (!mapping) {
        errors.push(issue('invalid_subgraph_proxy_widget', 'O mapeamento proxyWidgets possui uma entrada inválida.', instance));
        continue;
      }
      const { nodeId: sourceNodeId, widgetName } = mapping;
      const targetKey = sourceNodeId + ':' + widgetName;
      if (seenProxyTargets.has(targetKey)) {
        errors.push(issue('duplicate_subgraph_proxy_widget', 'O mesmo widget interno aparece mais de uma vez em proxyWidgets.', instance));
        continue;
      }
      seenProxyTargets.add(targetKey);
      const targetNode = localNodes.find(node => String(node.id) === sourceNodeId);
      // ComfyUI serializes instance widget values in proxyWidgets order. Do not
      // derive this index from definition.widgets: older exports may reorder or
      // omit that descriptive metadata while retaining the authoritative pairs.
      const value = Array.isArray(instance.widgets_values) ? instance.widgets_values[index] : undefined;
      if (!targetNode || value === undefined) {
        errors.push(issue('unresolved_subgraph_proxy_widget', 'Não foi possível localizar o widget interno "' + widgetName + '" ou seu valor exposto na posição ' + index + '.', instance));
        continue;
      }
      const targetDefinition = definitionsById.get(String(targetNode.type || targetNode.class_type || ''));
      if (targetDefinition) {
        const nestedWidgets = Array.isArray(targetDefinition.widgets) ? targetDefinition.widgets : [];
        const nestedMappings = parseProxyWidgetMappings(targetNode?.properties?.proxyWidgets ?? targetNode?.proxyWidgets).mappings;
        // For nested instances, widgets_values follows that instance's proxyWidgets
        // order. Use descriptive definition metadata only as a fallback.
        let nestedWidgetIndex = nestedMappings.findIndex(item => normalizeProxyWidgetMapping(item)?.widgetName === widgetName);
        if (nestedWidgetIndex < 0) {
          nestedWidgetIndex = nestedWidgets.findIndex(item => String(item?.name) === widgetName);
        }
        if (nestedWidgetIndex < 0) {
          errors.push(issue('unresolved_subgraph_proxy_widget', 'O subgrafo interno não expõe o widget "' + widgetName + '".', instance));
          continue;
        }
        if (!Array.isArray(targetNode.widgets_values)) targetNode.widgets_values = [];
        targetNode.widgets_values[nestedWidgetIndex] = value;
      } else {
        // Store by semantic input name. The API converter resolves this against
        // object_info, avoiding dependence on frontend widget-array ordering.
        targetNode.__comfyProxyWidgetValues = {
          ...(targetNode.__comfyProxyWidgetValues || {}),
          [widgetName]: value,
        };
      }
    }
    const childNodes = localNodes.filter(node => isSubgraphNode(node, new Map()));
    const childResults = new Map();
    const childIds = new Set(childNodes.map(node => String(node.id)));
    const nextStack = [...stack, definitionId];
    for (const child of childNodes) {
      const childDefinitionId = getDefinitionId(child, new Map());
      const childPath = path + '__' + String(child.id).replace(/[^a-zA-Z0-9_-]/g, '_');
      const result = expandDefinition(child, childDefinitionId, childPath, nextStack, depth + 1);
      if (!result) return null;
      childResults.set(String(child.id), result);
    }

    const normalNodes = localNodes.filter(node => !childIds.has(String(node.id)));
    const idMap = new Map(normalNodes.map(node => [String(node.id), path + '__' + String(node.id)]));
    const nodes = normalNodes.map(node => cloneNode(node, idMap.get(String(node.id))));
    const nodesById = new Map(nodes.map(node => [String(node.id), node]));
    const links = [];
    const inputTargets = new Map();
    const outputSources = new Map();
    let nextLinkId = 1;
    const addLink = (from, slot, to, targetSlot, type) => {
      const source = nodesById.get(String(from));
      const target = nodesById.get(String(to));
      if (!source || !target) {
        errors.push(issue('subgraph_link_endpoint_missing', 'Uma conexão expandida aponta para um nó ou slot inexistente.', instance));
        return;
      }
      if (!Number.isInteger(Number(slot)) || !Number.isInteger(Number(targetSlot)) ||
          !Array.isArray(source.outputs) || !isRecord(source.outputs[Number(slot)]) ||
          !Array.isArray(target.inputs) || !isRecord(target.inputs[Number(targetSlot)])) {
        errors.push(issue('subgraph_link_slot_missing', 'Uma conexão expandida aponta para um slot inexistente.', instance));
        return;
      }
      const id = nextLinkId++;
      links.push(makeLink(id, from, slot, to, targetSlot, type));
      target.inputs[Number(targetSlot)].link = id;
      source.outputs[Number(slot)].links.push(id);
    };
    const addInputTarget = (slot, target, targetSlot, type) => {
      const key = Number(slot);
      const list = inputTargets.get(key) || [];
      list.push({ nodeId: String(target), slot: Number(targetSlot), type });
      inputTargets.set(key, list);
    };
    const resolveSource = (nodeId, slot) => {
      const child = childResults.get(String(nodeId));
      if (child) return child.outputSources.get(Number(slot)) || null;
      const mapped = idMap.get(String(nodeId));
      return mapped ? { nodeId: mapped, slot: Number(slot), type: undefined } : null;
    };

    for (const childResult of childResults.values()) {
      nodes.push(...childResult.nodes);
      links.push(...childResult.links);
      for (const childNode of childResult.nodes) nodesById.set(String(childNode.id), childNode);
      nextLinkId = Math.max(nextLinkId, ...childResult.links.map(link => Number(link[0]) + 1), 1);
    }

    // Every nested instance receives values/connections through its own exposed input slots.
    for (const child of childNodes) {
      const childResult = childResults.get(String(child.id));
      const incoming = localLinks.filter(link => String(link.to) === String(child.id));
      const connectedSlots = new Set(incoming.map(link => Number(link.targetSlot)));
      for (const [slot, targets] of childResult.inputTargets) {
        if (connectedSlots.has(slot)) continue;
        const input = Array.isArray(child.inputs) ? child.inputs[slot] : undefined;
        for (const target of targets) {
          const targetNode = nodesById.get(target.nodeId);
          const targetInput = targetNode?.inputs?.[target.slot];
          if (!isRecord(targetInput)) {
            errors.push(issue('subgraph_input_slot_missing', 'Uma entrada exposta do subgrafo aponta para um slot interno inexistente.', child));
            continue;
          }
          if (isRecord(input) && 'value' in input) targetInput.value = input.value;
          else targetInput.value = null;
        }
      }
    }

    for (const link of localLinks) {
      const fromVirtualInput = inputBoundaryIds.has(String(link.from));
      const toVirtualOutput = outputBoundaryIds.has(String(link.to));
      const sourceIsChild = childIds.has(String(link.from));
      const targetIsChild = childIds.has(String(link.to));

      if (fromVirtualInput) {
        if (toVirtualOutput) {
          outputSources.set(Number(link.targetSlot), { inputSlot: Number(link.slot), type: link.type });
        } else if (targetIsChild) {
          const childResult = childResults.get(String(link.to));
          const targets = childResult.inputTargets.get(Number(link.targetSlot)) || [];
          for (const target of targets) addInputTarget(link.slot, target.nodeId, target.slot, target.type || link.type);
        } else {
          const target = idMap.get(String(link.to));
          if (!target) errors.push(issue('invalid_subgraph_input_target', 'Uma entrada do subgrafo aponta para um nó interno inexistente.', instance));
          else addInputTarget(link.slot, target, link.targetSlot, link.type);
        }
        continue;
      }

      const source = resolveSource(link.from, link.slot);
      if (!source) {
        errors.push(issue('invalid_subgraph_output_source', 'Uma conexão usa uma saída de subgrafo que não pôde ser resolvida.', instance));
        continue;
      }
      if (toVirtualOutput) {
        outputSources.set(Number(link.targetSlot), source);
      } else if (targetIsChild) {
        const childResult = childResults.get(String(link.to));
        const targets = childResult.inputTargets.get(Number(link.targetSlot)) || [];
        for (const target of targets) {
          if (source.inputSlot !== undefined) addInputTarget(source.inputSlot, target.nodeId, target.slot, target.type || source.type || link.type);
          else addLink(source.nodeId, source.slot, target.nodeId, target.slot, target.type || source.type || link.type);
        }
      } else {
        const target = idMap.get(String(link.to));
        if (!target) errors.push(issue('invalid_subgraph_link_target', 'Uma conexão aponta para um destino interno inexistente.', instance));
        else if (source.inputSlot !== undefined) addInputTarget(source.inputSlot, target, link.targetSlot, source.type || link.type);
        else addLink(source.nodeId, source.slot, target, link.targetSlot, source.type || link.type);
      }
    }

    expandedNodeCount += nodes.length;
    if (expandedNodeCount > maxExpandedNodes) {
      errors.push(issue('subgraph_node_limit', 'A expansão excedeu o limite de ' + maxExpandedNodes + ' nós para evitar consumo excessivo de memória.', instance));
      return null;
    }

    const rebuiltLinks = rebuildExpandedLinks(nodes, links, instance);
    return { nodes, links: rebuiltLinks, inputTargets, outputSources };
  }

  const rootLinks = normalizeLinks(workflow.links ?? [], null);
  if (errors.length) return { workflow, errors };
  const rootNodes = workflow.nodes.filter(isRecord);
  const subgraphNodes = rootNodes.filter(node => isSubgraphNode(node, rootInstances));
  if (!subgraphNodes.length) {
    if (definitions.length) return { workflow, errors: [issue('unsupported_subgraphs', 'O workflow contém definições de subgrafo sem instâncias identificáveis. Reexporte o arquivo pelo editor ComfyUI para preservar os vínculos entre instâncias e definições.')] };
    return { workflow, errors: [] };
  }
  if (rootNodes.length !== workflow.nodes.length) return { workflow, errors: [issue('malformed_subgraph_parent_node', 'O workflow principal contém nós inválidos.')] };

  const childResults = new Map();
  const childIds = new Set(subgraphNodes.map(node => String(node.id)));
  const normalNodes = rootNodes.filter(node => !childIds.has(String(node.id)));
  const idMap = new Map(normalNodes.map(node => [String(node.id), String(node.id)]));
  const nodes = normalNodes.map(node => cloneNode(node, String(node.id)));
  const nodesById = new Map(nodes.map(node => [String(node.id), node]));
  const links = [];
  let nextLinkId = Math.max(0, ...rootLinks.map(link => Number(link.id)).filter(Number.isFinite)) + 1;
  const addRootLink = (from, slot, to, targetSlot, type) => {
    const source = nodesById.get(String(from));
    const target = nodesById.get(String(to));
    if (!source || !target || !Array.isArray(source.outputs) || !isRecord(source.outputs[Number(slot)]) ||
        !Array.isArray(target.inputs) || !isRecord(target.inputs[Number(targetSlot)])) {
      errors.push(issue('subgraph_link_endpoint_missing', 'Uma conexão do workflow expandido aponta para um nó ou slot inexistente.'));
      return;
    }
    const id = nextLinkId++;
    links.push(makeLink(id, from, slot, to, targetSlot, type));
    target.inputs[Number(targetSlot)].link = id;
    source.outputs[Number(slot)].links.push(id);
  };
  // Resolve a root-level subgraph output through any number of sibling
  // passthrough instances until a concrete node output (or literal input) is found.
  const resolveRootOutput = (nodeId, slot, visited = new Set()) => {
    const key = String(nodeId) + ':' + Number(slot);
    if (visited.has(key)) return { error: 'recursive_passthrough_chain' };
    if (visited.size >= 256) return { error: 'passthrough_chain_depth_limit' };
    const nextVisited = new Set(visited);
    nextVisited.add(key);
    if (!childIds.has(String(nodeId))) {
      return { source: { nodeId: String(nodeId), slot: Number(slot), type: undefined } };
    }
    const childResult = childResults.get(String(nodeId));
    const output = childResult?.outputSources.get(Number(slot));
    if (!output) return { error: 'unresolved_subgraph_output' };
    if (output.inputSlot === undefined) return { source: output };
    const incoming = rootLinks.find(candidate =>
      String(candidate.to) === String(nodeId) && Number(candidate.targetSlot) === Number(output.inputSlot));
    if (!incoming) {
      const instance = subgraphNodes.find(item => String(item.id) === String(nodeId));
      const input = instance?.inputs?.[Number(output.inputSlot)];
      if (isRecord(input) && Object.prototype.hasOwnProperty.call(input, 'value')) {
        return { literal: input.value };
      }
      return { error: 'unresolved_subgraph_passthrough_input' };
    }
    return resolveRootOutput(incoming.from, incoming.slot, nextVisited);
  };

  for (const node of subgraphNodes) {
    const definitionId = getDefinitionId(node, rootInstances);
    const result = expandDefinition(node, definitionId, 'sg' + String(node.id).replace(/[^a-zA-Z0-9_-]/g, '_'), [], 1);
    if (!result) continue;
    childResults.set(String(node.id), result);
    nodes.push(...result.nodes);
    for (const childNode of result.nodes) nodesById.set(String(childNode.id), childNode);
    links.push(...result.links);
    nextLinkId = Math.max(nextLinkId, ...result.links.map(link => Number(link[0]) + 1), 1);
  }
  if (errors.length) return { workflow, errors };

  for (const node of subgraphNodes) {
    const result = childResults.get(String(node.id));
    const incoming = rootLinks.filter(link => String(link.to) === String(node.id));
    const connectedSlots = new Set(incoming.map(link => Number(link.targetSlot)));
    for (const [slot, targets] of result.inputTargets) {
      if (connectedSlots.has(slot)) continue;
      const input = Array.isArray(node.inputs) ? node.inputs[slot] : undefined;
      for (const target of targets) {
        const targetInput = nodesById.get(target.nodeId)?.inputs?.[target.slot];
        if (!isRecord(targetInput)) errors.push(issue('subgraph_input_slot_missing', 'Uma entrada exposta aponta para um slot interno inexistente.', node));
        else if (isRecord(input) && 'value' in input) targetInput.value = input.value;
        else targetInput.value = null;
      }
    }
  }
  for (const link of rootLinks) {
    const sourceIsChild = childIds.has(String(link.from));
    const targetIsChild = childIds.has(String(link.to));
    if (targetIsChild) {
      const targets = childResults.get(String(link.to))?.inputTargets.get(Number(link.targetSlot)) || [];
      const resolved = resolveRootOutput(link.from, link.slot);
      if (resolved.error) {
        errors.push(issue(resolved.error, 'Não foi possível resolver a origem da conexão após atravessar os passthroughs entre subgrafos irmãos.'));
        continue;
      }
      if (resolved.literal !== undefined) {
        for (const target of targets) {
          const targetInput = nodesById.get(target.nodeId)?.inputs?.[target.slot];
          if (isRecord(targetInput)) targetInput.value = resolved.literal;
          else errors.push(issue('subgraph_input_slot_missing', 'Uma entrada propagada aponta para um slot interno inexistente.'));
        }
      } else {
        for (const target of targets) {
          addRootLink(resolved.source.nodeId, resolved.source.slot, target.nodeId, target.slot,
            target.type || resolved.source.type || link.type);
        }
      }
    } else if (sourceIsChild) {
      const resolved = resolveRootOutput(link.from, link.slot);
      if (resolved.error) {
        errors.push(issue(resolved.error, 'Não foi possível resolver a saída após atravessar os passthroughs entre subgrafos irmãos.'));
      } else if (resolved.literal !== undefined) {
        errors.push(issue('literal_subgraph_output_connection', 'Uma saída exposta está ligada diretamente a um valor literal; o ComfyUI exige uma saída de nó para esta conexão.'));
      } else {
        addRootLink(resolved.source.nodeId, resolved.source.slot, link.to, link.targetSlot,
          resolved.source.type || link.type);
      }
    } else {
      addRootLink(link.from, link.slot, link.to, link.targetSlot, link.type);
    }
  }
  if (errors.length) return { workflow, errors };

  const rebuiltRootLinks = rebuildExpandedLinks(nodes, links, null);
  if (errors.length) return { workflow, errors };
  const expanded = { ...workflow, nodes, links: rebuiltRootLinks };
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
  if (!Array.isArray(workflow?.nodes) ||
      (workflow.links !== undefined && !Array.isArray(workflow.links))) {
    return { ok: false, prompt, errors: [issue('invalid_visual_graph', 'O JSON visual precisa conter um array válido de nodes e links quando links estiver presente.')], warnings, sourceFormat: 'visual' };
  }
  const expanded = expandComfySubgraphs(workflow);
  // Keep validating the original graph after a subgraph diagnostic so users receive
  // the complete set of conversion errors instead of an early, partial report.
  errors.push(...expanded.errors);
  workflow = expanded.workflow;
  const nodes = workflow.nodes;
  const rawLinks = workflow.links ?? [];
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
    const namedWidgetValues = isRecord(node.widgets_values_named) ? node.widgets_values_named : null;
    // Current graph-document exports may carry named widget values; legacy
    // workflows continue to use positional widgets_values arrays. Named values
    // take precedence because they do not depend on frontend widget ordering.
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
          if (isRecord(node.__comfyProxyWidgetValues) && Object.prototype.hasOwnProperty.call(node.__comfyProxyWidgetValues, name)) {
            widgetValue = node.__comfyProxyWidgetValues[name];
            hasWidgetValue = true;
            // The promoted value replaces the serialized default at this widget
            // position. Count it as consumed even when the original export omitted
            // per-node widget metadata and the converter must use schema order.
            if (widgetIndexes.has(name)) consumedWidgetIndexes.add(widgetIndexes.get(name));
            else fallbackWidgetIndex++;
          } else if (namedWidgetValues && Object.prototype.hasOwnProperty.call(namedWidgetValues, name)) {
            widgetValue = namedWidgetValues[name];
            hasWidgetValue = true;
          } else if (Array.isArray(widgetValues) && widgetIndexes.has(name)) {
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
  if (isRecord(value) && Array.isArray(value.nodes) &&
      (Array.isArray(value.links) || value.links === undefined)) return 'visual';
  if (isRecord(value) && isRecord(value.prompt)) return isComfyApiPrompt(value.prompt) ? 'api' : 'invalid';
  return 'invalid';
}
