import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DIFFICIL_DEMO_KEYS } from '../lib/libras-signs.js';
import { solveTwoBoneArmIK } from '../lib/libras-ik.js';

type Key = { frame:number; bone:string; x:number; y:number; z:number; rx:number; ry:number; rz:number; morphs?:Record<string,number> };
type Rig = { projectId:string; objectId:string; boneMap:Record<string,string>; keys:Key[] };
type Props = { projectId:string; video?:{objectId:string}; rig?:Rig|null };
const FPS = 29.97003;

export default function LibrasVideoCalibrator({projectId,video,rig}:Props) {
 const videoRef=useRef<HTMLVideoElement>(null);
 const canvasRef=useRef<HTMLCanvasElement>(null);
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
 const [notice,setNotice]=useState('Carregue o vídeo e o avatar para iniciar a comparação.');
 const keys=useDifficult?DIFFICIL_DEMO_KEYS:rig?.keys||[];
 const videoUrl=video?'/api/storage/objects/'+video.objectId+'?projectId='+encodeURIComponent(projectId):'';

 useEffect(()=>{
  const canvas=canvasRef.current,host=canvas?.parentElement;
  if(!canvas||!host||!rig?.objectId)return;
  let disposed=false,raf=0,model:THREE.Object3D|null=null;
  const scene=new THREE.Scene();
  const camera=new THREE.PerspectiveCamera(fov,Math.max(1,host.clientWidth)/Math.max(1,host.clientHeight),0.01,100);
  camera.position.set(0,0,3.5);
  const renderer=new THREE.WebGLRenderer({canvas,alpha:true,antialias:true});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2));
  renderer.setSize(host.clientWidth||640,host.clientHeight||360,false);
  renderer.outputColorSpace=THREE.SRGBColorSpace;
  renderer.setClearColor(0x000000,0);
  scene.add(new THREE.HemisphereLight(0xffffff,0x334155,2));
  const light=new THREE.DirectionalLight(0xffffff,2);light.position.set(2,4,4);scene.add(light);
  const rest=new Map<THREE.Object3D,{p:THREE.Vector3;r:THREE.Euler}>();
  const morphs:THREE.Mesh[]=[];
  const loader=new GLTFLoader();
  loader.load('/api/storage/objects/'+rig.objectId+'?projectId='+encodeURIComponent(rig.projectId||projectId),g=>{
   if(disposed)return;
   model=g.scene;
   model.traverse(o=>{if((o as THREE.Bone).isBone)rest.set(o,{p:o.position.clone(),r:o.rotation.clone()});const m=o as THREE.Mesh;if(m.isMesh&&m.morphTargetDictionary&&m.morphTargetInfluences)morphs.push(m);});
   const bounds=new THREE.Box3().setFromObject(model),size=bounds.getSize(new THREE.Vector3()),center=bounds.getCenter(new THREE.Vector3());
   model.position.sub(center);model.scale.setScalar(2.35/(Math.max(size.x,size.y,size.z)||1));
   scene.add(model);setNotice('Avatar carregado. Ajuste FOV e enquadramento para coincidir com o vídeo.');
  },undefined,()=>{if(!disposed)setNotice('Falha ao carregar o avatar GLB. Verifique o asset e as permissões do projeto.');});
  const resize=()=>{const w=host.clientWidth||640,h=host.clientHeight||360;camera.aspect=w/h;camera.fov=fov;camera.updateProjectionMatrix();renderer.setSize(w,h,false);};
  const observer=new ResizeObserver(resize);observer.observe(host);
  const animate=()=>{
   raf=requestAnimationFrame(animate);
   if(model){
    model.position.x=offsetX;model.position.y=offsetY;model.scale.setScalar((2.35/(Math.max(new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3()).length(),0.001)))*avatarScale);
    const el=videoRef.current,frame=(el?.currentTime||0)*FPS;
    for(const [bone,base] of rest){bone.position.copy(base.p);bone.rotation.copy(base.r);}
    const groups=new Map<string,Key[]>();
    for(const k of keys){const a=groups.get(k.bone)||[];a.push(k);groups.set(k.bone,a);}
    for(const [semantic,list] of groups){
     const name=useDifficult?semantic:rig.boneMap?.[semantic],bone=name?model.getObjectByName(name):null;if(!bone)continue;
     list.sort((a,b)=>a.frame-b.frame);let left=list[0],right=list[list.length-1];
     for(let i=0;i<list.length-1;i++){if(frame>=list[i].frame&&frame<=list[i+1].frame){left=list[i];right=list[i+1];break;}}
     const t=right.frame===left.frame?0:THREE.MathUtils.clamp((frame-left.frame)/(right.frame-left.frame),0,1);
     const base=rest.get(bone);if(!base)continue;
     bone.position.set(base.p.x+THREE.MathUtils.lerp(left.x,right.x,t),base.p.y+THREE.MathUtils.lerp(left.y,right.y,t),base.p.z+THREE.MathUtils.lerp(left.z,right.z,t));
     bone.rotation.set(base.r.x+THREE.MathUtils.degToRad(THREE.MathUtils.lerp(left.rx,right.rx,t)),base.r.y+THREE.MathUtils.degToRad(THREE.MathUtils.lerp(left.ry,right.ry,t)),base.r.z+THREE.MathUtils.degToRad(THREE.MathUtils.lerp(left.rz,right.rz,t)));
    }
    if(handFront){
     const target=model.getObjectByName(useDifficult?'RightHandIKTarget':(rig.boneMap?.RightHandIKTarget||'RightHandIKTarget'));
     if(target)target.position.z=Math.max(target.position.z,foreheadDepth+frontMargin);
    }
    for(const side of ['Left','Right']){const upper=model.getObjectByName(side+'Arm') as THREE.Bone|null,fore=model.getObjectByName(side+'ForeArm') as THREE.Bone|null,hand=model.getObjectByName(side+'Hand') as THREE.Bone|null,target=model.getObjectByName(side+'HandIKTarget'),pole=model.getObjectByName(side+'ElbowPole');if(upper&&fore&&hand&&target)solveTwoBoneArmIK(upper,fore,hand,target,pole||undefined,8);}
    for(const mesh of morphs){const inf=mesh.morphTargetInfluences!;inf.fill(0);const dict=mesh.morphTargetDictionary!;const morphKeys=keys.filter(k=>k.morphs&&k.frame<=frame).sort((a,b)=>b.frame-a.frame)[0];if(morphKeys?.morphs)for(const [name,value] of Object.entries(morphKeys.morphs)){const i=dict[name];if(i!==undefined)inf[i]=value;}}
   }
   renderer.render(scene,camera);
  };
  animate();
  return()=>{disposed=true;cancelAnimationFrame(raf);observer.disconnect();renderer.dispose();scene.traverse(o=>{const m=o as THREE.Mesh;if(m.geometry)m.geometry.dispose();if(Array.isArray(m.material))m.material.forEach(x=>x.dispose());else if(m.material)m.material.dispose();});};
 },[projectId,rig?.objectId,rig?.projectId,rig?.boneMap,keys,useDifficult,fov,offsetX,offsetY,avatarScale,handFront,foreheadDepth,frontMargin]);

 useEffect(()=>{const el=videoRef.current;if(!el)return;if(playing)void el.play().catch(()=>setPlaying(false));else el.pause();},[playing,videoUrl]);
 return <section style={{display:'grid',gap:12}}>
  <div style={{position:'relative',width:'100%',aspectRatio:'16/9',background:'#080b12',borderRadius:12,overflow:'hidden'}}>
   {videoUrl?<video ref={videoRef} src={videoUrl} controls playsInline preload="metadata" onPlay={()=>setPlaying(true)} onPause={()=>setPlaying(false)} onLoadedMetadata={()=>setNotice('Vídeo carregado. O avatar e o vídeo compartilham o mesmo quadro e proporção de exibição.')} style={{position:'absolute',inset:0,width:'100%',height:'100%',objectFit:'contain',background:'#080b12'}}/>:<div style={{padding:20,color:'#cbd5e1'}}>Selecione um vídeo de referência no projeto para habilitar a comparação.</div>}
   <canvas ref={canvasRef} style={{position:'absolute',inset:0,width:'100%',height:'100%',pointerEvents:'none',opacity}}/>
   {!rig?.objectId&&<div style={{position:'absolute',inset:0,display:'grid',placeItems:'center',color:'#fff',background:'#111827aa'}}>Carregue um avatar GLB no editor de rig.</div>}
  </div>
  <div className="modal-actions" style={{flexWrap:'wrap'}}>
   <button className={useDifficult?'primary-button':'secondary-button'} onClick={()=>setUseDifficult(true)}>Keyframes do sinal Difícil</button>
   <button className={!useDifficult?'primary-button':'secondary-button'} disabled={!rig?.keys?.length} onClick={()=>setUseDifficult(false)}>Keyframes do rig</button>
   <button className="secondary-button" onClick={()=>{if(videoRef.current)videoRef.current.currentTime=0;setPlaying(false);}}>Voltar ao início</button>
  </div>
  <p className="planner-note">{notice} O vídeo controla o relógio da animação (29,97 fps). A sobreposição usa a mesma área de exibição; ajuste a câmera para igualar a perspectiva da gravação.</p>
  <div className="form-grid">
   <label className="form-field"><span>Perspectiva / FOV: {fov}°</span><input type="range" min="18" max="65" value={fov} onChange={e=>setFov(Number(e.target.value))}/></label>
   <label className="form-field"><span>Escala do avatar: {avatarScale.toFixed(2)}×</span><input type="range" min="0.4" max="1.8" step="0.01" value={avatarScale} onChange={e=>setAvatarScale(Number(e.target.value))}/></label>
   <label className="form-field"><span>Deslocamento horizontal: {offsetX.toFixed(2)}</span><input type="range" min="-1" max="1" step="0.01" value={offsetX} onChange={e=>setOffsetX(Number(e.target.value))}/></label>
   <label className="form-field"><span>Deslocamento vertical: {offsetY.toFixed(2)}</span><input type="range" min="-1" max="1" step="0.01" value={offsetY} onChange={e=>setOffsetY(Number(e.target.value))}/></label>
   <label className="form-field"><span>Opacidade do avatar: {Math.round(opacity*100)}%</span><input type="range" min="0.15" max="1" step="0.01" value={opacity} onChange={e=>setOpacity(Number(e.target.value))}/></label>
  </div>
  <div className="settings-card" style={{display:'grid',gap:8}}>
   <strong>Restrição de profundidade relativa — mão à frente da testa</strong>
   <label className="form-field"><span><input type="checkbox" checked={handFront} onChange={e=>setHandFront(e.target.checked)}/> Aplicar restrição no alvo da mão direita</span></label>
   <label className="form-field"><span>Plano relativo da testa: {foreheadDepth.toFixed(2)}</span><input type="range" min="-0.2" max="0.4" step="0.01" value={foreheadDepth} onChange={e=>setForeheadDepth(Number(e.target.value))}/></label>
   <label className="form-field"><span>Margem à frente da testa: {frontMargin.toFixed(2)}</span><input type="range" min="0.01" max="0.3" step="0.01" value={frontMargin} onChange={e=>setFrontMargin(Number(e.target.value))}/></label>
   <p className="planner-note">A restrição impõe Z do alvo da mão maior que o plano de referência da testa no espaço local do avatar (câmera no lado +Z). É uma restrição relativa ajustável, não uma medição de profundidade métrica obtida do vídeo.</p>
  </div>
 </section>;
}
