import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DIFFICIL_DEMO_KEYS } from '../lib/libras-signs.js';
import { solveTwoBoneArmIK } from '../lib/libras-ik.js';

type Key = { frame:number; bone:string; x:number; y:number; z:number; rx:number; ry:number; rz:number; morphs?:Record<string,number> };
type Rig = { projectId:string; objectId:string; boneMap:Record<string,string>; keys:Key[] };
type Props = { projectId:string; video?:{objectId:string}; rig?:Rig|null };
type VisionSample = { frame:number; x:number; y:number; handZ:number; foreheadX:number; foreheadY:number; occlusion:boolean };
const FPS = 29.97003;
const VISION_VERSION = '0.10.14';
const clamp=(v:number,min:number,max:number)=>Math.min(max,Math.max(min,v));

export default function LibrasVideoCalibrator({projectId,video,rig}:Props) {
 const videoRef=useRef<HTMLVideoElement>(null);
 const canvasRef=useRef<HTMLCanvasElement>(null);
 const modelRef=useRef<THREE.Object3D|null>(null);
 const cameraRef=useRef<THREE.PerspectiveCamera|null>(null);
 const [mode,setMode]=useState<'manual'|'automatic'>('manual');
 const [useDifficult,setUseDifficult]=useState(true);
 const [playing,setPlaying]=useState(false);
 const [opacity,setOpacity]=useState(0.82);
 const [fov,setFov]=useState(35);
 const [offsetX,setOffsetX]=useState(0);
 const [offsetY,setOffsetY]=useState(0);
 const [avatarScale,setAvatarScale]=useState(1);
 const [handFront,setHandFront]=useState(true);
 const [foreheadDepth,setForeheadDepth]=useState(0.08);
 const [frontMargin,setFrontMargin]=useState(0.05);
 const [autoKeys,setAutoKeys]=useState<Key[]>([]);
 const [autoProgress,setAutoProgress]=useState(0);
 const [autoStatus,setAutoStatus]=useState('Aguardando análise automática.');
 const [autoStats,setAutoStats]=useState<{samples:number;occlusion:number;missing:number}|null>(null);
 const [notice,setNotice]=useState('Carregue o vídeo e o avatar para iniciar a comparação.');
 const manualKeys:Key[]=useDifficult?(DIFFICIL_DEMO_KEYS as Key[]):(rig?.keys||[]);
 const keys:Key[]=mode==='automatic'&&autoKeys.length?autoKeys:manualKeys;
 const videoUrl=video?'/api/storage/objects/'+video.objectId+'?projectId='+encodeURIComponent(projectId):'';

 useEffect(()=>{
  const canvas=canvasRef.current,host=canvas?.parentElement;
  if(!canvas||!host||!rig?.objectId)return;
  let disposed=false,raf=0,model:THREE.Object3D|null=null,baseScale=1;
  const scene=new THREE.Scene();
  const camera=new THREE.PerspectiveCamera(fov,Math.max(1,host.clientWidth)/Math.max(1,host.clientHeight),0.01,100);
  camera.position.set(0,0,3.5);cameraRef.current=camera;
  const renderer=new THREE.WebGLRenderer({canvas,alpha:true,antialias:true});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2));
  renderer.setSize(host.clientWidth||640,host.clientHeight||360,false);
  renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.setClearColor(0x000000,0);
  scene.add(new THREE.HemisphereLight(0xffffff,0x334155,2));
  const light=new THREE.DirectionalLight(0xffffff,2);light.position.set(2,4,4);scene.add(light);
  const rest=new Map<THREE.Object3D,{p:THREE.Vector3;r:THREE.Euler}>();
  const morphs:THREE.Mesh[]=[];
  const loader=new GLTFLoader();
  loader.load('/api/storage/objects/'+rig.objectId+'?projectId='+encodeURIComponent(rig.projectId||projectId),g=>{
   if(disposed)return;
   model=g.scene;modelRef.current=model;
   model.traverse(o=>{rest.set(o,{p:o.position.clone(),r:o.rotation.clone()});o.userData.librasRestPosition=o.position.clone();o.userData.librasRestRotation=o.rotation.clone();const m=o as THREE.Mesh;if(m.isMesh&&m.morphTargetDictionary&&m.morphTargetInfluences)morphs.push(m);});
   const bounds=new THREE.Box3().setFromObject(model),size=bounds.getSize(new THREE.Vector3()),center=bounds.getCenter(new THREE.Vector3());
   model.position.sub(center);baseScale=2.35/(Math.max(size.x,size.y,size.z)||1);model.scale.setScalar(baseScale);
   scene.add(model);setNotice('Avatar carregado. Ajuste a câmera ou execute a correção automática.');
  },undefined,()=>{if(!disposed)setNotice('Falha ao carregar o avatar GLB. Verifique o asset e as permissões do projeto.');});
  const resize=()=>{const w=host.clientWidth||640,h=host.clientHeight||360;camera.aspect=w/h;camera.fov=fov;camera.updateProjectionMatrix();renderer.setSize(w,h,false);};
  const observer=new ResizeObserver(resize);observer.observe(host);
  const animate=()=>{
   raf=requestAnimationFrame(animate);
   if(model){
    model.position.x=offsetX;model.position.y=offsetY;model.scale.setScalar(baseScale*avatarScale);
    const frame=(videoRef.current?.currentTime||0)*FPS;
    for(const [bone,base] of rest){bone.position.copy(base.p);bone.rotation.copy(base.r);}
    const groups=new Map<string,Key[]>();
    for(const k of keys){const a=groups.get(k.bone)||[];a.push(k);groups.set(k.bone,a);}
    for(const [semantic,list] of groups){
     const name=(mode==='manual'&&useDifficult)?semantic:(rig.boneMap?.[semantic]||semantic),bone=model.getObjectByName(name);if(!bone)continue;
     list.sort((a,b)=>a.frame-b.frame);let left=list[0],right=list[list.length-1];
     for(let i=0;i<list.length-1;i++){if(frame>=list[i].frame&&frame<=list[i+1].frame){left=list[i];right=list[i+1];break;}}
     const t=right.frame===left.frame?0:THREE.MathUtils.clamp((frame-left.frame)/(right.frame-left.frame),0,1);
     const base=rest.get(bone);if(!base)continue;
     bone.position.set(base.p.x+THREE.MathUtils.lerp(left.x,right.x,t),base.p.y+THREE.MathUtils.lerp(left.y,right.y,t),base.p.z+THREE.MathUtils.lerp(left.z,right.z,t));
     bone.rotation.set(base.r.x+THREE.MathUtils.degToRad(THREE.MathUtils.lerp(left.rx,right.rx,t)),base.r.y+THREE.MathUtils.degToRad(THREE.MathUtils.lerp(left.ry,right.ry,t)),base.r.z+THREE.MathUtils.degToRad(THREE.MathUtils.lerp(left.rz,right.rz,t)));
    }
    if(handFront&&mode==='manual'){
     const target=model.getObjectByName(useDifficult?'RightHandIKTarget':(rig.boneMap?.RightHandIKTarget||'RightHandIKTarget'));
     if(target)target.position.z=Math.max(target.position.z,foreheadDepth+frontMargin);
    }
    for(const side of ['Left','Right']){const upper=model.getObjectByName((rig.boneMap?.[side+'Arm']||side+'Arm')) as THREE.Bone|null,fore=model.getObjectByName((rig.boneMap?.[side+'ForeArm']||side+'ForeArm')) as THREE.Bone|null,hand=model.getObjectByName((rig.boneMap?.[side+'Hand']||side+'Hand')) as THREE.Bone|null,target=model.getObjectByName(rig.boneMap?.[side+'HandIKTarget']||side+'HandIKTarget'),pole=model.getObjectByName(rig.boneMap?.[side+'ElbowPole']||side+'ElbowPole');if(upper&&fore&&hand&&target)solveTwoBoneArmIK(upper,fore,hand,target,pole||undefined,8);}
    for(const mesh of morphs){const inf=mesh.morphTargetInfluences!;inf.fill(0);const dict=mesh.morphTargetDictionary!;const morphKeys=keys.filter(k=>k.morphs&&k.frame<=frame).sort((a,b)=>b.frame-a.frame)[0];if(morphKeys?.morphs)for(const [name,value] of Object.entries(morphKeys.morphs)){const i=dict[name];if(i!==undefined)inf[i]=value;}}
   }
   renderer.render(scene,camera);
  };
  animate();
  return()=>{disposed=true;modelRef.current=null;cameraRef.current=null;cancelAnimationFrame(raf);observer.disconnect();renderer.dispose();scene.traverse(o=>{const m=o as THREE.Mesh;if(m.geometry)m.geometry.dispose();if(Array.isArray(m.material))m.material.forEach(x=>x.dispose());else if(m.material)m.material.dispose();});};
 },[projectId,rig?.objectId,rig?.projectId,rig?.boneMap,keys,mode,useDifficult,fov,offsetX,offsetY,avatarScale,handFront,foreheadDepth,frontMargin]);

 useEffect(()=>{const el=videoRef.current;if(!el)return;if(playing)void el.play().catch(()=>setPlaying(false));else el.pause();},[playing,videoUrl]);

 const runAutomaticCorrection=async()=>{
  const el=videoRef.current,model=modelRef.current,camera=cameraRef.current;
  if(!el||!model||!camera||!rig?.objectId){setAutoStatus('Carregue o vídeo e o avatar antes de executar a correção.');return;}
  if(!el.duration||!Number.isFinite(el.duration)){setAutoStatus('Aguarde o carregamento dos metadados do vídeo.');return;}
  setMode('automatic');setPlaying(false);el.pause();setAutoProgress(0);setAutoStats(null);setAutoStatus('Carregando modelos de visão computacional…');
  let handTask:any=null,faceTask:any=null;
  try{
   // Load MediaPipe at runtime: no Blender and no server-side video upload are required.
   const visionUrl='https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@'+VISION_VERSION+'/+esm';
   const vision:any=await import(/* @vite-ignore */ visionUrl);
   const files=await vision.FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@'+VISION_VERSION+'/wasm');
   const common={runningMode:'VIDEO',delegate:'CPU'};
   handTask=await vision.HandLandmarker.createFromOptions(files,{...common,numHands:2,baseOptions:{modelAssetPath:'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task'}});
   faceTask=await vision.FaceLandmarker.createFromOptions(files,{...common,numFaces:1,outputFaceBlendshapes:false,outputFacialTransformationMatrixes:false,baseOptions:{modelAssetPath:'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task'}});
   setAutoStatus('Analisando quadros e estimando a trajetória da mão…');
   const duration=el.duration,step=1/12,total=Math.max(2,Math.ceil(duration/step)+1),samples:VisionSample[]=[];
   const targetName=rig.boneMap?.RightHandIKTarget||'RightHandIKTarget';
   const target=model.getObjectByName(targetName);
   if(!target)throw new Error('O rig não contém o alvo RightHandIKTarget no mapa de ossos.');
   const targetWorld=target.getWorldPosition(new THREE.Vector3());
   const planeZ=targetWorld.z;
   const facePlaneZ=foreheadDepth;
   const raycaster=new THREE.Raycaster();
   const intersectAt=(x:number,y:number,z:number)=>{
    raycaster.setFromCamera(new THREE.Vector2(x*2-1,1-y*2),camera);
    const plane=new THREE.Plane(new THREE.Vector3(0,0,1),-z),point=new THREE.Vector3();
    return raycaster.ray.intersectPlane(plane,point)?point:null;
   };
   for(let i=0;i<total;i++){
    const time=Math.min(duration,i*step);
    if(Math.abs(el.currentTime-time)>0.012){await new Promise<void>((resolve,reject)=>{const done=()=>resolve();const fail=()=>reject(new Error('Não foi possível percorrer o vídeo.'));el.addEventListener('seeked',done,{once:true});el.addEventListener('error',fail,{once:true});el.currentTime=time;});}
    const timestamp=Math.round(time*1000);
    const hands=handTask.detectForVideo(el,timestamp),faces=faceTask.detectForVideo(el,timestamp);
    const face=faces.faceLandmarks?.[0],handList=hands.landmarks||[];
    if(face?.length&&handList.length){
     // Face landmark 10 approximates the upper forehead; palm center uses wrist and MCP joints.
     const forehead=face[10],rightIndex=(hands.handednesses||[]).findIndex((h:any)=>h?.[0]?.categoryName==='Right');
     const hand=handList[rightIndex>=0?rightIndex:0];
     const palm=hand[9],wrist=hand[0],centerX=(palm.x+wrist.x)/2,centerY=(palm.y+wrist.y)/2;
     const d=Math.hypot(centerX-forehead.x,centerY-forehead.y);
     const overlap=d<0.22;
     samples.push({frame:Math.max(1,Math.round(time*FPS)),x:centerX,y:centerY,handZ:Number(palm.z||0),foreheadX:forehead.x,foreheadY:forehead.y,occlusion:overlap});
    }
    setAutoProgress(Math.round((i+1)/total*100));
   }
   if(samples.length<3)throw new Error('Poucos quadros válidos: não foi possível detectar simultaneamente rosto e mão. Melhore a iluminação/enquadramento ou use ajustes manuais.');
   // Interpolate missed frames and map detected image coordinates to a camera ray.
   const targetParent=target.parent;
   if(!targetParent)throw new Error('O alvo da mão não possui objeto pai no rig.');
   const corrected:Key[]=[];
   for(const s of samples){
    const desiredPlaneZ=handFront&&s.occlusion?Math.max(planeZ,facePlaneZ+frontMargin):planeZ;
    const rayPoint=intersectAt(s.x,s.y,desiredPlaneZ);
    if(!rayPoint)continue;
    const worldPoint=rayPoint.clone();
    const local=targetParent.worldToLocal(worldPoint);
    const base=(target.userData.librasRestPosition as THREE.Vector3|undefined)?.clone()||target.position.clone();
    corrected.push({frame:s.frame,bone:'RightHandIKTarget',x:local.x-base.x,y:local.y-base.y,z:local.z-base.z,rx:0,ry:0,rz:0});
   }
   if(corrected.length<3)throw new Error('Não foi possível converter os landmarks em coordenadas do rig.');
   // Smooth small detector jitter while preserving the detected hand path and the foreground constraint.
   const smoothed=corrected.map((k,i)=>{
    const a=corrected[Math.max(0,i-1)],b=k,c=corrected[Math.min(corrected.length-1,i+1)];
    return {...k,x:(a.x+2*b.x+c.x)/4,y:(a.y+2*b.y+c.y)/4,z:(a.z+2*b.z+c.z)/4};
   });
   setAutoKeys(smoothed);
   setAutoStats({samples:samples.length,occlusion:samples.filter(s=>s.occlusion).length,missing:total-samples.length});
   setAutoStatus('Correção automática gerada. Revise a sobreposição antes de aprovar ou exportar.');
   setNotice('Trajetória estimada a partir dos landmarks detectados no vídeo; não representa profundidade métrica absoluta.');
  }catch(error){
   setAutoStatus(error instanceof Error?error.message:'Falha desconhecida na análise automática.');
  }finally{handTask?.close?.();faceTask?.close?.();}
 };

 return <section style={{display:'grid',gap:12}}>
  <div className="modal-actions" style={{flexWrap:'wrap'}}>
   <button className={mode==='manual'?'primary-button':'secondary-button'} onClick={()=>setMode('manual')}>Ajustes manuais</button>
   <button className={mode==='automatic'?'primary-button':'secondary-button'} onClick={()=>setMode('automatic')}>Ajustes automáticos</button>
  </div>
  <div style={{position:'relative',width:'100%',aspectRatio:'16/9',background:'#080b12',borderRadius:12,overflow:'hidden'}}>
   {videoUrl?<video ref={videoRef} src={videoUrl} controls playsInline preload="metadata" onPlay={()=>setPlaying(true)} onPause={()=>setPlaying(false)} onLoadedMetadata={()=>setNotice('Vídeo carregado. O avatar e o vídeo compartilham o mesmo quadro e proporção de exibição.')} style={{position:'absolute',inset:0,width:'100%',height:'100%',objectFit:'contain',background:'#080b12'}}/>:<div style={{padding:20,color:'#cbd5e1'}}>Selecione um vídeo de referência no projeto para habilitar a comparação.</div>}
   <canvas ref={canvasRef} style={{position:'absolute',inset:0,width:'100%',height:'100%',pointerEvents:'none',opacity}}/>
   {!rig?.objectId&&<div style={{position:'absolute',inset:0,display:'grid',placeItems:'center',color:'#fff',background:'#111827aa'}}>Carregue um avatar GLB no editor de rig.</div>}
  </div>
  {mode==='manual'?<>
   <div className="modal-actions" style={{flexWrap:'wrap'}}>
    <button className={useDifficult?'primary-button':'secondary-button'} onClick={()=>setUseDifficult(true)}>Keyframes do sinal Difícil</button>
    <button className={!useDifficult?'primary-button':'secondary-button'} disabled={!rig?.keys?.length} onClick={()=>setUseDifficult(false)}>Keyframes do rig</button>
    <button className="secondary-button" onClick={()=>{if(videoRef.current)videoRef.current.currentTime=0;setPlaying(false);}}>Voltar ao início</button>
   </div>
   <p className="planner-note">Ajuste manual: controles de câmera, enquadramento e profundidade relativa. O vídeo controla o relógio da animação a 29,97 FPS.</p>
  </>:<>
   <div className="settings-card" style={{display:'grid',gap:8}}>
    <strong>Correção automática baseada no vídeo</strong>
    <p className="planner-note">Usa MediaPipe Face Landmarker e Hand Landmarker no navegador. Os quadros são analisados localmente; não são enviados para um serviço de inferência. A biblioteca e os modelos são baixados dos CDNs oficiais na primeira execução.</p>
    <div className="modal-actions"><button className="primary-button" disabled={!videoUrl||!rig?.objectId||autoProgress>0&&autoProgress<100} onClick={()=>void runAutomaticCorrection()}>Analisar vídeo e corrigir trajetória</button><span className="planner-note">{autoProgress}%</span></div>
    <div style={{height:7,background:'#334155',borderRadius:8,overflow:'hidden'}}><div style={{height:'100%',width:autoProgress+'%',background:'#38bdf8',transition:'width .15s'}}/></div>
    <p className="planner-note">{autoStatus}</p>
    {autoStats&&<p className="planner-note">Quadros com mão e rosto detectados: {autoStats.samples} · aproximação/oclusão candidata: {autoStats.occlusion} · sem detecção simultânea: {autoStats.missing}.</p>}
    {autoKeys.length>0&&<p className="planner-note">Trajetória automática disponível: {autoKeys.length} keyframes. Reproduza o vídeo e confira o alinhamento antes de utilizar a animação.</p>}
   </div>
  </>}
  <p className="planner-note">{notice}</p>
  <div className="form-grid">
   <label className="form-field"><span>Perspectiva / FOV: {fov}°</span><input type="range" min="18" max="65" value={fov} onChange={e=>setFov(Number(e.target.value))}/></label>
   <label className="form-field"><span>Escala do avatar: {avatarScale.toFixed(2)}×</span><input type="range" min="0.4" max="1.8" step="0.01" value={avatarScale} onChange={e=>setAvatarScale(Number(e.target.value))}/></label>
   <label className="form-field"><span>Deslocamento horizontal: {offsetX.toFixed(2)}</span><input type="range" min="-1" max="1" step="0.01" value={offsetX} onChange={e=>setOffsetX(Number(e.target.value))}/></label>
   <label className="form-field"><span>Deslocamento vertical: {offsetY.toFixed(2)}</span><input type="range" min="-1" max="1" step="0.01" value={offsetY} onChange={e=>setOffsetY(Number(e.target.value))}/></label>
   <label className="form-field"><span>Opacidade do avatar: {Math.round(opacity*100)}%</span><input type="range" min="0.15" max="1" step="0.01" value={opacity} onChange={e=>setOpacity(Number(e.target.value))}/></label>
  </div>
  <div className="settings-card" style={{display:'grid',gap:8}}>
   <strong>Restrição de profundidade relativa — mão à frente da testa</strong>
   <label className="form-field"><span><input type="checkbox" checked={handFront} onChange={e=>setHandFront(e.target.checked)}/> Aplicar restrição à mão direita</span></label>
   <label className="form-field"><span>Plano relativo da testa: {foreheadDepth.toFixed(2)}</span><input type="range" min="-0.2" max="0.4" step="0.01" value={foreheadDepth} onChange={e=>setForeheadDepth(Number(e.target.value))}/></label>
   <label className="form-field"><span>Margem à frente da testa: {frontMargin.toFixed(2)}</span><input type="range" min="0.01" max="0.3" step="0.01" value={frontMargin} onChange={e=>setFrontMargin(Number(e.target.value))}/></label>
   <p className="planner-note">A proximidade 2D entre palma e testa identifica quadros candidatos à oclusão. A relação mão-à-frente é aplicada como restrição relativa ajustável; não é reconstrução métrica de profundidade.</p>
  </div>
 </section>;
}
