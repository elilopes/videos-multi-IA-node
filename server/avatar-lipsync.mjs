import { promises as fs } from 'node:fs';
import path from 'node:path';

const SAFE_ID=/^[a-zA-Z0-9_-]{1,128}$/;
const ENGINES={
  musetalk:{id:'musetalk',name:'MuseTalk',repository:'https://github.com/TMElyralab/MuseTalk',license:'MIT',tasks:['image-audio','video-audio'],description:'Sincronização labial em retratos e vídeos; opção prioritária para dublagem.'},
  echomimic_v3:{id:'echomimic_v3',name:'EchoMimicV3',repository:'https://github.com/antgroup/echomimic_v3',license:'Apache-2.0',tasks:['image-audio'],description:'Avatar falante a partir de imagem, com animação facial e corporal conforme o pipeline.'},
  latentsync:{id:'latentsync',name:'LatentSync',repository:'https://github.com/bytedance/LatentSync',license:'Apache-2.0',tasks:['video-audio'],description:'Sincronização labial de vídeo baseada em difusão latente.'},
  sadtalker:{id:'sadtalker',name:'SadTalker',repository:'https://github.com/OpenTalker/SadTalker',license:'license-review',tasks:['image-audio'],description:'Alternativa para retrato falante; verificar licença dos pesos e uso pretendido antes da distribuição.'}
};
const bad=(message,status=400)=>Object.assign(new Error(message),{status});
export function createAvatarLipSyncService({modelsRoot}){
 const root=path.resolve(modelsRoot);
 const catalog=()=>Object.values(ENGINES).map(({id,name,repository,license,tasks,description})=>({id,name,repository,license,tasks,description}));
 const preflight=async input=>{
  const engine=ENGINES[String(input?.engine||'')];if(!engine)throw bad('Motor de avatar/lipsync desconhecido.');
  const task=String(input.task||'');
  if(!engine.tasks.includes(task))throw bad(engine.name+' não declara suporte à operação '+task+'.');
  if(!SAFE_ID.test(String(input.projectId||'')))throw bad('projectId inválido.');
  const modelDir=path.resolve(root,engine.id);
  if(!modelDir.startsWith(root+path.sep))throw bad('Diretório de modelo inválido.');
  let manifest=null,installed=false;
  try{
   manifest=JSON.parse(await fs.readFile(path.join(modelDir,'multiai-model.json'),'utf8'));
   installed=manifest.modelId===engine.id&&Array.isArray(manifest.files)&&manifest.files.length>0;
  }catch{}
  let runner=null;
  try{const config=JSON.parse(await fs.readFile(path.join(modelDir,'multiai-avatar-runtime.json'),'utf8'));if(typeof config.runner==='string'&&config.runner.trim())runner=config.runner;}catch{}
  const ready=installed&&Boolean(runner);
  const checks=[
   {id:'weights',label:'Pesos do modelo',status:installed?'ready':'missing'},
   {id:'runner',label:'Adaptador de inferência',status:runner?'ready':'missing'},
   {id:'license',label:'Licença',status:engine.license==='license-review'?'review':'declared'}
  ];
  return {engine:engine.id,task,ready,status:ready?'ready':'not-installed',checks,modelDirectory:modelDir,runnerConfigured:Boolean(runner),message:ready?'Pesos e adaptador declarados encontrados. A execução ainda depende de validar o ambiente Python/CUDA e os arquivos de entrada.':'Runtime ainda não está pronto. Instale os pesos oficiais e configure o adaptador de inferência antes de gerar.',requirements:{repository:engine.repository,license:engine.license,modelManifest:'multiai-model.json',runtimeConfig:'multiai-avatar-runtime.json'}};
 };
 return {catalog,preflight};
}
