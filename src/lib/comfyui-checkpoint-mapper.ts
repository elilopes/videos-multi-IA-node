export type ComfyModelInventory = Record<string, string[]>;
const MODEL_ALIASES: Record<string, string[]> = {
  wan21: ['wan2.1', 'wan2_1', 'wan21'], 'wan21-14b': ['wan2.1', 'wan2_1', 'wan21'], wan22: ['wan2.2', 'wan2_2', 'wan22'], 'wan22-14b': ['wan2.2', 'wan2_2', 'wan22'],
  ltx096: ['ltxv-2b-0.9.6', 'ltx-0.9.6'], ltx098: ['ltxv-', 'ltx-0.9.8'], ltx2: ['ltx-2.5', 'ltx2.5'], ltx23: ['ltx-2.3', 'ltx2.3'],
  'minimax-h3': ['minimax-h3', 'minimax_h3', 'h3-'], hunyuan13: ['hunyuanvideo', 'hunyuan-video'], hunyuan15: ['hunyuanvideo-1.5', 'hunyuan_video_1.5'],
  mochi: ['mochi'], cog2: ['cogvideox-2b', 'cogvideox_2b'], cog5: ['cogvideox-5b', 'cogvideox_5b'], cog15: ['cogvideox1.5', 'cogvideox_1.5'],
  skyv1: ['skyreels'], skyv2: ['skyreels-v2', 'skyreels_v2'], skyv3: ['skyreels-v3', 'skyreels_v3'], skya: ['skyreels-a2', 'skyreels_a2'], skya1: ['skyreels-a1', 'skyreels_a1'],
  pyramid: ['pyramid-flow', 'pyramid_flow'], 'pyramid-mini': ['pyramid-flow-miniflux', 'miniflux'], svd: ['stable-video-diffusion', 'svd'], opensora: ['opensora', 'open-sora'], onlyflow: ['onlyflow']
};
export function configureComfyCheckpoints(workflow: Record<string, any>, modelId: string, inventory: ComfyModelInventory) {
  const terms = [modelId.toLowerCase(), ...(MODEL_ALIASES[modelId] || [])];
  const contains = (name: string) => terms.some(term => name.toLowerCase().includes(term));
  const next = JSON.parse(JSON.stringify(workflow)); let configured = 0; const unmatched: string[] = [];
  for (const [id, node] of Object.entries(next) as [string, any][]) {
    const type = String(node.class_type || ''); const inputs = node.inputs || {};
    const specs: Array<[string, string[]]> = [];
    if (type === 'CheckpointLoaderSimple') specs.push(['ckpt_name', inventory.checkpoints || []]);
    if (['UNETLoader', 'DiffusionModelLoader', 'ModelLoader', 'UNetLoader'].includes(type)) specs.push(['unet_name', [...(inventory.diffusion_models || []), ...(inventory.unet || [])]]);
    if (type === 'VAELoader') specs.push(['vae_name', inventory.vae || []]);
    if (type === 'CLIPLoader') specs.push(['clip_name', [...(inventory.text_encoders || []), ...(inventory.clip || [])]]);
    if (type === 'DualCLIPLoader') { const clips = [...(inventory.text_encoders || []), ...(inventory.clip || [])]; specs.push(['clip_name1', clips], ['clip_name2', clips]); }
    if (type === 'LoraLoader') specs.push(['lora_name', inventory.loras || []]);
    for (const [key, available] of specs) { if (!(key in inputs) || typeof inputs[key] !== 'string') continue; const match = available.find(contains); if (match) { inputs[key] = match; configured++; } else unmatched.push('#' + id + ' ' + type + '.' + key); }
  }
  return { workflow: next, configured, unmatched };
}