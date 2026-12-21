const text=value=>typeof value==='string'?value.trim():'';
const validImage=value=>typeof value==='string'&&/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value)&&value.length<=11*1024*1024;
const unique=items=>[...new Map(items.filter(x=>x&&validImage(x.dataUrl)).map(x=>[x.dataUrl,x])).values()];
const appendPrompt=(prompt,appendix,limit)=>{const base=text(prompt),extra=text(appendix);if(!extra)return base;const suffix='\n\nCONTINUIDADE NARRATIVA APROVADA:\n'+extra;if(base.length>=limit)return base.slice(0,limit);return base+suffix.slice(0,Math.max(0,limit-base.length));};
export function prepareProviderContinuity(input,context){
 const providerId=text(input?.providerId),model=text(input?.model||input?.models?.[providerId]),mode=input?.mode==='image-to-video'?'image-to-video':'text-to-video';
 if(!context||!text(context.promptAppendix))return {...input,continuityReport:{applied:false,reason:'no-context'}};
 const limits={runway:1000,kling:2500,veo:2500,replicate:2500,fal:2500};
 const output={...input,prompt:appendPrompt(input.prompt,context.promptAppendix,limits[providerId]||2500)};
 const candidates=unique([
  ...(context.referenceImages?.characters||[]).map(x=>({...x,role:'refer_image'})),
  ...(context.referenceImages?.environment||[]).map(x=>({...x,role:'refer_image'})),
 ]);
 const existing=Array.isArray(input.referenceImages)?input.referenceImages:[];
 const warnings=[];
 let selected=[];
 if(providerId==='kling'){
  const max=['kling-4.0','kling-4.0-flash'].includes(model)?10:1;
  selected=[...existing,...candidates].slice(0,max);
  output.referenceImages=selected;
  if(candidates.length>selected.filter(x=>candidates.includes(x)).length)warnings.push('Algumas referências foram omitidas pelo limite do modelo Kling.');
 }else if(providerId==='veo'){
  selected=[...existing,...candidates].slice(0,3);
  output.referenceImages=selected;
  if(candidates.length>Math.max(0,3-existing.length))warnings.push('Veo aceita no máximo três imagens de referência neste adaptador.');
 }else if(providerId==='runway'){
  if(mode==='image-to-video'&&!input.sourceImage&&!existing.length&&candidates.length){output.sourceImage=candidates[0].dataUrl;selected=[candidates[0]];}
  else if(candidates.length&&mode==='text-to-video')warnings.push('Runway text-to-video não recebe imagem de referência neste adaptador; contexto textual aplicado.');
  if(existing.length)selected=existing.slice(0,1);
 }else if(providerId==='replicate'||providerId==='fal'){
  const mapping=input.continuityMapping;
  if(mapping&&typeof mapping==='object'&&Array.isArray(mapping.imageFields)&&mapping.imageFields.length){
   const modelInput={...(input.modelInput||{})};
   for(let i=0;i<Math.min(mapping.imageFields.length,candidates.length);i++){
    const field=text(mapping.imageFields[i]);
    if(!/^[a-zA-Z0-9_]{1,64}$/.test(field))continue;
    modelInput[field]=candidates[i].dataUrl;selected.push(candidates[i]);
   }
   if(text(mapping.promptField)&&/^[a-zA-Z0-9_]{1,64}$/.test(mapping.promptField))modelInput[mapping.promptField]=output.prompt;
   output.modelInput=modelInput;
  }else {const modelInput={...(input.modelInput||{})};if(Object.prototype.hasOwnProperty.call(modelInput,'prompt'))modelInput.prompt=output.prompt;output.modelInput=modelInput;if(candidates.length)warnings.push('Replicate/fal.ai: configure os campos de imagem do modelo em continuityMapping; apenas o contexto textual foi aplicado.');}
 }
 output.continuityReport={applied:true,providerId,model,characterCount:context.characters?.length||0,environmentId:context.environment?.id||null,referenceImagesApplied:selected.length,referenceImagesAvailable:candidates.length,warnings,scope:'provider-adapter'};
 return output;
}
