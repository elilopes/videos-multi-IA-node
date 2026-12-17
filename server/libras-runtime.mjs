import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

const bad=(message,status=409)=>Object.assign(new Error(message),{status});
const MAX_TEXT=30000;
const MAX_CORPUS_BYTES=80*1024*1024;
const DATASET={
 id:'pt-br2libras-gloss',
 version:'1',
 doi:'10.17632/ryj88ckjww.1',
 license:'CC BY-SA 4.0',
 url:'https://data.mendeley.com/datasets/ryj88ckjww/1',
 authors:['Manuella Lima','Daniel França','Diego Silva','Dilainne Albuquerque','Daniel Lacerda','Rostand Costa','Guido Souza Filho','Tiago Araújo']
};

function normalize(value){
 return String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('pt-BR').replace(/[^\p{L}\p{N}\s]/gu,' ').replace(/\s+/g,' ').trim();
}
function parseCsv(source){
 const rows=[];let row=[],field='',quoted=false;
 for(let i=0;i<source.length;i++){
  const ch=source[i];
  if(quoted){if(ch==='"'&&source[i+1]==='"'){field+='"';i++;}else if(ch==='"')quoted=false;else field+=ch;}
  else if(ch==='"')quoted=true;
  else if(ch===','){row.push(field);field='';}
  else if(ch==='\n'){row.push(field);if(row.some(x=>x.trim()))rows.push(row);row=[];field='';}
  else if(ch!=='\r')field+=ch;
 }
 if(quoted)throw bad('CSV inválido: campo entre aspas não foi fechado.',400);
 if(field.length||row.length){row.push(field);if(row.some(x=>x.trim()))rows.push(row);}
 if(rows.length<2)throw bad('O CSV não contém linhas de dados.',400);
 const headers=rows.shift().map(x=>x.replace(/^\uFEFF/,'').trim().toLocaleLowerCase('pt-BR'));
 const pt=headers.indexOf('pt-br'),gloss=headers.indexOf('libras-gloss');
 if(pt<0||gloss<0)throw bad('CSV incompatível. Esperado cabeçalho pt-br,libras-gloss.',400);
 const entries=[];
 for(const values of rows){
  const source=String(values[pt]||'').trim(),target=String(values[gloss]||'').trim(),key=normalize(source);
  if(key&&target)entries.push({key,source,gloss:target});
 }
 if(!entries.length)throw bad('Nenhum par português–glosa válido foi encontrado.',400);
 return entries;
}
function similarity(a,b){
 const aa=new Set(normalize(a).split(' ').filter(x=>x.length>2)),bb=new Set(normalize(b).split(' ').filter(x=>x.length>2));
 if(!aa.size||!bb.size)return 0;
 let common=0;for(const word of aa)if(bb.has(word))common++;
 return common/(aa.size+bb.size-common);
}
function splitSentences(text){
 return text.match(/[^.!?]+[.!?]?/gu)?.map(x=>x.trim()).filter(Boolean)||[text.trim()];
}

export function createLibrasRuntime({adapter=null,corpusPath=path.resolve('data/libras/pt-br2libras-gloss.csv')}={}){
 let entries=[],lookup=new Map(),loaded=false,loadError=null;
 const initialize=async()=>{
  try{const source=await fs.readFile(corpusPath,'utf8');entries=parseCsv(source);lookup=new Map();for(const entry of entries)if(!lookup.has(entry.key))lookup.set(entry.key,entry);loaded=true;loadError=null;}
  catch(error){if(error.code==='ENOENT'){entries=[];lookup=new Map();loaded=false;loadError=null;}else{loadError=error.message;loaded=false;}}
  return status();
 };
 const status=()=>({
  enabled:Boolean((adapter&&adapter.license?.commercialUse===true&&adapter.license?.animationAssetsCleared===true&&adapter.rigProfile==='multiai-upper-body-v1')||loaded),
  provider:adapter?.id||(loaded?'vlibrasbd-corpus-exact':'corpus-not-installed'),
  state:loaded?'corpus-ready-exact-match':adapter?'awaiting-license-and-rig-validation':'awaiting-approved-provider-and-corpus',
  targetLanguage:'pt-BR-LIBRAS',
  rigProfile:'multiai-upper-body-v1',
  corpus:{installed:loaded,entries:entries.length,source:DATASET.id,version:DATASET.version,license:DATASET.license,doi:DATASET.doi,authors:DATASET.authors},
  error:loadError,
  animation:{available:Boolean(adapter?.license?.animationAssetsCleared),state:adapter?.license?.animationAssetsCleared?'adapter-assets-authorized':'awaiting-authorized-libras-animation-dictionary'},
  translationMode:loaded?'exact-corpus-lookup':'unavailable',
  warning:loaded?'Apenas correspondências exatas do corpus são apresentadas como glosa. Frases sem correspondência não recebem tradução inventada.':'Importe o CSV oficial do corpus pt-br2libras-gloss (CC BY-SA 4.0) para habilitar a busca de correspondências.'
 });
 const importCorpus=async(request)=>{
  const chunks=[];let size=0;
  for await(const chunk of request){size+=chunk.length;if(size>MAX_CORPUS_BYTES)throw bad('O corpus excede o limite de 80 MiB.',413);chunks.push(chunk);}
  const source=Buffer.concat(chunks).toString('utf8');
  const parsed=parseCsv(source);
  await fs.mkdir(path.dirname(corpusPath),{recursive:true});
  const temporary=corpusPath+'.'+process.pid+'.'+randomBytes(6).toString('hex')+'.tmp';
  await fs.writeFile(temporary,source,{encoding:'utf8',flag:'wx'});
  await fs.rename(temporary,corpusPath);
  entries=parsed;lookup=new Map();for(const entry of entries)if(!lookup.has(entry.key))lookup.set(entry.key,entry);
  loaded=true;loadError=null;
  return status();
 };
 const translate=async({projectId,text,language='pt-BR'})=>{
  if(typeof projectId!=='string'||! /^[a-zA-Z0-9_-]{1,128}$/.test(projectId))throw bad('Projeto inválido.',400);
  if(typeof text!=='string'||!text.trim()||text.length>MAX_TEXT)throw bad('Texto vazio ou acima do limite de 30.000 caracteres.',400);
  if(language!=='pt-BR'&&language!=='pt')throw bad('O corpus disponível aceita somente texto de origem em português brasileiro.',400);
  if(!loaded&&adapter&&adapter.license?.commercialUse===true&&adapter.license?.animationAssetsCleared===true&&adapter.rigProfile==='multiai-upper-body-v1'){
   const result=await adapter.translate({projectId,text:text.trim(),sourceLanguage:language,targetLanguage:'pt-BR-LIBRAS'});
   if(!result||!Array.isArray(result.segments)||!result.segments.length)throw bad('O provedor não retornou segmentos de sinais válidos.',422);
   const segments=result.segments.map((segment,index)=>{
    const start=Number(segment.start),end=Number(segment.end);
    if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start||typeof segment.gloss!=='string'||!segment.gloss.trim()||typeof segment.animationClipId!=='string'||!segment.animationClipId.trim())throw bad('Segmento LIBRAS inválido na posição '+index+'.',422);
    return {start,end,gloss:segment.gloss,animationClipId:segment.animationClipId,nonManualMarkers:Array.isArray(segment.nonManualMarkers)?segment.nonManualMarkers:[]};
   });
   return {provider:adapter.id,language:'pt-BR-LIBRAS',rigProfile:'multiai-upper-body-v1',segments,reviewRequired:true,animationReady:true};
  }
  if(!loaded)throw bad('O corpus LIBRAS ainda não foi instalado. Importe o CSV pt-br2libras-gloss para habilitar a tradução por correspondência exata.',409);
  const sentences=splitSentences(text.trim());let cursor=0;
  const segments=sentences.map((sentence,index)=>{
   const key=normalize(sentence),match=lookup.get(key);
   const duration=Math.max(1.2,normalize(sentence).split(' ').length*.38);
   const start=Number(cursor.toFixed(3));cursor+=duration;
   if(match)return {index,start,end:Number(cursor.toFixed(3)),sourceText:sentence,gloss:match.gloss,match:'exact',animationClipId:null};
   const suggestions=entries.map(entry=>({entry,score:similarity(sentence,entry.source)})).sort((a,b)=>b.score-a.score).slice(0,3).filter(x=>x.score>=.3).map(x=>({sourceText:x.entry.source,gloss:x.entry.gloss,similarity:Number(x.score.toFixed(3))}));
   return {index,start,end:Number(cursor.toFixed(3)),sourceText:sentence,gloss:null,match:'unmatched',suggestions,animationClipId:null};
  });
  return {provider:'vlibrasbd-corpus-exact',language:'pt-BR-LIBRAS',rigProfile:null,segments,reviewRequired:true,animationReady:false,translationMode:'exact-corpus-lookup',timing:'estimated-for-review',source:{...DATASET},notice:'A saída é glosa textual recuperada do corpus, não animação nem tradução livre generalizada. Revise com profissional fluente em LIBRAS.'};
 };
 return {initialize,status,importCorpus,translate};
}
