import { useMemo, useState } from 'react';
import { ShieldCheck, Sparkles, AlertTriangle, Check, X } from 'lucide-react';

type Props={text:string;json:string;onApplyText:(value:string)=>void;onApplyJson:(value:string)=>void};
type Finding={id:string;level:'error'|'warning'|'info';title:string;detail:string;target:'text'|'json';replacement?:string};
const clean=(s:string)=>s.replace(/[ \t]+/g,' ').replace(/\n{3,}/g,'\n\n').trim();
function inspectText(value:string):Finding[]{
 const out:Finding[]=[];const t=value.trim();
 if(!t)return out;
 if(/\b(?:vários|muitos|alguns)\b/i.test(t)&&!/(?:personagens|pessoas|objetos|elementos)\b/i.test(t))out.push({id:'vague-quantity',level:'warning',title:'Quantidade ambígua',detail:'Especifique quantos sujeitos devem aparecer e quais são eles.',target:'text'});
 if(/\b(?:sempre|nunca|exatamente|perfeito|100%)\b/i.test(t))out.push({id:'absolute',level:'warning',title:'Regra absoluta sem critério verificável',detail:'Confirme se essa restrição é realmente necessária; termos absolutos podem ser interpretados de forma inconsistente.',target:'text'});
 if(/\b(?:muda|transforma|troca)\b/i.test(t)&&/\b(?:roupa|rosto|aparência|corpo)\b/i.test(t)&&!/\b(?:sem mudar|mantendo|preservando)\b/i.test(t))out.push({id:'identity-drift',level:'warning',title:'Possível mudança involuntária de identidade',detail:'Se a identidade deve permanecer igual, declare explicitamente quais atributos não podem mudar.',target:'text'});
 if(/\b(?:e|enquanto|ao mesmo tempo)\b/i.test(t)&&/(?:parado|imóvel|estático)/i.test(t)&&/(?:corre|caminha|dança|salta)/i.test(t))out.push({id:'motion-conflict',level:'error',title:'Possível conflito de movimento',detail:'O sujeito não pode estar imóvel e executar simultaneamente uma ação incompatível. Defina a sequência temporal.',target:'text'});
 if(/\b(?:câmera|camera)\b/i.test(t)&&/(?:fixa|estática|parada)/i.test(t)&&/(?:orbit|órbita|travelling|dolly|panorâmica)/i.test(t))out.push({id:'camera-conflict',level:'error',title:'Movimentos de câmera contraditórios',detail:'Escolha câmera fixa ou movimento específico, ou divida o movimento em etapas.',target:'text'});
 if(/\b(?:fundo|cenário)\b/i.test(t)&&/\b(?:muda|troca|transforma)\b/i.test(t)&&!/\b(?:corte|transição|depois|em seguida)\b/i.test(t))out.push({id:'scene-transition',level:'warning',title:'Transição de cenário pouco definida',detail:'Informe se a mudança ocorre por corte, transição contínua ou mudança de plano.',target:'text'});
 const sentences=t.split(/(?<=[.!?])\s+/);if(sentences.length>1&&new Set(sentences.map(s=>s.toLocaleLowerCase())).size<sentences.length)out.push({id:'duplicate',level:'info',title:'Trechos repetidos',detail:'Há frases duplicadas que podem aumentar o ruído do prompt.',target:'text',replacement:[...new Set(sentences)].join(' ')});
 return out;
}
function inspectJson(value:string):Finding[]{
 if(!value.trim())return [];
 try{
  const parsed=JSON.parse(value);if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))return [{id:'root',level:'error',title:'Raiz JSON inválida',detail:'O prompt estruturado precisa ser um objeto JSON.',target:'json'}];
  const out:Finding[]=[];
  const walk=(v:any,path:string)=>{if(Array.isArray(v)){v.forEach((x,i)=>walk(x,path+'['+i+']'));return;}if(v&&typeof v==='object'){for(const [k,x] of Object.entries(v))walk(x,path?path+'.'+k:k);return;}if(typeof v==='string'&&/(?:TODO|TBD|descreva aqui|insira aqui|undefined|null)/i.test(v))out.push({id:'placeholder-'+path,level:'warning',title:'Campo com placeholder',detail:'O campo '+path+' contém texto provisório ou valor que precisa ser definido.',target:'json'});};
  walk(parsed,'');
  const flat=JSON.stringify(parsed).toLocaleLowerCase();
  if(/"camera"[^}]{0,300}(?:fixed|static|estática|fixa)/.test(flat)&&/(?:orbit|travelling|dolly)/.test(flat))out.push({id:'json-camera',level:'warning',title:'Verifique a coerência da câmera',detail:'O JSON pode combinar câmera fixa com movimento. Confira os campos de câmera.',target:'json'});
  if(/"duration_seconds"\s*:\s*0/.test(flat))out.push({id:'json-duration',level:'error',title:'Duração inválida',detail:'duration_seconds deve ser maior que zero.',target:'json'});
  return out;
 }catch(e){return [{id:'json-syntax',level:'error',title:'Erro de sintaxe JSON',detail:e instanceof Error?e.message:'JSON inválido.',target:'json'}];}
}
export default function PromptQualityPanel({text,json,onApplyText,onApplyJson}:Props){
 const [enabled,setEnabled]=useState(false);const [show,setShow]=useState(true);
 const findings=useMemo(()=>[...inspectText(text),...inspectJson(json)],[text,json]);
 const applyCleanText=()=>onApplyText(clean(text));
 const applyFormattedJson=()=>{try{onApplyJson(JSON.stringify(JSON.parse(json),null,2));}catch{}};
 const errors=findings.filter(x=>x.level==='error').length;
 return <section className="prompt-quality-panel">
  <label className="prompt-quality-toggle"><input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)}/><span><strong><ShieldCheck size={15}/> Revisão opcional de prompt</strong><small>Verifica ambiguidades, contradições, placeholders e estrutura. O texto original não é alterado automaticamente.</small></span></label>
  {enabled&&<div className="prompt-quality-results">
   <div className="prompt-quality-heading"><div><strong><Sparkles size={15}/> Diagnóstico de consistência</strong><small>{findings.length} apontamento(s) · {errors} erro(s)</small></div><button type="button" className="text-button" onClick={()=>setShow(v=>!v)}>{show?'Ocultar':'Mostrar'}</button></div>
   {show&&(findings.length?findings.map(f=><article className={'prompt-quality-finding '+f.level} key={f.id}><div>{f.level==='error'?<X size={15}/>:f.level==='warning'?<AlertTriangle size={15}/>:<ShieldCheck size={15}/>}</div><section><strong>{f.title}</strong><p>{f.detail}</p>{f.replacement&&<button type="button" className="text-button" onClick={()=>onApplyText(f.replacement!)}>Aplicar remoção de duplicatas</button>}</section></article>):<p className="planner-note"><Check size={14}/> Nenhum problema estrutural detectado pelas verificações locais. Isso não garante que o modelo não alucinará.</p>)}
   <div className="prompt-quality-actions"><button type="button" className="secondary-button" disabled={!text.trim()} onClick={applyCleanText}>Normalizar espaços e linhas</button><button type="button" className="secondary-button" disabled={!json.trim()||findings.some(x=>x.id==='json-syntax'||x.id==='root')} onClick={applyFormattedJson}>Formatar JSON</button></div>
   <small className="prompt-json-help">Esta primeira camada é determinística e local; não chama um modelo nem inventa fatos. As recomendações são sugestões, não prova de ausência de alucinação.</small>
  </div>}
 </section>;
}
