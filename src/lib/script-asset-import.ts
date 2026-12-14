import { db, makeId, now } from './db';
import type { Character, Scene } from './types';

type ImportOptions={projectId:string;documentId:string;result:any;includeCharacters:boolean;includeLocations:boolean;includeProps:boolean;includeOtherAssets:boolean;includeScenes:boolean};
const text=(value:unknown)=>typeof value==='string'?value.trim():value==null?'':String(value).trim();
const nameOf=(value:any)=>text(typeof value==='string'?value:value?.name||value?.title);
const norm=(value:string)=>value.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const asList=(value:any):any[]=>Array.isArray(value)?value:[];
const describe=(value:any)=>text(value?.description||value?.summary||value?.details||value?.notes||value?.appearance||value?.purpose);
const categoryMap=[['wardrobe','wardrobe'],['vehicles','vehicle'],['creatures','creature'],['visualEffects','visualEffect'],['soundEffects','soundEffect'],['music','music'],['specialRequirements','specialRequirement']] as const;

export async function importScriptAssets(options:ImportOptions){
 const {projectId,documentId,result}=options;
 const created={characters:0,assets:0,scenes:0,reusedCharacters:0,reusedAssets:0};
 const characterRecords=asList(result?.characters);
 const locationRecords=options.includeLocations?asList(result?.locations):[];
 const propRecords=options.includeProps?asList(result?.props):[];
 const otherRecords=options.includeOtherAssets?categoryMap.flatMap(([key,category])=>asList(result?.[key]).map(item=>({item,category}))):[];
 const existingCharacters=await db.characters.where('projectId').equals(projectId).toArray();
 const existingAssets=await db.projectAssets.where('projectId').equals(projectId).toArray();
 const characterByName=new Map(existingCharacters.map(c=>[norm(c.name),c]));
 const assetByKey=new Map(existingAssets.map(a=>[a.category+'|'+norm(a.name),a]));
 const characterIds=new Map<string,string>();
 const assetIds=new Map<string,string>();
 await db.transaction('rw',db.characters,db.characterVersions,db.contextMemories,db.projectAssets,db.scenes,db.projectEvents,async()=>{
  if(options.includeCharacters)for(const item of characterRecords){
   const name=nameOf(item);if(!name)continue;
   const key=norm(name);let character=characterByName.get(key);
   if(character){created.reusedCharacters++;characterIds.set(key,character.id);continue;}
   const description=describe(item);
   const appearance=text(item?.appearance||item?.visualDescription||description);
   const bodyDescription=text(item?.bodyDescription||item?.body);
   const wardrobe=text(item?.wardrobe||item?.costume);
   const personality=text(item?.personality);
   const behavior=text(item?.behavior||item?.mannerisms);
   const continuityNotes=text(item?.continuityNotes||item?.arc||item?.evolution);
   character={id:makeId(),projectId,name,description,visualIdentity:[appearance,bodyDescription,wardrobe].filter(Boolean).join('; ')||description,appearance,bodyDescription,wardrobe,personality,behavior,continuityNotes,visualVersion:1,updatedAt:now()} as Character;
   await db.characters.add(character);created.characters++;characterByName.set(key,character);characterIds.set(key,character.id);
   await db.characterVersions.add({id:makeId(),projectId,characterId:character.id,version:1,changeType:'reference-image',title:'Personagem importado do roteiro: '+name,before:{},after:{...character},evidenceMessageIds:[],evidence:[],createdAt:now()});
   await db.contextMemories.add({id:makeId(),projectId,title:'Ficha de continuidade: '+name,content:['Aparência: '+appearance,'Corpo: '+bodyDescription,'Figurino: '+wardrobe,'Personalidade: '+personality,'Comportamento: '+behavior,'Evolução/continuidade: '+continuityNotes].join('\\n'),category:'personagem',priority:'high',updatedAt:now()});
   await db.projectEvents.add({id:makeId(),projectId,type:'character.imported-from-script',title:'Personagem importado: '+name,description:description.slice(0,240),entityId:character.id,entityType:'character',createdAt:now(),metadata:{scriptDocumentId:documentId}});
  }
  const addAsset=async(item:any,category:'location'|'prop'|'wardrobe'|'vehicle'|'creature'|'visualEffect'|'soundEffect'|'music'|'specialRequirement')=>{
   const name=nameOf(item);if(!name)return;
   const key=category+'|'+norm(name);const existing=assetByKey.get(key);
   if(existing){created.reusedAssets++;assetIds.set(key,existing.id);return;}
   const record={id:makeId(),projectId,category,name,description:describe(item),sourceScriptId:documentId,sourceKey:key,sceneNames:asList(item?.scenes).map(text).filter(Boolean),metadata:{importance:text(item?.importance),notes:text(item?.notes)},createdAt:now(),updatedAt:now()};
   await db.projectAssets.add(record);assetByKey.set(key,record);assetIds.set(key,record.id);created.assets++;
   await db.projectEvents.add({id:makeId(),projectId,type:'project-asset.imported-from-script',title:'Ativo importado: '+name,description:record.description.slice(0,240),entityId:record.id,entityType:'projectAsset',createdAt:now(),metadata:{category,scriptDocumentId:documentId}});
  };
  if(options.includeLocations)for(const item of locationRecords)await addAsset(item,'location');
  if(options.includeProps)for(const item of propRecords)await addAsset(item,'prop');
  for(const entry of otherRecords)await addAsset(entry.item,entry.category);
  if(options.includeScenes)for(let i=0;i<asList(result?.scenes).length;i++){
   const item=result.scenes[i];const number=Number(item?.scene||item?.number||i+1);const title=text(item?.heading||item?.title)||'Cena '+String(number).padStart(2,'0');
   const existing=await db.scenes.where('projectId').equals(projectId).filter(s=>s.scriptDocumentId===documentId&&s.sceneNumber===number).first();
   if(existing)continue;
   const sceneCharacterIds=asList(item?.characters).map(nameOf).map(n=>characterIds.get(norm(n))||characterByName.get(norm(n))?.id).filter((id):id is string=>Boolean(id));
   const linkedAssetIds:string[]=[];
   for(const location of asList(item?.locations)){const key='location|'+norm(nameOf(location));const id=assetIds.get(key)||assetByKey.get(key)?.id;if(id)linkedAssetIds.push(id);}
   for(const required of asList(item?.requiredAssets)){const n=nameOf(required);const match=[...assetByKey.entries()].find(([key])=>key.endsWith('|'+norm(n)));if(match)linkedAssetIds.push(match[1].id);}
   const dialogue=asList(item?.dialogue).map(d=>({character:text(d?.character),line:text(d?.line)})).filter(d=>d.character||d.line);
   const summary=text(item?.summary||item?.action||item?.description);
   const synopsis=[summary,dialogue.length?'Diálogos: '+dialogue.map(d=>d.character+': '+d.line).join(' | '):'',text(item?.productionNotes)?'Notas de produção: '+text(item.productionNotes):''].filter(Boolean).join('\\n\\n');
   const linkedAssets=[...assetByKey.values()].filter(asset=>linkedAssetIds.includes(asset.id));
   const characterContext=sceneCharacterIds.map(id=>characterByName.values()).flatMap(values=>[...values]).filter(character=>sceneCharacterIds.includes(character.id)).map(character=>character.name+': '+[character.appearance||character.description,character.bodyDescription,character.wardrobe].filter(Boolean).join('; '));
   const assetContext=linkedAssets.map(asset=>asset.category+' — '+asset.name+(asset.description?': '+asset.description:''));
   const enrichedSynopsis=[synopsis,characterContext.length?'Personagens e continuidade: '+characterContext.join(' | '):'',assetContext.length?'Ativos e cenários vinculados: '+assetContext.join(' | '):''].filter(Boolean).join('\\n\\n');
   const scene:Scene={id:makeId(),projectId,title,synopsis:enrichedSynopsis,status:'draft',characterIds:[...new Set(sceneCharacterIds)],createdAt:now(),scriptDocumentId:documentId,sceneNumber:number,assetIds:[...new Set(linkedAssetIds)],dialogue,productionNotes:text(item?.productionNotes),locationDescription:asList(item?.locations).map(nameOf).filter(Boolean).join(', ')};
   await db.scenes.add(scene);created.scenes++;
   await db.projectEvents.add({id:makeId(),projectId,type:'scene.imported-from-script',title:'Cena adicionada ao storyboard: '+title,description:synopsis.slice(0,240),entityId:scene.id,entityType:'scene',createdAt:scene.createdAt,metadata:{scriptDocumentId:documentId,sceneNumber:number,assetIds:scene.assetIds}});
  }
 });
 return created;
}
