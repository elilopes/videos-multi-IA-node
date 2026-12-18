import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RefreshCw, ScanSearch, ShieldAlert } from 'lucide-react';
import { LIBRAS_RIG_FIELDS, LIBRAS_MORPH_FIELDS, suggestRigBoneMap, suggestRigMorphMap, type RigBoneDescriptor, type RigMorphDescriptor } from '../lib/libras-rig-mapper';

export type RigMorphBinding={id?:string;meshId:string;meshPath:string;target:string;index:number};
type Props={
 url:string;
 boneMap:Record<string,string>;
 boneNodeMap:Record<string,string>;
 morphMap:Record<string,RigMorphBinding>;
 onBoneMapChange:(value:Record<string,string>)=>void;
 onBoneNodeMapChange:(value:Record<string,string>)=>void;
 onMorphMapChange:(value:Record<string,RigMorphBinding>)=>void;
};
type Catalog={bones:RigBoneDescriptor[];morphs:RigMorphDescriptor[];boneObjects:Map<string,THREE.Bone>;model:THREE.Group;gltf:any};
const groups=[{id:'body',label:'Tronco, braços e cabeça'},{id:'leftHand',label:'Mão esquerda · 15 falanges'},{id:'rightHand',label:'Mão direita · 15 falanges'},{id:'face',label:'Ossos faciais'}] as const;
export default function LibrasRigEditor({url,boneMap,boneNodeMap,morphMap,onBoneMapChange,onBoneNodeMapChange,onMorphMapChange}:Props){
 const host=useRef<HTMLDivElement>(null);
 const [catalog,setCatalog]=useState<Catalog|null>(null),[activeGroup,setActiveGroup]=useState<typeof groups[number]['id']>('body');
 const [status,setStatus]=useState('Carregando avatar e analisando estrutura…'),[busy,setBusy]=useState(false),[selectedBoneId,setSelectedBoneId]=useState(''),[activeFieldKey,setActiveFieldKey]=useState('quadril');
 const [suggestions,setSuggestions]=useState<Record<string,{confidence:number;reason:string}>>({});
 const [scanVersion,setScanVersion]=useState(0);
 useEffect(()=>{
  if(!url)return;
  let alive=true,renderer:THREE.WebGLRenderer|undefined,controls:OrbitControls|undefined,helper:THREE.SkeletonHelper|undefined,draco:DRACOLoader|undefined,raf=0,handlePick:((event:MouseEvent)=>void)|undefined;
  const element=host.current;if(!element)return;
  const scene=new THREE.Scene();scene.background=new THREE.Color('#111827');
  const camera=new THREE.PerspectiveCamera(35,1,.01,1000);
  scene.add(new THREE.HemisphereLight(0xffffff,0x64748b,2));
  const keyLight=new THREE.DirectionalLight(0xffffff,2);keyLight.position.set(4,6,5);scene.add(keyLight);
  try{
   renderer=new THREE.WebGLRenderer({antialias:true,alpha:false});
   renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2));renderer.setSize(element.clientWidth||640,380);element.replaceChildren(renderer.domElement);
   controls=new OrbitControls(camera,renderer.domElement);controls.enableDamping=true;
  }catch(error){setStatus('WebGL indisponível: '+(error instanceof Error?error.message:String(error)));return;}
  const resize=()=>{if(!renderer)return;const w=Math.max(1,element.clientWidth),h=380;camera.aspect=w/h;camera.updateProjectionMatrix();renderer.setSize(w,h);};
  const observer=new ResizeObserver(resize);observer.observe(element);resize();
  draco=new DRACOLoader();draco.setDecoderPath('/draco/');
  const loader=new GLTFLoader();loader.setDRACOLoader(draco);
  setBusy(true);setStatus('Lendo nós, armature, ossos e morph targets…');
  void loader.loadAsync(url).then(gltf=>{
   if(!alive)return;
   const model=gltf.scene;scene.add(model);
   const bounds=new THREE.Box3().setFromObject(model),size=bounds.getSize(new THREE.Vector3()),center=bounds.getCenter(new THREE.Vector3());
   model.position.sub(center);model.updateMatrixWorld(true);const max=Math.max(size.x,size.y,size.z,.1),distance=max*2.5;
   camera.position.set(distance*.9,distance*.65,distance*1.15);camera.near=Math.max(.001,max/1000);camera.far=max*100;camera.updateProjectionMatrix();
   controls!.target.set(0,0,0);controls!.update();
   const bones:RigBoneDescriptor[]=[],morphs:RigMorphDescriptor[]=[],boneObjects=new Map<string,THREE.Bone>();
   const walk=(object:THREE.Object3D,parentPath:string,index:number)=>{
    const label=object.name||object.type||'node';
    const path=parentPath+'/'+index+':'+label;
    const association=gltf.parser?.associations?.get(object);
    const nodeIndex=association?.nodes;
    const id=typeof nodeIndex==='number'?'gltf-node:'+nodeIndex:'path:'+path;
    if((object as THREE.Bone).isBone){const worldPosition=new THREE.Vector3();object.getWorldPosition(worldPosition);const position={x:worldPosition.x/Math.max(size.x,.001),y:(worldPosition.y-(bounds.min.y-center.y))/Math.max(size.y,.001),z:worldPosition.z/Math.max(size.z,.001)};bones.push({id,name:object.name||'Bone_'+bones.length,path,parentName:object.parent?.name||'',position});boneObjects.set(id,object as THREE.Bone);}
    const mesh=object as THREE.Mesh;
    if(mesh.isMesh&&mesh.morphTargetDictionary){
     for(const [target,mi] of Object.entries(mesh.morphTargetDictionary)){
      const morphIndex=Number(mi);morphs.push({id:id+'#morph:'+morphIndex,meshId:id,meshName:mesh.name||'Mesh',meshPath:path,target,index:morphIndex});
     }
    }
    object.children.forEach((child,childIndex)=>walk(child,path,childIndex));
   };
   model.children.forEach((child,index)=>walk(child,'root',index));
   helper=new THREE.SkeletonHelper(model);helper.visible=true;scene.add(helper);
   setCatalog({bones,morphs,boneObjects,model,gltf});
   const raycaster=new THREE.Raycaster(),pointer=new THREE.Vector2();raycaster.params.Line={threshold:max*.025};
   const pickHandler=(event:MouseEvent)=>{const rect=renderer!.domElement.getBoundingClientRect();pointer.set(((event.clientX-rect.left)/rect.width)*2-1,-((event.clientY-rect.top)/rect.height)*2+1);raycaster.setFromCamera(pointer,camera);let pickedId='';const helperHit=helper?raycaster.intersectObject(helper,false)[0]:undefined;if(helperHit&&typeof helperHit.index==='number'){const pickedBone=helper?.bones[helperHit.index];if(pickedBone){for(const [id,bone] of boneObjects)if(bone===pickedBone){pickedId=id;break;}}}if(!pickedId){const meshHit=raycaster.intersectObject(model,true).find(hit=>(hit.object as THREE.Mesh).isMesh);if(meshHit){let nearest=Infinity;for(const [id,bone] of boneObjects){const position=new THREE.Vector3();bone.getWorldPosition(position);const distanceToHit=position.distanceTo(meshHit.point);if(distanceToHit<nearest){nearest=distanceToHit;pickedId=id;}}}}if(pickedId){setSelectedBoneId(pickedId);const picked=bones.find(b=>b.id===pickedId);setStatus('Osso selecionado no avatar: '+(picked?.name||pickedId)+'. Escolha a função anatômica e atribua.');}};
   handlePick=pickHandler;renderer!.domElement.addEventListener('click',pickHandler);
   setStatus('Avatar analisado: '+bones.length+' ossos e '+morphs.length+' morph targets faciais encontrados.');
  }).catch(error=>{if(alive)setStatus('Falha ao carregar/analisar o GLB/GLTF: '+(error instanceof Error?error.message:String(error)));}).finally(()=>{if(alive)setBusy(false);});
  const animate=()=>{if(!alive)return;raf=requestAnimationFrame(animate);controls?.update();helper?.update();renderer?.render(scene,camera);};animate();
  return()=>{alive=false;cancelAnimationFrame(raf);if(handlePick)renderer?.domElement.removeEventListener('click',handlePick);observer.disconnect();controls?.dispose();draco?.dispose();renderer?.dispose();scene.traverse(object=>{const mesh=object as THREE.Mesh;if(mesh.geometry)mesh.geometry.dispose();if(mesh.material){const mats=Array.isArray(mesh.material)?mesh.material:[mesh.material];mats.forEach(m=>m.dispose());}});renderer?.domElement.remove();};
 },[url,scanVersion]);
 const byId=useMemo(()=>new Map((catalog?.bones||[]).map(b=>[b.id,b])),[catalog]);
 useEffect(()=>{
  if(!catalog)return;
  const found=suggestRigBoneMap(catalog.bones),nextNames={...boneMap},nextIds={...boneNodeMap},meta:Record<string,{confidence:number;reason:string}>={};
  for(const item of found){if(nextIds[item.key]||nextNames[item.key])continue;nextNames[item.key]=item.boneName;nextIds[item.key]=item.nodeId;meta[item.key]={confidence:item.confidence,reason:item.reason};}
  const candidates=suggestRigMorphMap(catalog.morphs),nextMorphs={...morphMap};
  for(const [key,item] of Object.entries(candidates))if(!nextMorphs[key])nextMorphs[key]={meshId:item.id,meshPath:item.meshPath,target:item.target,index:item.index};
  setSuggestions(meta);onBoneMapChange(nextNames);onBoneNodeMapChange(nextIds);onMorphMapChange(nextMorphs);
  setStatus('Análise automática concluída. Sugestões aplicadas apenas aos campos ainda vazios; confira os níveis de confiança.');
 },[catalog]);
 const suggestionsApply=()=>{
  if(!catalog)return;
  const found=suggestRigBoneMap(catalog.bones),nextNames={...boneMap},nextIds={...boneNodeMap},meta:Record<string,{confidence:number;reason:string}>={};
  for(const s of found){if(nextIds[s.key]||nextNames[s.key])continue;nextNames[s.key]=s.boneName;nextIds[s.key]=s.nodeId;meta[s.key]={confidence:s.confidence,reason:s.reason};}
  const morphs=suggestRigMorphMap(catalog.morphs),nextMorphs={...morphMap};
  for(const [key,value] of Object.entries(morphs))if(!nextMorphs[key])nextMorphs[key]={id:value.id,meshId:value.meshId,meshPath:value.meshPath,target:value.target,index:value.index};
  setSuggestions(meta);onBoneMapChange(nextNames);onBoneNodeMapChange(nextIds);onMorphMapChange(nextMorphs);
  setStatus('Sugestões preenchidas sem sobrescrever edições existentes: '+found.length+'/'+LIBRAS_RIG_FIELDS.length+' ossos candidatos e '+Object.keys(morphs).length+'/'+LIBRAS_MORPH_FIELDS.length+' morph targets candidatos. Revise os itens com baixa confiança.');
 };
 const selectedBone=catalog?.bones.find(b=>b.id===selectedBoneId);
 const assignSelectedBone=()=>{if(!selectedBoneId)return;setBone(activeFieldKey,selectedBoneId);setStatus('Osso '+(selectedBone?.name||selectedBoneId)+' atribuído a '+(LIBRAS_RIG_FIELDS.find(f=>f.key===activeFieldKey)?.label||activeFieldKey)+'.');};
 const setBone=(key:string,id:string)=>{
  const bone=byId.get(id);const names={...boneMap},ids={...boneNodeMap};
  if(bone){names[key]=bone.name;ids[key]=bone.id;}else{names[key]='';delete ids[key];}
  onBoneMapChange(names);onBoneNodeMapChange(ids);
 };
 const setMorph=(key:string,id:string)=>{
  const item=catalog?.morphs.find(m=>m.id===id),next={...morphMap};
  if(item)next[key]={id:item.id,meshId:item.meshId,meshPath:item.meshPath,target:item.target,index:item.index};else delete next[key];
  onMorphMapChange(next);
 };
 const activeFields=LIBRAS_RIG_FIELDS.filter(f=>f.group===activeGroup);
 const mappedCount=LIBRAS_RIG_FIELDS.filter(f=>Boolean(boneNodeMap[f.key]||boneMap[f.key])).length;
 const morphCount=LIBRAS_MORPH_FIELDS.filter(f=>Boolean(morphMap[f.key])).length;
 return <div style={{display:'grid',gap:12}}>
  <div style={{display:'grid',gridTemplateColumns:'minmax(0,1.2fr) minmax(260px,.8fr)',gap:12,alignItems:'start'}}>
   <div>
    <div ref={host} style={{height:380,width:'100%',borderRadius:10,border:'1px solid var(--border,#444)',overflow:'hidden',background:'#111827'}}/>
    <small className="planner-note">Arraste para orbitar · role para aproximar · clique no esqueleto para selecionar um osso. O reconhecimento é executado localmente no navegador. GLTF com recursos externos deve ser importado junto com seus arquivos .bin e texturas; o editor os incorpora ao JSON.</small>
   </div>
   <div className="planner-panel" style={{display:'grid',gap:9}}>
    <strong>Diagnóstico automático do arquivo</strong>
    <div className="stats-grid" style={{gridTemplateColumns:'repeat(2,minmax(0,1fr))'}}>
     <div className="settings-card"><small>Ossos encontrados</small><h3>{catalog?.bones.length||0}</h3></div>
     <div className="settings-card"><small>Morph targets</small><h3>{catalog?.morphs.length||0}</h3></div>
     <div className="settings-card"><small>Ossos mapeados</small><h3>{mappedCount}/{LIBRAS_RIG_FIELDS.length}</h3></div>
     <div className="settings-card"><small>Expressões mapeadas</small><h3>{morphCount}/{LIBRAS_MORPH_FIELDS.length}</h3></div>
    </div>
    <p className="planner-note">{status}</p>
    <button type="button" className="primary-button" disabled={!catalog||busy} onClick={suggestionsApply}><ScanSearch size={15}/> Reconhecer e sugerir mapeamento</button>
    <button type="button" className="secondary-button" disabled={busy} onClick={()=>setScanVersion(v=>v+1)}><RefreshCw size={14}/> Recarregar análise do GLB</button>
    <small className="planner-note">Confiança alta ≥ 85%; intermediária 70–84%; abaixo de 70% exige conferência. A análise não cria ossos nem garante equivalência anatômica.</small>
   </div>
  </div>
  <div className="modal-actions" style={{flexWrap:'wrap'}}>
   {groups.map(g=><button key={g.id} type="button" className={activeGroup===g.id?'primary-button':'secondary-button'} onClick={()=>{setActiveGroup(g.id);setActiveFieldKey(LIBRAS_RIG_FIELDS.find(f=>f.group===g.id)?.key||'quadril');}}>{g.label} ({LIBRAS_RIG_FIELDS.filter(f=>f.group===g.id&&(boneNodeMap[f.key]||boneMap[f.key])).length}/{LIBRAS_RIG_FIELDS.filter(f=>f.group===g.id).length})</button>)}
  </div>
  <div className="planner-panel" style={{display:'grid',gap:9}}>
   <strong>Mapeamento manual por seleção 3D</strong>
   <p className="planner-note">Clique diretamente em um osso do esqueleto ou na região correspondente do avatar. Depois escolha a função anatômica e confirme a associação.</p>
   <div className="form-grid">
    <label className="form-field"><span>Função anatômica de destino</span><select value={activeFieldKey} onChange={event=>setActiveFieldKey(event.target.value)}>{activeFields.map(field=><option key={field.key} value={field.key}>{field.label}</option>)}</select></label>
    <label className="form-field"><span>Osso selecionado no modelo</span><input readOnly value={selectedBone?.name||'Clique em um osso no avatar'} /></label>
   </div>
   <button type="button" className="secondary-button" disabled={!selectedBoneId} onClick={assignSelectedBone}>Atribuir osso selecionado à função</button>
  </div>
  <div className="form-grid">
   {activeFields.map(field=>{
    const currentId=boneNodeMap[field.key]||catalog?.bones.find(b=>b.name===boneMap[field.key])?.id||'';
    const confidence=suggestions[field.key]?.confidence;
    return <label className="form-field" key={field.key}><span>{field.label} {confidence!==undefined&&<small style={{color:confidence>=.85?'#8de2b6':confidence>=.7?'#e5c47b':'#ffadb8'}}> · confiança {Math.round(confidence*100)}%</small>}</span>
     <select value={currentId} disabled={!catalog} onChange={e=>setBone(field.key,e.target.value)}>
      <option value="">Não mapeado</option>
      {catalog?.bones.map(b=><option key={b.id} value={b.id}>{b.name} · {b.path}</option>)}
     </select>
     {confidence!==undefined&&confidence<.85&&<small className="planner-note"><ShieldAlert size={12}/> {suggestions[field.key].reason} Confirme a associação.</small>}
    </label>;
   })}
  </div>
  <div className="planner-panel" style={{display:'grid',gap:10}}>
   <div><strong>Expressões faciais · Morph Targets</strong><p className="planner-note">Os controles são associados aos morph targets existentes no arquivo. Ossos faciais e morph targets são tratados separadamente.</p></div>
   <div className="form-grid">
    {LIBRAS_MORPH_FIELDS.map(field=>{
     const current=morphMap[field.key];
     const selected=catalog?.morphs.find(m=>m.id===current?.id||m.id===current?.meshId) || catalog?.morphs.find(m=>m.meshId===current?.meshId&&m.target===current?.target&&m.meshPath===current?.meshPath);
     return <label className="form-field" key={field.key}><span>{field.label}</span><select value={selected?.id||''} disabled={!catalog} onChange={e=>setMorph(field.key,e.target.value)}><option value="">Não disponível / não mapeado</option>{catalog?.morphs.map(m=><option key={m.id} value={m.id}>{m.target} · {m.meshName}</option>)}</select></label>;
    })}
   </div>
  </div>
  <p className="planner-note">Identificadores estáveis: quando disponíveis, são usados os índices dos nós glTF; como alternativa, o editor registra o caminho hierárquico. O nome visível é mantido para compatibilidade com o retargeting legado.</p>
 </div>;
}
