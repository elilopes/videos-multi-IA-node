const CATEGORY_RULES = [
  ['video', /video|movie|film|frame.?interpol|vhs|wanvideo|ltxvideo|hunyuanvideo|videocombine|videoload|videosave/i],
  ['audio', /audio|sound|music|voice|speech|tts|stt|vocoder|wav|mp3|freesound/i],
  ['mask', /mask|inpaint|outpaint|segmentation|sam2|groundingdino|bria.?rmbg/i],
  ['control', /controlnet|pose|depth|canny|edge|lineart|normal|flow|ipadapter|conditioning|guidance|pulid|instantid/i],
  ['postprocessing', /upscale|upscal|restore|sharpen|denoise|color.?correct|film.?grain|resize|crop|composite|blend|detailer|face.?restore/i],
  ['image', /image|latent|pixels|ksampler|checkpoint|lora|vae|clip|unet|diffusion|loadimage|saveimage/i],
];
const VALID_CATEGORIES = new Set(['image','video','audio','mask','control','postprocessing','model','utility','other']);

function isRecord(value) { return Boolean(value && typeof value === 'object' && !Array.isArray(value)); }
function inputDescriptor(name, value, required) {
  const tuple = Array.isArray(value) ? value : [value];
  const config = isRecord(tuple[1]) ? tuple[1] : {};
  const first = tuple[0];
  const choices = Array.isArray(first) ? first : null;
  const type = choices ? 'COMBO' : String(first ?? 'UNKNOWN');
  return {
    name, type, required, widget: !config.forceInput && (choices !== null || ['INT','FLOAT','STRING','BOOLEAN'].includes(type)),
    forceInput: Boolean(config.forceInput), choices,
    default: config.default, min: config.min, max: config.max, step: config.step,
    multiline: Boolean(config.multiline), tooltip: config.tooltip || config.display_name || null,
    raw: tuple,
  };
}
function classifyNode(classType, schema) {
  const haystack = [classType, schema?.display_name, schema?.category, schema?.description, ...(schema?.output || [])].filter(Boolean).join(' ');
  const category = String(schema?.category || '').toLowerCase();
  if (/upscale|upscal|restore|sharpen|denoise|color.?correct|film.?grain|resize|crop|composite|blend|detailer|face.?restore/i.test(haystack)) return 'postprocessing';
  if (/model|loaders|checkpoints|loras|vae|text.?encoders/.test(category) || /checkpoint|loraloader|vaeloader|unetloader|cliploader/i.test(classType)) return 'model';
  for (const [name, pattern] of CATEGORY_RULES) if (pattern.test(haystack)) return name;
  if (/utils?|math|logic|debug|primitive|workflow/i.test(category)) return 'utility';
  return 'other';
}
export function normalizeComfyNodeCatalog(objectInfo, { runtime = 'selected', generatedAt = new Date().toISOString() } = {}) {
  if (!isRecord(objectInfo) || !Object.keys(objectInfo).length) throw Object.assign(new Error('Resposta /object_info inválida ou vazia.'), { status: 502, code: 'COMFYUI_OBJECT_INFO_INVALID' });
  const nodes = Object.entries(objectInfo).filter(([id, schema]) => typeof id === 'string' && isRecord(schema)).map(([id, schema]) => {
    const required = isRecord(schema.input?.required) ? schema.input.required : {};
    const optional = isRecord(schema.input?.optional) ? schema.input.optional : {};
    const inputs = [...Object.entries(required).map(([name,value])=>inputDescriptor(name,value,true)), ...Object.entries(optional).map(([name,value])=>inputDescriptor(name,value,false))];
    return {
      id, name: schema.display_name || schema.name || id, category: classifyNode(id,schema),
      comfyCategory: schema.category || 'uncategorized', description: schema.description || '',
      module: schema.python_module || schema.module || null,
      inputs, outputs: (Array.isArray(schema.output) ? schema.output : []).map((type,index)=>({index,type:String(type),name:schema.output_name?.[index] || null,tooltip:schema.output_tooltips?.[index] || null})),
      outputNode: Boolean(schema.output_node), deprecated: Boolean(schema.deprecated), experimental: Boolean(schema.experimental),
      inputCount: inputs.length, outputCount: Array.isArray(schema.output) ? schema.output.length : 0,
      raw: schema,
    };
  }).sort((a,b)=>a.id.localeCompare(b.id));
  const counts = Object.fromEntries([...VALID_CATEGORIES].map(category=>[category,nodes.filter(node=>node.category===category).length]));
  return { runtime, generatedAt, total: nodes.length, counts, nodes };
}
export function queryComfyNodeCatalog(catalog, { search = '', category = 'all', page = 1, pageSize = 50 } = {}) {
  const term = String(search).trim().toLowerCase();
  const selected = category === 'all' || !VALID_CATEGORIES.has(category) ? null : category;
  const filtered = catalog.nodes.filter(node => (!selected || node.category===selected) && (!term || [node.id,node.name,node.description,node.comfyCategory,node.module,...node.inputs.map(input=>input.name),...node.outputs.map(output=>output.type)].join(' ').toLowerCase().includes(term)));
  const size = Math.max(1,Math.min(100,Number(pageSize)||50));
  const currentPage = Math.max(1,Math.min(Math.ceil(filtered.length/size)||1,Number(page)||1));
  return { total:filtered.length,page:currentPage,pageSize:size,pages:Math.ceil(filtered.length/size),nodes:filtered.slice((currentPage-1)*size,currentPage*size) };
}
export function diagnoseComfyWorkflowNodes(workflow, catalog, { format = 'auto' } = {}) {
  if (!isRecord(workflow)) throw Object.assign(new Error('Workflow deve ser um objeto JSON.'), { status:400, code:'INVALID_WORKFLOW' });
  const visualNodes = Array.isArray(workflow.nodes) ? workflow.nodes : null;
  const definitions = workflow.definitions?.subgraphs;
  const definitionList = Array.isArray(definitions) ? definitions : isRecord(definitions) ? Object.values(definitions) : [];
  const definitionIds = new Set(definitionList.filter(isRecord).map(item=>String(item.id || item.uuid || '')));
  const entries = [];
  const seenGraphs = new Set();
  const collect = (nodes, graphKey) => {
    if (!Array.isArray(nodes) || seenGraphs.has(graphKey)) return;
    seenGraphs.add(graphKey);
    for (const node of nodes) {
      if (!isRecord(node)) continue;
      const type = String(node.type || node.class_type || '');
      if (type && !definitionIds.has(type)) entries.push({id:String(node.id ?? ''),type});
      const childId = String(node.type || node.subgraphId || node.properties?.['ue_properties']?.widget_ue_connectable || '');
      if (childId && definitionIds.has(childId)) {
        const child = definitionList.find(item=>String(item.id || item.uuid || '')===childId);
        collect(child?.nodes,childId);
      }
    }
  };
  if (visualNodes) {
    collect(visualNodes,'root');
    for (const definition of definitionList) collect(definition?.nodes,String(definition?.id || definition?.uuid || 'definition'));
  } else {
    const apiGraph = isRecord(workflow.prompt) ? workflow.prompt : workflow;
    for (const [id,node] of Object.entries(apiGraph)) if(isRecord(node)) entries.push({id,type:String(node.class_type || node.type || '')});
  }
  const installed = new Set(catalog.nodes.map(node => node.id));
  const unique = new Map();
  for (const item of entries) if(item.type && !installed.has(item.type)) unique.set(item.type,{nodeType:item.type,nodeIds:[...(unique.get(item.type)?.nodeIds||[]),item.id].filter(Boolean)});
  return { status:'complete',format:format==='auto'?(visualNodes?'visual':'api'):format,checkedNodes:entries.length,missingCount:unique.size,missing:[...unique.values()].sort((a,b)=>a.nodeType.localeCompare(b.nodeType)).map(item=>({...item,suggestion:'Verifique o pacote custom node que registra esta classe e reinicie o ComfyUI.'})) };
}
export function createComfyNodeCatalogService({ fetchObjectInfo, ttlMs = 60_000, now = () => Date.now() }) {
  const cache = new Map();
  const inFlight = new Map();
  return {
    async get({ refresh = false, runtime = 'selected', baseUrl = '' } = {}) {
      const key = String(baseUrl || runtime || 'selected');
      const previous = cache.get(key);
      if (!refresh && previous && now()-previous.cachedAt < ttlMs) return {...previous.catalog,cache:{hit:true,stale:false}};
      if (inFlight.has(key)) return inFlight.get(key);
      const operation = (async()=>{
        try {
          const objectInfo = await fetchObjectInfo({ baseUrl });
          const next = normalizeComfyNodeCatalog(objectInfo,{runtime});
          cache.set(key,{catalog:next,cachedAt:now()});
          return {...next,cache:{hit:false,stale:false}};
        } catch(error) {
          if(previous) return {...previous.catalog,cache:{hit:true,stale:true},warning:'Runtime indisponível; exibindo o último inventário válido.'};
          throw error;
        } finally { inFlight.delete(key); }
      })();
      inFlight.set(key,operation);
      return operation;
    },
    clear(){cache.clear();},
  };
}
