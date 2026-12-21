import { useMemo, useState } from 'react';
import { ShieldCheck, Sparkles, AlertTriangle, Check, X, RotateCcw, WandSparkles } from 'lucide-react';

type ProviderId='openai'|'gemini'|'claude'|'openai-compatible';
type Character={name:string;appearance?:string;visualIdentity?:string;bodyDescription?:string;wardrobe?:string;personality?:string;behavior?:string;continuityNotes?:string};
type Finding={id:string;level:'error'|'warning'|'info';title:string;detail:string;target:'text'|'json';replacement?:string};
type ReviewFinding={id:string;severity:'error'|'warning'|'info';action:'correct'|'remove'|'clarify'|'improve';reason:string;original:string;suggestion:string};
type ReviewResult={correctedPrompt:string|null;correctedJson:Record<string,unknown>|null;findings:ReviewFinding[];preservedFacts:string[];assumptions:string[];questions:string[];summary:string};
type Props={text:string;json:string;characters?:Character[];projectContext?:string;onApplyText:(value:string)=>void;onApplyJson:(value:string)=>void};
const providers:{id:ProviderId;name:string;model:string}[]=[
 {id:'openai',name:'OpenAI',model:'gpt-4o-mini'},
 {id:'gemini',name:'Google Gemini',model:'gemini-2.5-flash'},
 {id:'claude',name:'Anthropic Claude',model:'claude-3-5-haiku-latest'},
 {id:'openai-compatible',name:'OpenAI-compatible / Ollama / LM Studio',model:'llama3.1:8b'}
];
const clean=(s:string)=>s.replace(/[ \t]+/g,' ').replace(/\n{3,}/g,'\n\n').trim();
function inspectText(value:string):Finding[]{
 const out:Finding[]=[];const t=value.trim();if(!t)return out;
 if(/\b(?:vários|muitos|alguns)\b/i.test(t)&&!/(?:personagens|pessoas|objetos|elementos)\b/i.test(t))out.push({id:'vague-quantity',level:'warning',title:'Quantidade ambígua',detail:'Especifique quantos sujeitos devem aparecer e quais são eles.',target:'text'});
 if(/\b(?:muda|transforma|troca)\b/i.test(t)&&/\b(?:roupa|rosto|aparência|corpo)\b/i.test(t)&&!/\b(?:sem mudar|mantendo|preservando)\b/i.test(t))out.push({id:'identity-drift',level:'warning',title:'Possível mudança involuntária de identidade',detail:'Se a identidade deve permanecer igual, declare explicitamente quais atributos não podem mudar.',target:'text'});
 if(/\b(?:e|enquanto|ao mesmo tempo)\b/i.test(t)&&/(?:parado|imóvel|estático)/i.test(t)&&/(?:corre|caminha|dança|salta)/i.test(t))out.push({id:'motion-conflict',level:'error',title:'Possível conflito de movimento',detail:'Defina uma sequência temporal para ações incompatíveis.',target:'text'});
 if(/\b(?:câmera|camera)\b/i.test(t)&&/(?:fixa|estática|parada)/i.test(t)&&/(?:orbit|órbita|travelling|dolly|panorâmica)/i.test(t))out.push({id:'camera-conflict',level:'error',title:'Movimentos de câmera contraditórios',detail:'Escolha câmera fixa ou movimento específico, ou divida o movimento em etapas.',target:'text'});
 const sentences=t.split(/(?<=[.!?])\s+/);if(sentences.length>1&&new Set(sentences.map(s=>s.toLocaleLowerCase())).size<sentences.length)out.push({id:'duplicate',level:'info',title:'Trechos repetidos',detail:'Há frases duplicadas que podem aumentar o ruído do prompt.',target:'text',replacement:[...new Set(sentences)].join(' ')});
 return out;
}
function inspectJson(value:string):Finding[]{
 if(!value.trim())return [];
 try{const parsed=JSON.parse(value);if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))return [{id:'root',level:'error',title:'Raiz JSON inválida',detail:'O prompt estruturado precisa ser um objeto JSON.',target:'json'}];
 const out:Finding[]=[];const walk=(v:unknown,path:string)=>{if(Array.isArray(v)){v.forEach((x,i)=>walk(x,path+'['+i+']'));return;}if(v&&typeof v==='object'){for(const [k,x] of Object.entries(v))walk(x,path?path+'.'+k:k);return;}if(typeof v==='string'&&/(?:TODO|TBD|descreva aqui|insira aqui|undefined)/i.test(v))out.push({id:'placeholder-'+path,level:'warning',title:'Campo com placeholder',detail:'O campo '+path+' contém texto provisório que precisa ser definido.',target:'json'});};walk(parsed,'');
 if(/"duration_seconds"\s*:\s*0/.test(JSON.stringify(parsed)))out.push({id:'json-duration',level:'error',title:'Duração inválida',detail:'duration_seconds deve ser maior que zero.',target:'json'});return out;
 }catch(e){return [{id:'json-syntax',level:'error',title:'Erro de sintaxe JSON',detail:e instanceof Error?e.message:'JSON inválido.',target:'json'}];}
}
export default function PromptQualityPanel({text,json,characters=[],projectContext='',onApplyText,onApplyJson}:Props){
 const [enabled,setEnabled]=useState(false);const [show,setShow]=useState(true);const [providerId,setProviderId]=useState<ProviderId>('openai');const [model,setModel]=useState('gpt-4o-mini');const [fallbackId,setFallbackId]=useState<'none'|ProviderId>('none');const [fallbackModel,setFallbackModel]=useState('');const [busy,setBusy]=useState(false);const [error,setError]=useState('');const [review,setReview]=useState<ReviewResult|null>(null);const [reviewMode,setReviewMode]=useState<'text'|'json'>('text');const [originalText,setOriginalText]=useState('');const [originalJson,setOriginalJson]=useState('');
 const localFindings=useMemo(()=>[...inspectText(text),...inspectJson(json)],[text,json]);
 const selected=providers.find(p=>p.id===providerId)!;
 const parseResponse=async(response:Response)=>{const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'Falha na revisão (HTTP '+response.status+').');return data;};
 const runReview=async(mode:'text'|'json')=>{
  if(busy)return;let parsed:Record<string,unknown>|undefined;
  if(mode==='text'&&!text.trim()){setError('Digite um prompt em texto antes de revisar.');return;}
  if(mode==='json'){try{const value=JSON.parse(json);if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('A raiz precisa ser um objeto JSON.');parsed=value;}catch(e){setError('Corrija a sintaxe antes da revisão por IA: '+(e instanceof Error?e.message:'JSON inválido'));return;}}
  setBusy(true);setError('');setReview(null);setReviewMode(mode);setOriginalText(text);setOriginalJson(json);
  try{
   const fallbacks=fallbackId!=='none'&&fallbackModel.trim()?[{providerId:fallbackId,model:fallbackModel.trim()}]:[];
   const response=await fetch('/api/prompt-quality/review',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({mode,prompt:mode==='text'?text:undefined,promptJson:mode==='json'?parsed:undefined,primary:{providerId,model:model.trim()},fallbacks,projectContext,characterContext:characters.map(c=>({name:c.name,appearance:c.appearance||c.visualIdentity||'',bodyDescription:c.bodyDescription||'',wardrobe:c.wardrobe||'',personality:c.personality||'',behavior:c.behavior||'',continuityNotes:c.continuityNotes||''}))})});
   const data=await parseResponse(response);setReview(data.result as ReviewResult);
  }catch(e){setError(e instanceof Error?e.message:'Não foi possível revisar o prompt.');}finally{setBusy(false);}
 };
 const applyReview=()=>{if(!review)return;if(reviewMode==='text'&&review.correctedPrompt!==null)onApplyText(review.correctedPrompt);if(reviewMode==='json'&&review.correctedJson!==null)onApplyJson(JSON.stringify(review.correctedJson,null,2));};
 const hasSuggestion=reviewMode==='text'?typeof review?.correctedPrompt==='string':Boolean(review?.correctedJson);
 const findings=review?.findings||[];
 return <section className="prompt-quality-panel">
  <label className="prompt-quality-toggle"><input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)}/><span><strong><ShieldCheck size={15}/> Revisão opcional de prompt com IA</strong><small>Auditoria semântica, correção, exclusão de redundâncias e identificação de informações não fundamentadas. O original só muda com sua aprovação.</small></span></label>
  {enabled&&<div className="prompt-quality-results">
   <div className="prompt-quality-heading"><div><strong><Sparkles size={15}/> Revisão semântica e diagnóstico local</strong><small>{localFindings.length} alerta(s) local(is)</small></div><button type="button" className="text-button" onClick={()=>setShow(v=>!v)}>{show?'Ocultar':'Mostrar'}</button></div>
   {show&&<><div className="prompt-review-config">
    <label>Provedor de revisão<select value={providerId} onChange={e=>{const id=e.target.value as ProviderId;setProviderId(id);setModel(providers.find(p=>p.id===id)?.model||'');}}>{providers.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
    <label>Modelo<input value={model} onChange={e=>setModel(e.target.value)} placeholder={selected.model}/></label>
    <label>Fallback (opcional)<select value={fallbackId} onChange={e=>{const id=e.target.value as 'none'|ProviderId;setFallbackId(id);setFallbackModel(id==='none'?'':providers.find(p=>p.id===id)?.model||'');}}><option value="none">Não usar fallback</option>{providers.filter(p=>p.id!==providerId).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
    {fallbackId!=='none'&&<label>Modelo de fallback<input value={fallbackModel} onChange={e=>setFallbackModel(e.target.value)}/></label>}
   </div>
   <div className="prompt-quality-actions"><button type="button" className="secondary-button" disabled={!text.trim()||busy} onClick={()=>void runReview('text')}>{busy&&reviewMode==='text'?<><Sparkles size={14}/> Revisando...</>:'Revisar prompt de texto'}</button><button type="button" className="secondary-button" disabled={!json.trim()||busy} onClick={()=>void runReview('json')}>{busy&&reviewMode==='json'?'Revisando...':'Revisar JSON'}</button></div>
   {localFindings.map(f=><article className={'prompt-quality-finding '+f.level} key={f.id}><div>{f.level==='error'?<X size={15}/>:f.level==='warning'?<AlertTriangle size={15}/>:<ShieldCheck size={15}/>}</div><section><strong>{f.title}</strong><p>{f.detail}</p>{f.replacement&&<button type="button" className="text-button" onClick={()=>onApplyText(f.replacement!)}>Aplicar remoção de duplicatas</button>}</section></article>)}
   {error&&<p className="prompt-quality-error"><AlertTriangle size={14}/>{error}</p>}
   {review&&<section className="prompt-ai-review"><div className="prompt-quality-heading"><strong><WandSparkles size={15}/> Resultado da revisão · {findings.length} sugestão(ões)</strong><button type="button" className="text-button" onClick={()=>setReview(null)}>Fechar</button></div><p>{review.summary||'Análise concluída.'}</p>
    {findings.map((f,i)=><article className={'prompt-quality-finding '+f.severity} key={f.id+'-'+i}><div>{f.severity==='error'?<X size={15}/>:f.severity==='warning'?<AlertTriangle size={15}/>:<Check size={15}/>}</div><section><strong>{f.action==='remove'?'Sugestão de exclusão':f.action==='correct'?'Correção':f.action==='clarify'?'Esclarecimento':'Melhoria'} · {f.severity}</strong><p>{f.reason}</p>{f.original&&<blockquote>{f.original}</blockquote>}{f.suggestion&&<p><strong>Sugestão:</strong> {f.suggestion}</p>}</section></article>)}
    {hasSuggestion&&<section className="prompt-review-preview"><strong>Versão proposta · não aplicada</strong><pre>{reviewMode==='text'?review.correctedPrompt:JSON.stringify(review.correctedJson,null,2)}</pre></section>}
    {review.preservedFacts.length>0&&<details><summary>Fatos preservados ({review.preservedFacts.length})</summary><ul>{review.preservedFacts.map((x,i)=><li key={i}>{x}</li>)}</ul></details>}
    {review.assumptions.length>0&&<details><summary>Suposições identificadas ({review.assumptions.length})</summary><ul>{review.assumptions.map((x,i)=><li key={i}>{x}</li>)}</ul></details>}
    {review.questions.length>0&&<details><summary>Perguntas que precisam de esclarecimento ({review.questions.length})</summary><ul>{review.questions.map((x,i)=><li key={i}>{x}</li>)}</ul></details>}
    {hasSuggestion&&<div className="prompt-quality-actions"><button type="button" className="primary-button" onClick={applyReview}><Check size={14}/> Aprovar e aplicar revisão</button><button type="button" className="secondary-button" onClick={()=>{onApplyText(originalText);onApplyJson(originalJson);setReview(null);}}><RotateCcw size={14}/> Restaurar original</button></div>}
   </section>}
   <small className="prompt-json-help">O prompt e o contexto do personagem são enviados ao provedor escolhido para análise. As chaves permanecem no backend. Revise o resultado: nenhuma IA garante ausência de alucinações.</small>
   </>}
  </div>}
 </section>;
}
