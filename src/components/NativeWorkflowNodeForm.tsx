import { useMemo } from 'react';

type WorkflowNode={id:string;type:string;inputs:Record<string,unknown>};
type CatalogNode={type:string;category:string;title:string;inputs?:Record<string,{type?:string|string[];required?:boolean}>};
type ModelOption={id?:string;name?:string;path:string;verified?:boolean};
type Field={key:string;label:string;kind:'text'|'textarea'|'number'|'select'|'boolean'|'model'|'video'|'lines'|'keyvalue';required?:boolean;min?:number;max?:number;step?:number;placeholder?:string;help?:string;options?:Array<{value:string;label:string}>};
const options=(values:string[])=>values.map(value=>({value,label:value}));
const commonSampling:Field[]=[
 {key:'prompt',label:'Prompt positivo',kind:'textarea',placeholder:'Descreva o vídeo…',help:'Pode permanecer vazio quando o prompt vier de uma conexão.'},
 {key:'negativePrompt',label:'Prompt negativo',kind:'textarea',placeholder:'Elementos a evitar…'},
 {key:'steps',label:'Passos de inferência',kind:'number',min:1,max:200,step:1},
 {key:'cfg',label:'Guidance scale (CFG)',kind:'number',min:0,max:30,step:.1},
 {key:'seed',label:'Seed (-1 = aleatória)',kind:'number',min:-1,step:1},
 {key:'sampler',label:'Sampler',kind:'select',options:options(['euler','euler_a','heun','dpm++','ddim','unipc'])},
 {key:'scheduler',label:'Scheduler',kind:'select',options:options(['default','normal','karras','exponential','sgm_uniform','simple','ddim_uniform'])},
 {key:'controlnetScale',label:'Intensidade do controle',kind:'number',min:0,max:2,step:.05},
 {key:'device',label:'Dispositivo',kind:'select',options:options(['auto','cpu','cuda','mps'])},
 {key:'dtype',label:'Precisão',kind:'select',options:options(['float16','bfloat16','float32'])},
 {key:'offload',label:'Offload de memória',kind:'select',options:options(['none','model','sequential'])},
 {key:'quantization',label:'Quantização',kind:'select',options:options(['none','int8','int4'])},
];
const fields:Record<string,Field[]>={
 'core.constant':[{key:'value',label:'Valor constante',kind:'text'}],
 'core.string':[{key:'value',label:'Texto',kind:'textarea',required:true}],
 'core.number':[{key:'value',label:'Valor',kind:'number',required:true},{key:'min',label:'Mínimo',kind:'number'},{key:'max',label:'Máximo',kind:'number'}],
 'core.boolean':[{key:'value',label:'Valor booleano',kind:'boolean'}],
 'core.array':[{key:'items',label:'Itens (um por linha)',kind:'lines',help:'Cada linha será um elemento do array.'}],
 'core.concat':[{key:'separator',label:'Texto inicial',kind:'text'},{key:'joinWith',label:'Separador',kind:'text'}],
 'core.select':[{key:'key',label:'Chave de entrada',kind:'text',required:true},{key:'default',label:'Valor padrão',kind:'text'}],
 'core.merge':[{key:'base',label:'Campos do objeto base',kind:'keyvalue',help:'Edite cada chave e valor sem precisar escrever JSON.'}],
 'core.switch':[{key:'condition',label:'Condição',kind:'boolean'},{key:'whenTrue',label:'Valor se verdadeiro',kind:'text'},{key:'whenFalse',label:'Valor se falso',kind:'text'}],
 'core.math':[{key:'a',label:'Operando A',kind:'number',required:true},{key:'operation',label:'Operação',kind:'select',required:true,options:[{value:'add',label:'Somar'},{value:'subtract',label:'Subtrair'},{value:'multiply',label:'Multiplicar'},{value:'divide',label:'Dividir'}]},{key:'b',label:'Operando B',kind:'number',required:true}],
 'core.output':[{key:'value',label:'Valor de saída',kind:'text'}],
 'model.checkpoint.load':[{key:'model',label:'Modelo / checkpoint',kind:'model',required:true},{key:'modelId',label:'Adaptador de arquitetura',kind:'select',options:[{value:'',label:'Automático / pipeline genérico'},...['cog2','cog5','cog15','svd','wan','wan-vace','hunyuan','ltx','animatediff-controlnet'].map((value)=>({value,label:({cog2:'CogVideoX 2B',cog5:'CogVideoX 5B',cog15:'CogVideoX 1.5',svd:'Stable Video Diffusion',wan:'Wan T2V','wan-vace':'Wan VACE',hunyuan:'HunyuanVideo',ltx:'LTX-Video','animatediff-controlnet':'AnimateDiff + ControlNet'} as Record<string,string>)[value]}))]}],
 'model.lora.stack':[],
 'model.lora.apply':[{key:'lora',label:'Arquivo LoRA',kind:'model',required:true},{key:'scale',label:'Peso / strength',kind:'number',min:0,max:2,step:.05}],
 'model.vae.load':[{key:'vae',label:'VAE',kind:'model',required:true}],
 'model.controlnet.load':[{key:'controlnet',label:'Pesos ControlNet',kind:'model',required:true},{key:'adapter',label:'Adaptador',kind:'select',options:[{value:'animatediff-controlnet',label:'AnimateDiff ControlNet'}],help:'Controles CogVideoX Fun e Wan VACE são entradas de vídeo de controle, não checkpoints ControlNet.'}],
 'model.motion_adapter.load':[{key:'motionAdapter',label:'Motion Adapter',kind:'model',required:true}],
 'video.control.load':[{key:'path',label:'Vídeo de controle',kind:'video',required:true}],
 'image.load':[{key:'path',label:'Imagem de referência',kind:'model',required:true}],
 'sampling.k_sampler':commonSampling,
 'sampling.config':[
  {key:'steps',label:'Passos',kind:'number',min:1,max:200,step:1},
  {key:'guidanceScale',label:'Guidance scale',kind:'number',min:0,max:30,step:.1},
  {key:'seed',label:'Seed (-1 = aleatória)',kind:'number',min:-1,step:1},
  {key:'sampler',label:'Sampler',kind:'select',options:options(['euler','euler_a','heun','dpm++','ddim','unipc'])},
  {key:'scheduler',label:'Scheduler',kind:'select',options:options(['default','normal','karras','exponential','sgm_uniform','simple','ddim_uniform'])},
 ],
 'text.encode':[{key:'text',label:'Texto do prompt',kind:'textarea',required:true}],
 'conditioning.prompt':[{key:'text',label:'Texto do prompt',kind:'textarea',required:true}],
 'conditioning.combine':[{key:'positive',label:'Prompt positivo',kind:'textarea',required:true},{key:'negative',label:'Prompt negativo',kind:'textarea'},{key:'prefix',label:'Prefixo',kind:'text'},{key:'suffix',label:'Sufixo',kind:'text'}],
 'video.settings':[{key:'width',label:'Largura (px)',kind:'number',min:8,max:8192,step:8},{key:'height',label:'Altura (px)',kind:'number',min:8,max:8192,step:8},{key:'frames',label:'Quantidade de frames',kind:'number',min:1,max:10000,step:1},{key:'fps',label:'FPS',kind:'number',min:1,max:120,step:1},{key:'duration',label:'Duração (s)',kind:'number',min:.1,max:3600,step:.1}],
 'video.generate':[
  ...commonSampling.filter(field=>!['prompt'].includes(field.key)),
  {key:'prompt',label:'Prompt positivo',kind:'textarea',placeholder:'Descreva o vídeo…'},
  {key:'negativePrompt',label:'Prompt negativo',kind:'textarea'},
  {key:'frames',label:'Quantidade de frames',kind:'number',min:1,max:10000,step:1},
  {key:'fps',label:'FPS',kind:'number',min:1,max:120,step:1},
  {key:'width',label:'Largura (px)',kind:'number',min:8,max:8192,step:8},
  {key:'height',label:'Altura (px)',kind:'number',min:8,max:8192,step:8},
 ],
};
function readValue(inputs:Record<string,unknown>,key:string){const value=inputs[key];return value===undefined||value===null?'':value;}
export default function NativeWorkflowNodeForm({node,catalogNode,models,onChange}:{node:WorkflowNode;catalogNode?:CatalogNode;models:ModelOption[];onChange:(inputs:Record<string,unknown>)=>void}){
 const modelList=useMemo(()=>models.filter(model=>model.path),[models]);
 const configured=fields[node.type]||Object.entries(catalogNode?.inputs||{}).map(([key,spec])=>({key,label:key,kind:(spec.type==='number'?'number':spec.type==='boolean'?'boolean':spec.type==='array'?'lines':'text') as Field['kind'],required:spec.required}));
 const update=(key:string,value:unknown)=>onChange({...node.inputs,[key]:value});
 const datalistId='native-models-'+node.id.replace(/[^a-z0-9]/gi,'');
 const loraItems=Array.isArray(node.inputs.loras)?node.inputs.loras as Array<{path?:string;weight?:number}>:[];
 return <div className="native-node-form">
  <div className="native-node-form-heading"><strong>{catalogNode?.title||node.type}</strong><small>{catalogNode?.category||'Operador'} · parâmetros tipados</small></div>
  {configured.map(field=>{
   const value=readValue(node.inputs,field.key);
   if(field.kind==='keyvalue'){
    let objectValue:Record<string,unknown>={};
    if(value&&typeof value==='object'&&!Array.isArray(value))objectValue=value as Record<string,unknown>;
    else if(typeof value==='string'){try{const parsed=JSON.parse(value);if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed))objectValue=parsed;}catch{}}
    const entries=Object.entries(objectValue);
    return <div className="native-node-field" key={field.key}><span>{field.label}</span>{entries.map(([entryKey,entryValue],index)=><div className="native-node-lora-row" key={index}><input aria-label="Chave" value={entryKey} placeholder="Chave" onChange={event=>{const next={...objectValue};delete next[entryKey];next[event.target.value]=entryValue;update(field.key,next);}}/><input aria-label="Valor" value={String(entryValue??'')} placeholder="Valor" onChange={event=>update(field.key,{...objectValue,[entryKey]:event.target.value})}/><button type="button" className="secondary-button" onClick={()=>{const next={...objectValue};delete next[entryKey];update(field.key,next);}}>Remover</button></div>)}<button type="button" className="secondary-button" onClick={()=>{let key='novoCampo',index=1;while(key in objectValue)key='novoCampo'+index++;update(field.key,{...objectValue,[key]:''});}}>Adicionar campo</button>{field.help&&<small>{field.help}</small>}</div>;
   }
   if(field.key==='base'&&field.kind==='textarea'){
    let display='';try{display=value?JSON.stringify(typeof value==='string'?JSON.parse(String(value)):value,null,2):'';}catch{display=String(value);}
    return <label className="native-node-field" key={field.key}><span>{field.label}</span><textarea rows={4} value={display} placeholder="{}" onChange={event=>{try{update(field.key,JSON.parse(event.target.value));}catch{update(field.key,event.target.value);}}}/>{field.help&&<small>{field.help}</small>}</label>;
   }
   return <label className="native-node-field" key={field.key}><span>{field.label}{field.required?' *':''}</span>
    {field.kind==='boolean'?<input type="checkbox" checked={value===true} onChange={event=>update(field.key,event.target.checked)}/>:null}
    {field.kind==='number'?<input type="number" value={value===''?'':String(value)} min={field.min} max={field.max} step={field.step??'any'} required={field.required} onChange={event=>update(field.key,event.target.value===''?'':Number(event.target.value))}/>:null}
    {field.kind==='select'?<select value={String(value||'')} onChange={event=>update(field.key,event.target.value)}><option value="">Padrão</option>{field.options?.map(option=><option key={option.value} value={option.value}>{option.label}</option>)}</select>:null}
    {field.kind==='model'||field.kind==='video'?<><input list={datalistId} value={String(value)} placeholder={field.placeholder||'Selecione na biblioteca ou informe o caminho relativo'} required={field.required} onChange={event=>update(field.key,event.target.value)}/><datalist id={datalistId}>{modelList.map(model=><option key={model.path} value={model.path}>{model.name||model.path}</option>)}</datalist></>:null}
    {field.kind==='text'?<input type="text" value={String(value)} placeholder={field.placeholder} required={field.required} onChange={event=>update(field.key,event.target.value)}/>:null}
    {field.kind==='textarea'?<textarea rows={4} value={String(value)} placeholder={field.placeholder} required={field.required} onChange={event=>update(field.key,event.target.value)}/>:null}
    {field.kind==='lines'?<textarea rows={4} value={Array.isArray(value)?value.map(item=>String(item)).join('\n'):String(value)} placeholder="Um item por linha" onChange={event=>update(field.key,event.target.value.split(/\r?\n/).filter(line=>line.length>0))}/>:null}
    {field.help&&<small>{field.help}</small>}
   </label>;
  })}
  {node.type==='model.lora.stack'&&<div className="native-node-lora-stack"><div className="native-node-form-heading"><strong>Adaptadores LoRA</strong><small>Até 8 arquivos · peso entre 0 e 2</small></div>{loraItems.map((item,index)=><div className="native-node-lora-row" key={index}><label className="native-node-field"><span>Arquivo LoRA {index+1}</span><input list={datalistId} value={item.path||''} onChange={event=>update('loras',loraItems.map((entry,i)=>i===index?{...entry,path:event.target.value}:entry))}/></label><label className="native-node-field"><span>Peso</span><input type="number" min="0" max="2" step=".05" value={item.weight??1} onChange={event=>update('loras',loraItems.map((entry,i)=>i===index?{...entry,weight:Number(event.target.value)}:entry))}/></label><button type="button" className="secondary-button" onClick={()=>update('loras',loraItems.filter((_,i)=>i!==index))}>Remover</button></div>)}<button type="button" className="secondary-button" disabled={loraItems.length>=8} onClick={()=>update('loras',[...loraItems,{path:'',weight:1}])}>Adicionar LoRA</button><datalist id={datalistId}>{modelList.map(model=><option key={model.path} value={model.path}>{model.name||model.path}</option>)}</datalist></div>}
  {!configured.length&&node.type!=='model.lora.stack'&&<p className="native-workflow-muted">Este operador não possui parâmetros locais. Conecte as entradas no grafo.</p>}
  <p className="native-node-form-footnote">As alterações são gravadas diretamente no workflow e incluídas no histórico de desfazer/refazer. A importação e exportação JSON continuam disponíveis no nível do workflow.</p>
 </div>;
}
