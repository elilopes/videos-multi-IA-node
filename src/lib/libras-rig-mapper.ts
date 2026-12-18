export type RigBoneDescriptor = { id:string; name:string; path:string; parentName?:string; position?:{x:number;y:number;z:number} };
export type RigMorphDescriptor = { id:string; meshId:string; meshName:string; meshPath:string; target:string; index:number };
export type RigSemanticField = { key:string; label:string; aliases:string[]; group:'body'|'leftHand'|'rightHand'|'face' };
export type RigSuggestion = { key:string; nodeId:string; boneName:string; confidence:number; reason:string };
export type RigMorphField = { key:string; label:string; aliases:string[] };

const fingerNames = [
  {id:'thumb',pt:'polegar',en:'thumb',short:'thumb'},
  {id:'index',pt:'indicador',en:'index',short:'index'},
  {id:'middle',pt:'médio',en:'middle',short:'middle'},
  {id:'ring',pt:'anelar',en:'ring',short:'ring'},
  {id:'pinky',pt:'mínimo',en:'pinky',short:'little'}
];
const segments = [
  {id:1,pt:'proximal',aliases:['proximal','01','1','a']},
  {id:2,pt:'médio',aliases:['intermediate','middle','medial','02','2','b']},
  {id:3,pt:'distal',aliases:['distal','03','3','c']}
];
const fields:RigSemanticField[] = [
 {key:'quadril',label:'Quadril / pelve',group:'body',aliases:['hips','pelvis','hip','root hips']},
 {key:'coluna',label:'Coluna',group:'body',aliases:['spine','spine1','lower spine']},
 {key:'tórax',label:'Tórax',group:'body',aliases:['chest','upperchest','spine2','spine3']},
 {key:'pescoço',label:'Pescoço',group:'body',aliases:['neck']},
 {key:'cabeça',label:'Cabeça',group:'body',aliases:['head']},
 {key:'mandíbula',label:'Mandíbula',group:'body',aliases:['jaw','mandible']},
 {key:'clavícula esquerda',label:'Clavícula esquerda',group:'body',aliases:['leftshoulder','leftclavicle','claviclel','shoulderl']},
 {key:'braço esquerdo',label:'Braço esquerdo',group:'body',aliases:['leftarm','leftupperarm','upperarml','arml']},
 {key:'antebraço esquerdo',label:'Antebraço esquerdo',group:'body',aliases:['leftforearm','leftlowerarm','forearml','lowerarml']},
 {key:'mão esquerda',label:'Mão esquerda',group:'body',aliases:['lefthand','leftwrist','handl','wristl']},
 {key:'clavícula direita',label:'Clavícula direita',group:'body',aliases:['rightshoulder','rightclavicle','clavicler','shoulderr']},
 {key:'braço direito',label:'Braço direito',group:'body',aliases:['rightarm','rightupperarm','upperarmr','armr']},
 {key:'antebraço direito',label:'Antebraço direito',group:'body',aliases:['rightforearm','rightlowerarm','forearmr','lowerarmr']},
 {key:'mão direita',label:'Mão direita',group:'body',aliases:['righthand','rightwrist','handr','wristr']}
];
for (const side of [{id:'left',pt:'esquerdo',en:'left',group:'leftHand' as const},{id:'right',pt:'direito',en:'right',group:'rightHand' as const}]) {
 for (const finger of fingerNames) for (const segment of segments) {
  const segmentPt = finger.id==='middle' && segment.id===2 ? 'intermediário' : segment.pt;
  const aliases = [
   side.en+finger.en+segment.id,
   side.en+'hand'+finger.en+segment.id,
   finger.en+segment.id+(side.en==='left'?'l':'r'),
   finger.en+(segment.id===1?'proximal':segment.id===2?'intermediate':'distal')+(side.en==='left'?'l':'r'),
   'hand'+finger.en+segment.id+(side.en==='left'?'l':'r'),
   side.en+'hand'+finger.en+'0'+segment.id,
   'hand'+finger.en+segment.id+side.en,
   side.en+finger.en+'0'+segment.id,
   finger.en+segment.id+side.en,
   finger.en+'0'+segment.id+side.en,
   side.en+finger.en+(segment.id===1?'proximal':segment.id===2?'intermediate':'distal'),
   finger.en+(segment.id===1?'proximal':segment.id===2?'intermediate':'distal')+side.en,
   finger.en+side.en+segment.id
  ];
  if (finger.id==='pinky') aliases.push(side.en+'handlittle'+segment.id,'little'+segment.id+side.en);
  fields.push({key:`${finger.pt} ${segmentPt} ${side.pt}`,label:`${finger.pt} ${segmentPt} ${side.pt}`,group:side.group,aliases});
 }
}
for (const [key,label,aliases] of [
 ['sobrancelha esquerda','Sobrancelha esquerda',['leftbrow','browleft','browl']],
 ['sobrancelha direita','Sobrancelha direita',['rightbrow','browright','browr']],
 ['pálpebra esquerda','Pálpebra esquerda',['lefteyelid','eyelidl','lidleft']],
 ['pálpebra direita','Pálpebra direita',['righteyelid','eyelidr','lidright']],
 ['olho esquerdo','Olho esquerdo',['lefteye','eyel','eyeleft']],
 ['olho direito','Olho direito',['righteye','eyer','eyeright']],
 ['bochecha esquerda','Bochecha esquerda',['leftcheek','cheekl','cheekleft']],
 ['bochecha direita','Bochecha direita',['rightcheek','cheekr','cheekright']]
] as [string,string,string[]][]) fields.push({key,label,group:'face',aliases});

export const LIBRAS_RIG_FIELDS = fields;
export const LIBRAS_MORPH_FIELDS:RigMorphField[] = [
 {key:'browInnerUp',label:'Sobrancelha interna erguida',aliases:['browinnerup','browinnerup_l','browinnerup_r']},
 {key:'browOuterUpLeft',label:'Sobrancelha externa esquerda erguida',aliases:['browouterupleft','browouterupleft','browouterup_l']},
 {key:'browOuterUpRight',label:'Sobrancelha externa direita erguida',aliases:['browouterupright','browouterup_r']},
 {key:'browDownLeft',label:'Sobrancelha esquerda franzida',aliases:['browdownleft','browdown_l']},
 {key:'browDownRight',label:'Sobrancelha direita franzida',aliases:['browdownright','browdown_r']},
 {key:'eyeWideLeft',label:'Olho esquerdo arregalado',aliases:['eyewideleft','eyewide_l','eyeswide_l']},
 {key:'eyeWideRight',label:'Olho direito arregalado',aliases:['eyewideright','eyewide_r','eyeswide_r']},
 {key:'eyeBlinkLeft',label:'Piscar olho esquerdo',aliases:['eyeblinkleft','eyeblink_l','blinkleft']},
 {key:'eyeBlinkRight',label:'Piscar olho direito',aliases:['eyeblinkright','eyeblink_r','blinkright']},
 {key:'eyeLookUp',label:'Olhar para cima',aliases:['eyelookup','lookup']},
 {key:'eyeLookDown',label:'Olhar para baixo',aliases:['eyelookdown','lookdown']},
 {key:'eyeLookLeft',label:'Olhar à esquerda',aliases:['eyelookleft','lookleft']},
 {key:'eyeLookRight',label:'Olhar à direita',aliases:['eyelookright','lookright']},
 {key:'cheekPuff',label:'Bochechas infladas',aliases:['cheekpuff']},
 {key:'cheekHollow',label:'Bochechas contraídas',aliases:['cheekhollow']},
 {key:'cheekSquintLeft',label:'Compressão da bochecha esquerda',aliases:['cheeksquintleft','cheeksquint_l']},
 {key:'cheekSquintRight',label:'Compressão da bochecha direita',aliases:['cheeksquintright','cheeksquint_r']},
 {key:'jawOpen',label:'Abertura da mandíbula',aliases:['jawopen']},
 {key:'mouthSmile',label:'Sorriso',aliases:['mouthsmile','smile']},
 {key:'mouthFrown',label:'Contorno negativo / tensão labial',aliases:['mouthfrown','frown']},
 {key:'mouthFunnel',label:'Boca arredondada',aliases:['mouthfunnel','funnel']},
 {key:'mouthPucker',label:'Lábios projetados',aliases:['mouthpucker','pucker']}
];
export function normalizeRigName(value:string):string {
 return value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
}
function scoreCandidate(field:RigSemanticField,bone:RigBoneDescriptor):{score:number;reason:string} {
 const name=normalizeRigName(bone.name),path=normalizeRigName(bone.path);
 const aliases=field.aliases.map(normalizeRigName).filter(Boolean);
 if(aliases.includes(name))return {score:.99,reason:'Nome do osso corresponde exatamente a um alias conhecido.'};
 const exactPath=aliases.find(a=>path.endsWith(a));
 if(exactPath)return {score:.94,reason:'Nome reconhecido no caminho hierárquico do nó.'};
 const contains=aliases.find(a=>a.length>3&&name.includes(a));
 if(contains)return {score:.88,reason:'Nome contém um identificador anatômico conhecido.'};
 const side=field.key.includes('esquerda')?'left':field.key.includes('direita')?'right':'';
 const sideOk=!side||name.includes(side)||name.endsWith(side==='left'?'l':'r');
 const tokens=field.key.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().split(/\s+/).filter(t=>t.length>2&&t!=='esquerdo'&&t!=='direito');
 const tokenHits=tokens.filter(t=>name.includes(normalizeRigName(t))).length;
 if(sideOk&&tokenHits>0)return {score:Math.min(.78,.56+tokenHits*.1),reason:'Correspondência parcial por nome e lateralidade.'};
 const p=bone.position;
 if(p){
  const centered=Math.abs(p.x)<.18,y=p.y;
  if(field.key==='cabeça'&&centered&&y>.82)return {score:.58,reason:'Inferência espacial: osso na região superior e central do avatar.'};
  if(field.key==='pescoço'&&centered&&y>.7&&y<=.9)return {score:.55,reason:'Inferência espacial: osso na faixa superior central, abaixo da cabeça.'};
  if(field.key==='tórax'&&centered&&y>.52&&y<=.78)return {score:.55,reason:'Inferência espacial: osso na região central superior do tronco.'};
  if(field.key==='coluna'&&centered&&y>.32&&y<=.72)return {score:.52,reason:'Inferência espacial: osso na linha central do tronco.'};
  if(field.key==='quadril'&&centered&&y>.22&&y<=.52)return {score:.55,reason:'Inferência espacial: osso na região central inferior do tronco.'};
  if(side&&p.x*(side==='left'?1:-1)>.08){
   if(field.key.includes('clavícula')&&y>.62&&y<.88)return {score:.56,reason:'Inferência espacial de ombro por altura e lateralidade presumida (+X = esquerda); confirme a orientação do avatar.'};
   if(field.key.includes('braço ')&&y>.48&&y<.82)return {score:.53,reason:'Inferência espacial de braço por lateralidade presumida (+X = esquerda); confirme a orientação do avatar.'};
   if(field.key.includes('antebraço')&&y>.3&&y<.7)return {score:.52,reason:'Inferência espacial de antebraço por altura e lateralidade presumida; confirme a orientação do avatar.'};
   if(field.key.startsWith('mão ')&&y>.18&&y<.62)return {score:.5,reason:'Inferência espacial de mão por extremidade e lateralidade presumida; confirme a orientação do avatar.'};
  }
 }
 return {score:0,reason:'Sem correspondência nominal ou espacial segura.'};
}
export function suggestRigBoneMap(bones:RigBoneDescriptor[]):RigSuggestion[] {
 const suggestions:RigSuggestion[]=[];
 const used=new Set<string>();
 for(const field of fields){
  const ranked=bones.map(b=>({bone:b,...scoreCandidate(field,b)})).filter(x=>x.score>0&&!used.has(x.bone.id)).sort((a,b)=>b.score-a.score);
  const best=ranked[0],second=ranked[1];
  if(!best)continue;
  const confidence=second&&best.score-second.score<.06?Math.min(best.score,.62):best.score;
  suggestions.push({key:field.key,nodeId:best.bone.id,boneName:best.bone.name,confidence,reason:confidence<.7?'Há mais de um candidato próximo; confirme manualmente.':best.reason});
  used.add(best.bone.id);
 }
 return suggestions;
}
export function suggestRigMorphMap(morphs:RigMorphDescriptor[]):Record<string,RigMorphDescriptor> {
 const result:Record<string,RigMorphDescriptor>={};
 for(const field of LIBRAS_MORPH_FIELDS){
  const aliases=field.aliases.map(normalizeRigName);
  const match=morphs.find(m=>aliases.includes(normalizeRigName(m.target)))||
   morphs.find(m=>aliases.some(a=>a.length>3&&normalizeRigName(m.target).includes(a)));
  if(match)result[field.key]=match;
 }
 return result;
}
