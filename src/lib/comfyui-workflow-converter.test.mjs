import test from 'node:test';
import assert from 'node:assert/strict';
import { convertComfyVisualWorkflow, inspectComfyWorkflow, isComfyApiPrompt } from './comfyui-workflow-converter.mjs';

const objectInfo = {
  CheckpointLoaderSimple: { input: { required: { ckpt_name: ['COMBO', { widget: { name: 'ckpt_name' }, default: 'model.safetensors' }] } } },
  CLIPTextEncode: { input: { required: { text: ['STRING', { widget: { name: 'text' }, default: '' }], clip: ['CLIP', {}] } } },
  KSampler: { input: { required: { seed: ['INT', { widget: { name: 'seed' }, default: 0 }], model: ['MODEL', {}] } } },
};

test('detects API and visual workflow formats', () => {
  assert.equal(inspectComfyWorkflow({ '1': { class_type: 'X', inputs: {} } }), 'api');
  assert.equal(inspectComfyWorkflow({ nodes: [], links: [] }), 'visual');
  assert.equal(inspectComfyWorkflow({ nope: true }), 'invalid');
  assert.equal(isComfyApiPrompt({ '1': { class_type: 'X', inputs: {} } }), true);
});

test('converts standard visual nodes, widget values and links', () => {
  const result = convertComfyVisualWorkflow({
    nodes: [
      { id: 1, type: 'CheckpointLoaderSimple', mode: 0, inputs: [{ name: 'ckpt_name', link: null }], widgets_values: ['video.safetensors'], outputs: [{ links: null }, { links: [10] }] },
      { id: 2, type: 'CLIPTextEncode', mode: 0, inputs: [{ name: 'text', link: null }, { name: 'clip', link: 10 }], widgets_values: ['A cinematic scene'], outputs: [{ links: null }] },
    ],
    links: [[10, 1, 1, 2, 1, 'CLIP']],
  }, objectInfo);
  assert.equal(result.ok, true);
  assert.deepEqual(result.prompt['1'].inputs, { ckpt_name: 'video.safetensors' });
  assert.deepEqual(result.prompt['2'].inputs, { text: 'A cinematic scene', clip: ['1', 1] });
});

test('reports unknown custom nodes instead of silently omitting them', () => {
  const result = convertComfyVisualWorkflow({ nodes: [{ id: 7, type: 'MissingCustomNode', mode: 0, inputs: [], widgets_values: [] }], links: [] }, objectInfo);
  assert.equal(result.ok, false);
  assert.equal(result.errors[0].code, 'unknown_node');
  assert.equal(result.errors[0].nodeId, '7');
});

test('rejects bypassed nodes and unresolved links', () => {
  const bypassed = convertComfyVisualWorkflow({ nodes: [{ id: 1, type: 'CheckpointLoaderSimple', mode: 2, inputs: [], widgets_values: [] }], links: [] }, objectInfo);
  assert.equal(bypassed.ok, false);
  assert.ok(bypassed.errors.some(item => item.code === 'inactive_node_mode'));

  const unresolved = convertComfyVisualWorkflow({
    nodes: [{ id: 2, type: 'CLIPTextEncode', mode: 0, inputs: [{ name: 'text', link: null }, { name: 'clip', link: 404 }], widgets_values: ['hello'] }],
    links: [],
  }, objectInfo);
  assert.equal(unresolved.ok, false);
  assert.ok(unresolved.errors.some(item => item.code === 'unresolved_link'));
});

test('blocks subgraph definitions and unmapped dynamic widget values', () => {
  const result = convertComfyVisualWorkflow({ nodes: [{ id: 1, type: 'CheckpointLoaderSimple', mode: 0, inputs: [], widgets_values: ['a', 'extra'] }], links: [], definitions: { subgraphs: [{}] } }, objectInfo);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some(item => item.code === 'unsupported_subgraphs'));
  assert.ok(result.errors.some(item => item.code === 'unmapped_dynamic_widgets'));
});

test('keeps widget order when a widget input is connected', () => {
  const info = {
    ...objectInfo,
    WidgetPair: { input: { required: {
      first: ['INT', { widget: { name: 'first' } }],
      second: ['INT', { widget: { name: 'second' } }],
    } } },
  };
  const result = convertComfyVisualWorkflow({
    nodes: [
      { id: 1, type: 'CheckpointLoaderSimple', mode: 0, inputs: [{ name: 'ckpt_name', link: null }], widgets_values: ['model.safetensors'], outputs: [{ links: [10] }] },
      { id: 3, type: 'WidgetPair', mode: 0, inputs: [{ name: 'first', link: 10 }, { name: 'second', link: null }], widgets_values: [111, 222], outputs: [] },
    ],
    links: [[10, 1, 0, 3, 0, 'INT']],
    definitions: { subgraphs: [] },
  }, info);
  assert.equal(result.ok, true);
  assert.deepEqual(result.prompt['3'].inputs, { first: ['1', 0], second: 222 });
});

test('uses actual ComfyUI object_info and infers unconnected required widgets', () => {
  const actualObjectInfo = {
    CheckpointLoaderSimple: { input: { required: { ckpt_name: ['COMBO', { options: ['video.safetensors'] }] } } },
    CLIPTextEncode: { input: { required: { text: ['STRING', { multiline: true }], clip: ['CLIP', {}] } } },
  };
  const result = convertComfyVisualWorkflow({
    nodes: [
      { id: 11, type: 'CheckpointLoaderSimple', mode: 0, inputs: [], widgets_values: ['video.safetensors'], outputs: [{ links: null }, { links: [71] }] },
      { id: 12, type: 'CLIPTextEncode', mode: 0, inputs: [{ name: 'text', link: null }, { name: 'clip', link: 71 }], widgets_values: ['A dramatic shot'], outputs: [] },
    ],
    links: [[71, 11, 1, 12, 1, 'CLIP']],
  }, actualObjectInfo);
  assert.equal(result.ok, true);
  assert.deepEqual(result.prompt['11'].inputs, { ckpt_name: 'video.safetensors' });
  assert.deepEqual(result.prompt['12'].inputs, { text: 'A dramatic shot', clip: ['11', 1] });
});

test('rejects malformed, duplicate and inconsistent graph links', () => {
  const baseNodes = [
    { id: 1, type: 'CheckpointLoaderSimple', mode: 0, inputs: [{ name: 'ckpt_name', link: null }], widgets_values: ['model.safetensors'], outputs: [{ links: [10] }] },
    { id: 2, type: 'CLIPTextEncode', mode: 0, inputs: [{ name: 'text', link: null }, { name: 'clip', link: 10 }], widgets_values: ['scene'] },
  ];
  const malformed = convertComfyVisualWorkflow({ nodes: baseNodes, links: [['bad']] }, objectInfo);
  assert.ok(malformed.errors.some(item => item.code === 'malformed_link'));

  const duplicate = convertComfyVisualWorkflow({ nodes: baseNodes, links: [[10, 1, 0, 2, 1], [10, 1, 0, 2, 1]] }, objectInfo);
  assert.ok(duplicate.errors.some(item => item.code === 'duplicate_link_id'));

  const mismatch = convertComfyVisualWorkflow({ nodes: baseNodes, links: [[10, 1, 0, 2, 0]] }, objectInfo);
  assert.ok(mismatch.errors.some(item => item.code === 'link_target_mismatch'));
  assert.ok(mismatch.errors.some(item => item.code === 'link_target_slot_mismatch'));
});

test('rejects connections to nonexistent output and input slots', () => {
  const result = convertComfyVisualWorkflow({
    nodes: [
      { id: 1, type: 'CheckpointLoaderSimple', mode: 0, inputs: [{ name: 'ckpt_name', link: null }], widgets_values: ['model.safetensors'], outputs: [] },
      { id: 2, type: 'CLIPTextEncode', mode: 0, inputs: [{ name: 'text', link: null }], widgets_values: ['scene'] },
    ],
    links: [[20, 1, 0, 2, 4]],
  }, objectInfo);
  assert.ok(result.errors.some(item => item.code === 'invalid_source_slot'));
  assert.ok(result.errors.some(item => item.code === 'invalid_target_slot'));
});

test('infers primitive widget sockets from real object_info while keeping typed inputs connected', () => {
  const actualObjectInfo = {
    TextNode: { input: { required: { text: ['STRING', { multiline: true }], clip: ['CLIP', {}] } } },
    ForcedStringInput: { input: { required: { value: ['STRING', { forceInput: true }] } } },
    Source: { input: { required: {} } },
  };
  const result = convertComfyVisualWorkflow({
    nodes: [
      { id: 1, type: 'Source', mode: 0, inputs: [], outputs: [{ links: [31] }] },
      { id: 2, type: 'TextNode', mode: 0, inputs: [{ name: 'text', type: 'STRING', link: null }, { name: 'clip', type: 'CLIP', link: 31 }], widgets_values: ['prompt from visual editor'], outputs: [] },
      { id: 3, type: 'ForcedStringInput', mode: 0, inputs: [{ name: 'value', type: 'STRING', link: 32 }], widgets_values: [], outputs: [] },
      { id: 4, type: 'Source', mode: 0, inputs: [], outputs: [{ links: [32] }] },
    ],
    links: [[31, 1, 0, 2, 1], [32, 4, 0, 3, 0]],
  }, actualObjectInfo);
  assert.equal(result.ok, true);
  assert.deepEqual(result.prompt['2'].inputs, { text: 'prompt from visual editor', clip: ['1', 0] });
  assert.deepEqual(result.prompt['3'].inputs, { value: ['4', 0] });
});

test('rejects null or empty link identifiers and missing slot indexes', () => {
  for (const invalid of [null, '', ['']]) {
    const result = convertComfyVisualWorkflow({ nodes: [{ id: 1, type: 'Source', mode: 0, inputs: [], outputs: [] }], links: [invalid] }, { Source: { input: { required: {} } } });
    assert.ok(result.errors.some(item => item.code === 'malformed_link'));
  }
});

test('recognizes array-based COMBO definitions and validates their options', () => {
  const info = {
    ComboNode: { input: { required: { sampler: [['euler', 'dpmpp_2m'], {}] } } },
    ConfigComboNode: { input: { required: { scheduler: ['COMBO', { options: ['normal', 'karras'] }] } } },
  };
  const valid = convertComfyVisualWorkflow({
    nodes: [
      { id: 1, type: 'ComboNode', mode: 0, inputs: [{ name: 'sampler', type: 'COMBO', link: null }], widgets_values: ['euler'] },
      { id: 2, type: 'ConfigComboNode', mode: 0, inputs: [{ name: 'scheduler', type: 'COMBO', link: null }], widgets_values: ['karras'] },
    ], links: [],
  }, info);
  assert.equal(valid.ok, true);
  assert.deepEqual(valid.prompt['1'].inputs, { sampler: 'euler' });
  assert.deepEqual(valid.prompt['2'].inputs, { scheduler: 'karras' });

  const invalid = convertComfyVisualWorkflow({
    nodes: [{ id: 3, type: 'ComboNode', mode: 0, inputs: [{ name: 'sampler', type: 'COMBO', link: null }], widgets_values: ['unknown-sampler'] }],
    links: [],
  }, info);
  assert.equal(invalid.ok, false);
  assert.ok(invalid.errors.some(item => item.code === 'invalid_combo_value'));
});

test('rejects malformed visual graph containers', () => {
  const result = convertComfyVisualWorkflow({ nodes: [], links: {} }, objectInfo);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some(item => item.code === 'invalid_visual_graph'));
});

test('reports malformed nodes, duplicate visual inputs and invalid input links', () => {
  const result = convertComfyVisualWorkflow({
    nodes: [
      null,
      { id: 9, type: 'CLIPTextEncode', mode: 0, inputs: [
        { name: 'text', link: null },
        { name: 'text', link: null },
        { name: 'clip', link: 'not-a-link' },
      ], widgets_values: ['scene'] },
    ],
    links: [],
  }, objectInfo);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some(item => item.code === 'malformed_node'));
  assert.ok(result.errors.some(item => item.code === 'duplicate_visual_input'));
  assert.ok(result.errors.some(item => item.code === 'malformed_input_link'));
});


test('maps widgets_values by frontend widget name instead of object_info schema order', () => {
  const info = {
    CustomVideoNode: { input: { required: {
      width: ['INT', { default: 640 }],
      prompt: ['STRING', { multiline: true }],
      model: [['a.safetensors', 'b.safetensors'], {}],
    } } },
  };
  const result = convertComfyVisualWorkflow({
    nodes: [{
      id: 91,
      type: 'CustomVideoNode',
      mode: 0,
      inputs: [],
      // The frontend order intentionally differs from object_info order.
      widgets: [{ name: 'model' }, { name: 'prompt' }, { name: 'width' }],
      widgets_values: ['b.safetensors', 'A cinematic scene', 1024],
    }],
    links: [],
  }, info);
  assert.equal(result.ok, true);
  assert.deepEqual(result.prompt['91'].inputs, {
    width: 1024,
    prompt: 'A cinematic scene',
    model: 'b.safetensors',
  });
});

test('preserves structured custom widget values and connected image, mask and video sockets', () => {
  const info = {
    MediaNode: { input: { required: {
      image: ['IMAGE', {}],
      mask: ['MASK', {}],
      video: ['VIDEO', {}],
      options: ['STRING', { widget: true }],
    } } },
    ImageSource: { input: { required: {} } },
    MaskSource: { input: { required: {} } },
    VideoSource: { input: { required: {} } },
  };
  const result = convertComfyVisualWorkflow({
    nodes: [
      { id: 1, type: 'ImageSource', mode: 0, inputs: [], outputs: [{ links: [11] }] },
      { id: 2, type: 'MaskSource', mode: 0, inputs: [], outputs: [{ links: [12] }] },
      { id: 3, type: 'VideoSource', mode: 0, inputs: [], outputs: [{ links: [13] }] },
      {
        id: 4, type: 'MediaNode', mode: 0,
        inputs: [
          { name: 'image', type: 'IMAGE', link: 11 },
          { name: 'mask', type: 'MASK', link: 12 },
          { name: 'video', type: 'VIDEO', link: 13 },
          { name: 'options', type: 'STRING', link: null },
        ],
        widgets: [{ name: 'options' }],
        widgets_values: [{ frames: [0, 12], strength: 0.75, enabled: true }],
      },
    ],
    links: [
      [11, 1, 0, 4, 0],
      [12, 2, 0, 4, 1],
      [13, 3, 0, 4, 2],
    ],
  }, info);
  assert.equal(result.ok, true);
  assert.deepEqual(result.prompt['4'].inputs, {
    image: ['1', 0],
    mask: ['2', 0],
    video: ['3', 0],
    options: { frames: [0, 12], strength: 0.75, enabled: true },
  });
});

test('rejects links whose known ComfyUI socket types are incompatible', () => {
  const typedInfo = {
    ...objectInfo,
    ImageSource: { input: { required: {} }, output: ['IMAGE'] },
    MaskConsumer: { input: { required: { mask: ['MASK', { forceInput: true }] } } },
    AnyConsumer: { input: { required: { value: ['*', { forceInput: true }] } } },
  };
  const makeGraph = (targetType) => ({
    nodes: [
      { id: 1, type: 'ImageSource', mode: 0, inputs: [], outputs: [{ links: [90] }] },
      { id: 2, type: targetType, mode: 0, inputs: [{ name: targetType === 'MaskConsumer' ? 'mask' : 'value', link: 90 }], outputs: [] },
    ],
    links: [[90, 1, 0, 2, 0, 'IMAGE']],
  });
  const mismatch = convertComfyVisualWorkflow(makeGraph('MaskConsumer'), typedInfo);
  assert.equal(mismatch.ok, false);
  assert.ok(mismatch.errors.some(item => item.code === 'link_type_mismatch'));
  const wildcard = convertComfyVisualWorkflow(makeGraph('AnyConsumer'), typedInfo);
  assert.equal(wildcard.ok, true);
});

test('allows an explicitly mapped dynamic media combo to be filled after upload', () => {
  const info = { VHS_LoadVideo: { input: { required: { video: [['existing.mp4'], { vhs_path_extensions: ['mp4'] }] } } } };
  const workflow = { nodes: [{ id: 44, type: 'VHS_LoadVideo', mode: 0, inputs: [{ name: 'video', link: null }], widgets_values: [''] }], links: [] };
  const blocked = convertComfyVisualWorkflow(workflow, info);
  assert.ok(blocked.errors.some(item => item.code === 'invalid_combo_value'));
  const allowed = convertComfyVisualWorkflow(workflow, info, { allowComboInputs: new Set(['44.video']) });
  assert.equal(allowed.ok, true);
  assert.equal(allowed.prompt['44'].inputs.video, '');
});

test('blocks subgraph instances even when definitions are serialized separately', () => {
  const result = convertComfyVisualWorkflow({
    nodes: [{ id: 1, type: 'CheckpointLoaderSimple', mode: 0, inputs: [], widgets_values: ['model.safetensors'] }],
    links: [],
    subgraphs: [{ id: 'sg-1', subgraphId: 'definition-1' }],
    definitions: { subgraphs: { 'definition-1': { nodes: [], links: [], inputs: [], outputs: [] } } },
  }, objectInfo);
  assert.ok(result.errors.some(item => item.code === 'unsupported_subgraphs'));
});

test('flattens a connected ComfyUI subgraph into API-compatible nodes and links', () => {
  const subgraphId = '10000000-0000-0000-0000-000000000001';
  const info = {
    ClipSource: { input: { required: {} }, output: ['CLIP'] },
    CLIPTextEncode: { input: { required: { text: ['STRING', { widget: true }], clip: ['CLIP', { forceInput: true }] } }, output: ['CONDITIONING'] },
    ConditioningSink: { input: { required: { conditioning: ['CONDITIONING', { forceInput: true }] } } },
  };
  const result = convertComfyVisualWorkflow({
    nodes: [
      { id: 10, type: 'ClipSource', mode: 0, inputs: [], outputs: [{ links: [90] }] },
      { id: 20, type: subgraphId, mode: 0, inputs: [{ name: 'clip', link: 90 }], outputs: [{ links: [91] }] },
      { id: 30, type: 'ConditioningSink', mode: 0, inputs: [{ name: 'conditioning', link: 91 }], outputs: [] },
    ],
    links: [[90, 10, 0, 20, 0, 'CLIP'], [91, 20, 0, 30, 0, 'CONDITIONING']],
    subgraphs: [{ id: '20', subgraphId }],
    definitions: { subgraphs: {
      [subgraphId]: {
        id: subgraphId,
        inputs: [{ id: 0, name: 'clip', type: 'CLIP' }],
        outputs: [{ id: 0, name: 'conditioning', type: 'CONDITIONING' }],
        nodes: [
          { id: 1, type: 'CLIPTextEncode', mode: 0, inputs: [{ name: 'text', link: null }, { name: 'clip', link: 5 }], widgets_values: ['inside subgraph'], outputs: [{ links: [6] }] },
        ],
        links: [[5, 'inputs', 0, 1, 1, 'CLIP'], [6, 1, 0, 'outputs', 0, 'CONDITIONING']],
      },
    } },
  }, info);
  assert.equal(result.ok, true);
  const expandedNode = Object.values(result.prompt).find(node => node.class_type === 'CLIPTextEncode');
  const sink = Object.values(result.prompt).find(node => node.class_type === 'ConditioningSink');
  assert.ok(expandedNode);
  assert.deepEqual(expandedNode.inputs.clip, ['10', 0]);
  assert.deepEqual(sink.inputs.conditioning, [Object.keys(result.prompt).find(id => result.prompt[id].class_type === 'CLIPTextEncode'), 0]);
  assert.equal(expandedNode.inputs.text, 'inside subgraph');
});

test('reports missing proxy widget mappings instead of silently dropping exposed controls', () => {
  const nestedId = '10000000-0000-0000-0000-000000000002';
  const innerId = '10000000-0000-0000-0000-000000000003';
  const result = convertComfyVisualWorkflow({
    nodes: [{ id: 1, type: nestedId, mode: 0, inputs: [], outputs: [] }],
    links: [],
    definitions: { subgraphs: {
      [nestedId]: { id: nestedId, inputs: [], outputs: [], widgets: [{ id: 2, name: 'seed' }], nodes: [], links: [] },
      [innerId]: { id: innerId, inputs: [], outputs: [], nodes: [], links: [] },
    } },
  }, objectInfo);
  assert.ok(result.errors.some(item => item.code === 'subgraph_proxy_widget_mapping_missing'));
});


test('recursively expands subgraphs nested through three levels', () => {
  const outerId = '20000000-0000-0000-0000-000000000001';
  const middleId = '20000000-0000-0000-0000-000000000002';
  const innerId = '20000000-0000-0000-0000-000000000003';
  const info = {
    ClipSource: { input: { required: {} }, output: ['CLIP'] },
    CLIPTextEncode: { input: { required: { text: ['STRING', { widget: true }], clip: ['CLIP', { forceInput: true }] } }, output: ['CONDITIONING'] },
    ConditioningSink: { input: { required: { conditioning: ['CONDITIONING', { forceInput: true }] } } },
  };
  const result = convertComfyVisualWorkflow({
    nodes: [
      { id: 1, type: 'ClipSource', mode: 0, inputs: [], outputs: [{ links: [1] }] },
      { id: 2, type: outerId, mode: 0, inputs: [{ name: 'clip', link: 1 }], outputs: [{ links: [2] }] },
      { id: 3, type: 'ConditioningSink', mode: 0, inputs: [{ name: 'conditioning', link: 2 }], outputs: [] },
    ],
    links: [[1, 1, 0, 2, 0, 'CLIP'], [2, 2, 0, 3, 0, 'CONDITIONING']],
    definitions: { subgraphs: {
      [outerId]: {
        id: outerId, inputs: [{ id: 0, name: 'clip', type: 'CLIP' }], outputs: [{ id: 0, name: 'conditioning', type: 'CONDITIONING' }],
        nodes: [{ id: 10, type: middleId, mode: 0, inputs: [{ name: 'clip', link: 11 }], outputs: [{ links: [12] }] }],
        links: [[11, 'inputs', 0, 10, 0, 'CLIP'], [12, 10, 0, 'outputs', 0, 'CONDITIONING']],
      },
      [middleId]: {
        id: middleId, inputs: [{ id: 0, name: 'clip', type: 'CLIP' }], outputs: [{ id: 0, name: 'conditioning', type: 'CONDITIONING' }],
        nodes: [{ id: 20, type: innerId, mode: 0, inputs: [{ name: 'clip', link: 21 }], outputs: [{ links: [22] }] }],
        links: [[21, 'inputs', 0, 20, 0, 'CLIP'], [22, 20, 0, 'outputs', 0, 'CONDITIONING']],
      },
      [innerId]: {
        id: innerId, inputs: [{ id: 0, name: 'clip', type: 'CLIP' }], outputs: [{ id: 0, name: 'conditioning', type: 'CONDITIONING' }],
        nodes: [{ id: 30, type: 'CLIPTextEncode', mode: 0, inputs: [{ name: 'text', link: null }, { name: 'clip', link: 31 }], widgets: [{ name: 'text' }], widgets_values: ['three levels deep'], outputs: [{ links: [32] }] }],
        links: [[31, 'inputs', 0, 30, 1, 'CLIP'], [32, 30, 0, 'outputs', 0, 'CONDITIONING']],
      },
    } },
  }, info);
  assert.equal(result.ok, true);
  const encoder = Object.values(result.prompt).find(node => node.class_type === 'CLIPTextEncode');
  const sink = Object.values(result.prompt).find(node => node.class_type === 'ConditioningSink');
  assert.ok(encoder);
  assert.equal(encoder.inputs.text, 'three levels deep');
  assert.deepEqual(encoder.inputs.clip, ['1', 0]);
  assert.deepEqual(sink.inputs.conditioning, [Object.keys(result.prompt).find(id => result.prompt[id].class_type === 'CLIPTextEncode'), 0]);
});


test('reconnects links between sibling subgraph instances after recursive expansion', () => {
  const subgraphA = '20000000-0000-0000-0000-000000000007';
  const subgraphB = '20000000-0000-0000-0000-000000000008';
  const info = {
    ClipSource: { input: { required: {} }, output: ['CLIP'] },
    ClipPassThrough: { input: { required: { clip: ['CLIP', { forceInput: true }] } }, output: ['CLIP'] },
    ClipSink: { input: { required: { clip: ['CLIP', { forceInput: true }] } } },
  };
  const definition = id => ({
    id,
    inputs: [{ id: 0, name: 'clip', type: 'CLIP' }],
    outputs: [{ id: 0, name: 'clip', type: 'CLIP' }],
    nodes: [{ id: 1, type: 'ClipPassThrough', mode: 0, inputs: [{ name: 'clip', link: 1 }], outputs: [{ links: [2] }] }],
    links: [[1, 'inputs', 0, 1, 0, 'CLIP'], [2, 1, 0, 'outputs', 0, 'CLIP']],
  });
  const result = convertComfyVisualWorkflow({
    nodes: [
      { id: 1, type: 'ClipSource', mode: 0, inputs: [], outputs: [{ links: [10] }] },
      { id: 2, type: subgraphA, mode: 0, inputs: [{ name: 'clip', link: 10 }], outputs: [{ links: [11] }] },
      { id: 3, type: subgraphB, mode: 0, inputs: [{ name: 'clip', link: 11 }], outputs: [{ links: [12] }] },
      { id: 4, type: 'ClipSink', mode: 0, inputs: [{ name: 'clip', link: 12 }], outputs: [] },
    ],
    links: [[10, 1, 0, 2, 0, 'CLIP'], [11, 2, 0, 3, 0, 'CLIP'], [12, 3, 0, 4, 0, 'CLIP']],
    definitions: { subgraphs: { [subgraphA]: definition(subgraphA), [subgraphB]: definition(subgraphB) } },
  }, info);
  assert.equal(result.ok, true);
  const sink = Object.values(result.prompt).find(node => node.class_type === 'ClipSink');
  const passes = Object.entries(result.prompt).filter(([, node]) => node.class_type === 'ClipPassThrough');
  assert.equal(passes.length, 2);
  assert.deepEqual(passes[0][1].inputs.clip, ['1', 0]);
  assert.deepEqual(passes[1][1].inputs.clip, [passes[0][0], 0]);
  assert.deepEqual(sink.inputs.clip, [passes[1][0], 0]);
});

test('routes proxyWidgets values into their concrete nested node widget', () => {
  const subgraphId = '20000000-0000-0000-0000-000000000004';
  const info = {
    CLIPTextEncode: { input: { required: { text: ['STRING', { widget: true }] } }, output: ['CONDITIONING'] },
  };
  const result = convertComfyVisualWorkflow({
    nodes: [{
      id: 5, type: subgraphId, mode: 0, inputs: [], outputs: [],
      properties: { proxyWidgets: [['8', 'text']] },
      widgets_values: ['value from outer node'],
    }],
    links: [],
    definitions: { subgraphs: {
      [subgraphId]: {
        id: subgraphId, inputs: [], outputs: [], widgets: [{ id: 8, name: 'text' }],
        nodes: [{ id: 8, type: 'CLIPTextEncode', mode: 0, inputs: [{ name: 'text', link: null }], widgets: [{ name: 'text' }], widgets_values: ['inner default'], outputs: [{ links: [] }] }],
        links: [],
      },
    } },
  }, info);
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  const encoder = Object.values(result.prompt).find(node => node.class_type === 'CLIPTextEncode');
  assert.equal(encoder.inputs.text, 'value from outer node');
});


test('propagates proxyWidgets through nested subgraph instances to the deepest widget', () => {
  const outerId = '20000000-0000-0000-0000-000000000009';
  const innerId = '20000000-0000-0000-0000-000000000010';
  const info = {
    TextNode: { input: { required: { text: ['STRING', { widget: true }] } } },
  };
  const result = convertComfyVisualWorkflow({
    nodes: [{
      id: 1, type: outerId, mode: 0, inputs: [], outputs: [],
      properties: { proxyWidgets: [['20', 'text']] },
      widgets_values: ['value promoted through two subgraphs'],
    }],
    links: [],
    definitions: { subgraphs: {
      [outerId]: {
        id: outerId, inputs: [], outputs: [], widgets: [{ id: 20, name: 'text' }],
        nodes: [{
          id: 20, type: innerId, mode: 0, inputs: [], outputs: [],
          properties: { proxyWidgets: [['8', 'text']] },
          widgets_values: ['inner default'],
        }],
        links: [],
      },
      [innerId]: {
        id: innerId, inputs: [], outputs: [], widgets: [{ id: 8, name: 'text' }],
        nodes: [{
          id: 8, type: 'TextNode', mode: 0, inputs: [{ name: 'text', link: null }],
          widgets: [{ name: 'text' }], widgets_values: ['deep default'], outputs: [],
        }],
        links: [],
      },
    } },
  }, info);
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  const textNode = Object.values(result.prompt).find(node => node.class_type === 'TextNode');
  assert.equal(textNode.inputs.text, 'value promoted through two subgraphs');
});

test('rejects circular subgraph definitions with an explicit diagnostic', () => {
  const a = '20000000-0000-0000-0000-000000000005';
  const b = '20000000-0000-0000-0000-000000000006';
  const result = convertComfyVisualWorkflow({
    nodes: [{ id: 1, type: a, mode: 0, inputs: [], outputs: [] }],
    links: [],
    definitions: { subgraphs: {
      [a]: { id: a, inputs: [], outputs: [], nodes: [{ id: 2, type: b, inputs: [], outputs: [] }], links: [] },
      [b]: { id: b, inputs: [], outputs: [], nodes: [{ id: 3, type: a, inputs: [], outputs: [] }], links: [] },
    } },
  }, objectInfo);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some(item => item.code === 'recursive_subgraph_reference'));
});

test('expands multiple instances of the same subgraph with isolated node and link IDs', () => {
  const subgraphId = '10000000-0000-0000-0000-000000000004';
  const info = {
    ClipSource: { input: { required: {} }, output: ['CLIP'] },
    CLIPTextEncode: { input: { required: { text: ['STRING', { widget: true }], clip: ['CLIP', { forceInput: true }] } }, output: ['CONDITIONING'] },
    ConditioningSink: { input: { required: { conditioning: ['CONDITIONING', { forceInput: true }] } } },
  };
  const result = convertComfyVisualWorkflow({
    nodes: [
      { id: 1, type: 'ClipSource', mode: 0, inputs: [], outputs: [{ links: [1] }] },
      { id: 2, type: 'ClipSource', mode: 0, inputs: [], outputs: [{ links: [2] }] },
      { id: 10, type: subgraphId, mode: 0, inputs: [{ name: 'clip', link: 1 }], outputs: [{ links: [3] }] },
      { id: 11, type: subgraphId, mode: 0, inputs: [{ name: 'clip', link: 2 }], outputs: [{ links: [4] }] },
      { id: 20, type: 'ConditioningSink', mode: 0, inputs: [{ name: 'conditioning', link: 3 }], outputs: [] },
      { id: 21, type: 'ConditioningSink', mode: 0, inputs: [{ name: 'conditioning', link: 4 }], outputs: [] },
    ],
    links: [[1, 1, 0, 10, 0, 'CLIP'], [2, 2, 0, 11, 0, 'CLIP'], [3, 10, 0, 20, 0, 'CONDITIONING'], [4, 11, 0, 21, 0, 'CONDITIONING']],
    subgraphs: [{ id: '10', subgraphId }, { id: '11', subgraphId }],
    definitions: { subgraphs: {
      [subgraphId]: {
        id: subgraphId,
        inputs: [{ id: 0, name: 'clip', type: 'CLIP' }],
        outputs: [{ id: 0, name: 'conditioning', type: 'CONDITIONING' }],
        nodes: [{ id: 1, type: 'CLIPTextEncode', mode: 0, inputs: [{ name: 'text', link: null }, { name: 'clip', link: 5 }], widgets_values: ['shared blueprint'], outputs: [{ links: [6] }] }],
        links: [[5, 'inputs', 0, 1, 1, 'CLIP'], [6, 1, 0, 'outputs', 0, 'CONDITIONING']],
      },
    } },
  }, info);
  assert.equal(result.ok, true);
  const encoders = Object.entries(result.prompt).filter(([, value]) => value.class_type === 'CLIPTextEncode');
  assert.equal(encoders.length, 2);
  assert.notEqual(encoders[0][0], encoders[1][0]);
  assert.deepEqual(encoders.map(([, value]) => value.inputs.clip).sort((a, b) => Number(a[0]) - Number(b[0])), [['1', 0], ['2', 0]]);
});


test('preserves direct input-to-output passthrough in a root subgraph instance', () => {
  const passthroughId = '30000000-0000-0000-0000-000000000001';
  const info = {
    ClipSource: { input: { required: {} }, output: ['CLIP'] },
    ClipSink: { input: { required: { clip: ['CLIP', { forceInput: true }] } } },
  };
  const result = convertComfyVisualWorkflow({
    nodes: [
      { id: 1, type: 'ClipSource', mode: 0, inputs: [], outputs: [{ links: [1] }] },
      { id: 2, type: passthroughId, mode: 0, inputs: [{ name: 'clip', link: 1 }], outputs: [{ links: [2] }] },
      { id: 3, type: 'ClipSink', mode: 0, inputs: [{ name: 'clip', link: 2 }], outputs: [] },
    ],
    links: [[1, 1, 0, 2, 0, 'CLIP'], [2, 2, 0, 3, 0, 'CLIP']],
    definitions: { subgraphs: {
      [passthroughId]: {
        id: passthroughId,
        inputs: [{ id: 0, name: 'clip', type: 'CLIP' }],
        outputs: [{ id: 0, name: 'clip', type: 'CLIP' }],
        nodes: [],
        links: [[1, 'inputs', 0, 'outputs', 0, 'CLIP']],
      },
    } },
  }, info);
  assert.equal(result.ok, true);
  const sink = Object.values(result.prompt).find(node => node.class_type === 'ClipSink');
  assert.deepEqual(sink.inputs.clip, ['1', 0]);
});

test('resolves a passthrough nested inside another subgraph', () => {
  const outerId = '30000000-0000-0000-0000-000000000002';
  const innerId = '30000000-0000-0000-0000-000000000003';
  const info = {
    ClipSource: { input: { required: {} }, output: ['CLIP'] },
    ClipSink: { input: { required: { clip: ['CLIP', { forceInput: true }] } } },
  };
  const result = convertComfyVisualWorkflow({
    nodes: [
      { id: 1, type: 'ClipSource', mode: 0, inputs: [], outputs: [{ links: [1] }] },
      { id: 2, type: outerId, mode: 0, inputs: [{ name: 'clip', link: 1 }], outputs: [{ links: [2] }] },
      { id: 3, type: 'ClipSink', mode: 0, inputs: [{ name: 'clip', link: 2 }], outputs: [] },
    ],
    links: [[1, 1, 0, 2, 0, 'CLIP'], [2, 2, 0, 3, 0, 'CLIP']],
    definitions: { subgraphs: {
      [outerId]: {
        id: outerId,
        inputs: [{ id: 0, name: 'clip', type: 'CLIP' }],
        outputs: [{ id: 0, name: 'clip', type: 'CLIP' }],
        nodes: [{ id: 10, type: innerId, inputs: [{ name: 'clip', link: 1 }], outputs: [{ links: [2] }] }],
        links: [[1, 'inputs', 0, 10, 0, 'CLIP'], [2, 10, 0, 'outputs', 0, 'CLIP']],
      },
      [innerId]: {
        id: innerId,
        inputs: [{ id: 0, name: 'clip', type: 'CLIP' }],
        outputs: [{ id: 0, name: 'clip', type: 'CLIP' }],
        nodes: [],
        links: [[1, 'inputs', 0, 'outputs', 0, 'CLIP']],
      },
    } },
  }, info);
  assert.equal(result.ok, true);
  const sink = Object.values(result.prompt).find(node => node.class_type === 'ClipSink');
  assert.deepEqual(sink.inputs.clip, ['1', 0]);
});


test('maps exposed widgets by proxyWidgets order, not definition metadata order', () => {
  const subgraphId = '40000000-0000-0000-0000-000000000001';
  const info = {
    TextSeedNode: { input: { required: {
      text: ['STRING', { widget: true }],
      seed: ['INT', { widget: true }],
    } } },
  };
  const result = convertComfyVisualWorkflow({
    nodes: [{
      id: 1, type: subgraphId, mode: 0, inputs: [], outputs: [],
      properties: { proxyWidgets: [['8', 'text'], ['8', 'seed']] },
      widgets_values: ['promoted prompt', 987654],
    }],
    links: [],
    definitions: { subgraphs: {
      [subgraphId]: {
        id: subgraphId, inputs: [], outputs: [],
        // Deliberately reversed: values belong to proxyWidgets serialization order.
        widgets: [{ id: 8, name: 'seed' }, { id: 8, name: 'text' }],
        nodes: [{
          id: 8, type: 'TextSeedNode', mode: 0,
          inputs: [{ name: 'text', link: null }, { name: 'seed', link: null }],
          widgets_values: ['default prompt', 1], outputs: [],
        }],
        links: [],
      },
    } },
  }, info);
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  const node = Object.values(result.prompt).find(item => item.class_type === 'TextSeedNode');
  assert.equal(node.inputs.text, 'promoted prompt');
  assert.equal(node.inputs.seed, 987654);
});

test('accepts legacy stringified proxyWidgets serialization', () => {
  const subgraphId = '40000000-0000-0000-0000-000000000002';
  const result = convertComfyVisualWorkflow({
    nodes: [{
      id: 1, type: subgraphId, mode: 0, inputs: [], outputs: [],
      properties: { proxyWidgets: '[["8","text"]]' },
      widgets_values: ['legacy exposed value'],
    }],
    links: [],
    definitions: { subgraphs: {
      [subgraphId]: {
        id: subgraphId, inputs: [], outputs: [], widgets: [{ id: 8, name: 'text' }],
        nodes: [{
          id: 8, type: 'CLIPTextEncode', mode: 0,
          inputs: [{ name: 'text', link: null }, { name: 'clip', link: null }],
          widgets_values: ['default'], outputs: [],
        }],
        links: [],
      },
    } },
  }, objectInfo);
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  const encoder = Object.values(result.prompt).find(item => item.class_type === 'CLIPTextEncode');
  assert.equal(encoder.inputs.text, 'legacy exposed value');
});

test('rejects malformed stringified proxyWidgets instead of dropping exposed values', () => {
  const subgraphId = '40000000-0000-0000-0000-000000000003';
  const result = convertComfyVisualWorkflow({
    nodes: [{
      id: 1, type: subgraphId, mode: 0, inputs: [], outputs: [],
      properties: { proxyWidgets: 'not-json' }, widgets_values: ['value'],
    }],
    links: [],
    definitions: { subgraphs: {
      [subgraphId]: {
        id: subgraphId, inputs: [], outputs: [], widgets: [{ id: 8, name: 'text' }],
        nodes: [{ id: 8, type: 'CLIPTextEncode', inputs: [{ name: 'text', link: null }], widgets_values: ['default'], outputs: [] }],
        links: [],
      },
    } },
  }, objectInfo);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some(item => item.code === 'invalid_subgraph_proxy_widget'));
});


test('resolves long chains of sibling passthrough subgraphs and preserves fan-out', () => {
  const ids = [
    '50000000-0000-0000-0000-000000000001',
    '50000000-0000-0000-0000-000000000002',
    '50000000-0000-0000-0000-000000000003',
  ];
  const info = {
    ClipSource: { input: { required: {} }, output: ['CLIP'] },
    ClipSink: { input: { required: { clip: ['CLIP', { forceInput: true }] } } },
  };
  const definition = id => ({
    id,
    inputs: [{ id: 0, name: 'clip', type: 'CLIP' }],
    outputs: [{ id: 0, name: 'clip', type: 'CLIP' }],
    nodes: [],
    links: [[1, 'inputs', 0, 'outputs', 0, 'CLIP']],
  });
  const result = convertComfyVisualWorkflow({
    nodes: [
      { id: 1, type: 'ClipSource', mode: 0, inputs: [], outputs: [{ links: [10] }] },
      ...ids.map((type, index) => ({
        id: index + 2, type, mode: 0,
        inputs: [{ name: 'clip', link: index === 0 ? 10 : 10 + index }],
        outputs: [{ links: [11 + index] }],
      })),
      { id: 10, type: 'ClipSink', mode: 0, inputs: [{ name: 'clip', link: 14 }], outputs: [] },
      { id: 11, type: 'ClipSink', mode: 0, inputs: [{ name: 'clip', link: 15 }], outputs: [] },
    ],
    links: [
      [10, 1, 0, 2, 0, 'CLIP'],
      [11, 2, 0, 3, 0, 'CLIP'],
      [12, 3, 0, 4, 0, 'CLIP'],
      [14, 4, 0, 10, 0, 'CLIP'],
      [15, 4, 0, 11, 0, 'CLIP'],
    ],
    definitions: { subgraphs: Object.fromEntries(ids.map(id => [id, definition(id)])) },
  }, info);
  assert.equal(result.ok, true);
  const sinks = Object.values(result.prompt).filter(node => node.class_type === 'ClipSink');
  assert.equal(sinks.length, 2);
  assert.deepEqual(sinks.map(node => node.inputs.clip), [['1', 0], ['1', 0]]);
});

test('rejects cyclic passthrough chains between sibling subgraphs', () => {
  const a = '50000000-0000-0000-0000-000000000011';
  const b = '50000000-0000-0000-0000-000000000012';
  const info = {
    ClipSink: { input: { required: { clip: ['CLIP', { forceInput: true }] } } },
  };
  const definition = id => ({
    id,
    inputs: [{ id: 0, name: 'clip', type: 'CLIP' }],
    outputs: [{ id: 0, name: 'clip', type: 'CLIP' }],
    nodes: [],
    links: [[1, 'inputs', 0, 'outputs', 0, 'CLIP']],
  });
  const result = convertComfyVisualWorkflow({
    nodes: [
      { id: 1, type: a, inputs: [{ name: 'clip', link: 2 }], outputs: [{ links: [1] }] },
      { id: 2, type: b, inputs: [{ name: 'clip', link: 1 }], outputs: [{ links: [2] }] },
      { id: 3, type: 'ClipSink', inputs: [{ name: 'clip', link: 3 }], outputs: [] },
    ],
    links: [[1, 1, 0, 2, 0, 'CLIP'], [2, 2, 0, 1, 0, 'CLIP'], [3, 1, 0, 3, 0, 'CLIP']],
    definitions: { subgraphs: { [a]: definition(a), [b]: definition(b) } },
  }, info);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some(item => item.code === 'recursive_passthrough_chain'));
});


test('converts current ComfyUI graph-document subgraphs with object links and magic boundary node IDs', () => {
  const subgraphId = '60000000-0000-0000-0000-000000000001';
  const info = {
    ClipSource: { input: { required: {} }, output: ['CLIP'] },
    ClipSink: { input: { required: { clip: ['CLIP', { forceInput: true }] } } },
  };
  const result = convertComfyVisualWorkflow({
    id: '60000000-0000-0000-0000-000000000099',
    version: 1,
    state: { lastNodeId: 20, lastLinkId: 3, lastGroupId: 0, lastRerouteId: 0 },
    nodes: [
      { id: 1, type: 'ClipSource', mode: 0, inputs: [], outputs: [{ links: [1] }] },
      { id: 2, type: subgraphId, mode: 0, inputs: [{ name: 'clip', link: 1 }], outputs: [{ links: [2] }] },
      { id: 3, type: 'ClipSink', mode: 0, inputs: [{ name: 'clip', link: 2 }], outputs: [] },
    ],
    links: [
      { id: 1, origin_id: 1, origin_slot: 0, target_id: 2, target_slot: 0, type: 'CLIP' },
      { id: 2, origin_id: 2, origin_slot: 0, target_id: 3, target_slot: 0, type: 'CLIP' },
    ],
    definitions: { subgraphs: [{
      id: subgraphId,
      version: 1,
      inputNode: { id: -10, bounding: [0, 0, 75, 100] },
      outputNode: { id: -20, bounding: [0, 0, 75, 100] },
      inputs: [{ id: '60000000-0000-0000-0000-000000000002', name: 'clip', type: 'CLIP' }],
      outputs: [{ id: '60000000-0000-0000-0000-000000000003', name: 'clip', type: 'CLIP' }],
      nodes: [{ id: 7, type: 'ClipSink', mode: 0, inputs: [{ name: 'clip', link: 1 }], outputs: [] }],
      links: [{
        id: 1, origin_id: -10, origin_slot: 0,
        target_id: 7, target_slot: 0, type: 'CLIP',
      }],
    }] },
  }, info);
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  const sink = Object.values(result.prompt).find(node => node.class_type === 'ClipSink');
  assert.deepEqual(sink.inputs.clip, ['1', 0]);
});

test('converts current ComfyUI subgraph output boundary using outputNode.id -20', () => {
  const subgraphId = '60000000-0000-0000-0000-000000000004';
  const info = {
    ClipSource: { input: { required: {} }, output: ['CLIP'] },
    ClipSink: { input: { required: { clip: ['CLIP', { forceInput: true }] } } },
  };
  const result = convertComfyVisualWorkflow({
    nodes: [
      { id: 1, type: subgraphId, mode: 0, inputs: [], outputs: [{ links: [1] }] },
      { id: 2, type: 'ClipSink', mode: 0, inputs: [{ name: 'clip', link: 1 }], outputs: [] },
    ],
    links: [{ id: 1, origin_id: 1, origin_slot: 0, target_id: 2, target_slot: 0, type: 'CLIP' }],
    definitions: { subgraphs: [{
      id: subgraphId,
      inputNode: { id: -10 },
      outputNode: { id: -20 },
      inputs: [],
      outputs: [{ id: '60000000-0000-0000-0000-000000000005', name: 'clip', type: 'CLIP' }],
      nodes: [{ id: 8, type: 'ClipSource', inputs: [], outputs: [{ links: [2] }] }],
      links: [{ id: 2, origin_id: 8, origin_slot: 0, target_id: -20, target_slot: 0, type: 'CLIP' }],
    }] },
  }, info);
  assert.equal(result.ok, true);
  const sink = Object.values(result.prompt).find(node => node.class_type === 'ClipSink');
  assert.deepEqual(sink.inputs.clip, ['sg1__8', 0]);
});

test('supports named widget values from current graph-document serialization', () => {
  const info = {
    NamedTextNode: { input: { required: { text: ['STRING', { widget: true }] } } },
  };
  const result = convertComfyVisualWorkflow({
    version: 1,
    nodes: [{
      id: 42, type: 'NamedTextNode', mode: 0,
      inputs: [{ name: 'text', link: null }],
      widgets_values_named: { text: 'current named value' },
      outputs: [],
    }],
  }, info);
  assert.equal(inspectComfyWorkflow({ version: 1, nodes: [], state: {} }), 'visual');
  assert.equal(result.ok, true);
  assert.equal(result.prompt['42'].inputs.text, 'current named value');
});

test('accepts subgraph instance references stored in the subgraphs object map', () => {
  const subgraphId = '60000000-0000-0000-0000-000000000006';
  const info = { ClipSource: { input: { required: {} }, output: ['CLIP'] } };
  const result = convertComfyVisualWorkflow({
    nodes: [{ id: 91, type: 'subgraph-instance', inputs: [], outputs: [] }],
    links: [],
    subgraphs: { '91': { id: 91, subgraph_id: subgraphId } },
    definitions: { subgraphs: {
      [subgraphId]: {
        id: subgraphId, nodes: [{ id: 1, type: 'ClipSource', inputs: [], outputs: [] }],
      },
    } },
  }, info);
  assert.equal(result.ok, true);
  assert.equal(Object.values(result.prompt).filter(node => node.class_type === 'ClipSource').length, 1);
});

test('does not mutate original subgraph definition nodes during compatibility normalization', () => {
  const subgraphId = '60000000-0000-0000-0000-000000000007';
  const workflow = {
    nodes: [{ id: 1, type: subgraphId, inputs: [], outputs: [], widgets_values: [] }],
    links: [],
    definitions: { subgraphs: [{
      id: subgraphId, inputs: [], outputs: [],
      widgets: [{ id: 2, name: 'text' }],
      nodes: [{
        id: 2, type: 'CLIPTextEncode',
        inputs: [{ name: 'text', link: null }, { name: 'clip', link: null }],
        widgets_values: ['original'], outputs: [],
      }],
      links: [],
    }] },
  };
  const before = structuredClone(workflow);
  convertComfyVisualWorkflow(workflow, objectInfo);
  assert.deepEqual(workflow, before);
});
