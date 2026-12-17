const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const normalize=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleUpperCase('pt-BR').replace(/[^\p{L}\p{N}]+/gu,' ').trim();

export function validateLibrasAnimationManifest(value){
  if(!value||value.schemaVersion!==1||value.language!=='pt-BR-LIBRAS'||value.rigProfile!=='multiai-upper-body-v1')throw fail('Manifesto incompatível: esperado schemaVersion 1, pt-BR-LIBRAS e multiai-upper-body-v1.');
  const license=value.license||{};
  if(typeof license.name!=='string'||!license.name.trim()||typeof license.attribution!=='string'||!license.attribution.trim()||(license.sourceUrl&&(!/^https:\/\//i.test(license.sourceUrl)||typeof license.sourceUrl!=='string'))||(!license.sourceUrl&&!(typeof license.source==='string'&&license.source.trim())))throw fail('Declare licença, atribuição e uma URL https ou identificador da fonte local.');
  if(license.useAllowed!==true||license.adaptationAllowed!==true||license.rightsConfirmed!==true)throw fail('Confirme os direitos de uso e adaptação dos clipes para a finalidade Libras declarada.',403);
  if(license.commercialUse!==undefined&&typeof license.commercialUse!=='boolean')throw fail('commercialUse deve ser true ou false.');
  if(license.redistribution!==undefined&&typeof license.redistribution!=='boolean')throw fail('redistribution deve ser true ou false.');
  if(!Array.isArray(value.clips)||!value.clips.length||value.clips.length>50000)throw fail('O manifesto deve conter de 1 a 50.000 mapeamentos.');
  const seen=new Set();
  const clips=value.clips.map((item,index)=>{
    const gloss=String(item?.gloss||'').trim().toLocaleUpperCase('pt-BR');
    const mmsGloss=String(item?.mmsGloss||'').trim();
    if(!gloss||!mmsGloss||/[\r\n,]/.test(mmsGloss)||mmsGloss.length>128)throw fail('Mapeamento inválido na posição '+index+'.');
    const key=normalize(gloss);
    if(seen.has(key))throw fail('Glosa duplicada: '+gloss);
    seen.add(key);
    return {gloss,mmsGloss};
  });
  return {schemaVersion:1,language:'pt-BR-LIBRAS',rigProfile:'multiai-upper-body-v1',license:{name:license.name.trim(),sourceUrl:license.sourceUrl||'',source:String(license.source||''),attribution:license.attribution.trim(),useAllowed:true,adaptationAllowed:true,commercialUse:license.commercialUse===true,redistribution:license.redistribution===true,rightsConfirmed:true},clips};
}
const cell=value=>{const text=String(value??'');return /[",\r\n]/.test(text)?'"'+text.replace(/"/g,'""')+'"':text;};

export function createLibrasMmsCsv(segments,manifest){
  const validated=validateLibrasAnimationManifest(manifest);
  if(!Array.isArray(segments)||!segments.length||segments.length>5000)throw fail('A sequência precisa conter de 1 a 5.000 segmentos.');
  const mapping=new Map(validated.clips.map(item=>[normalize(item.gloss),item.mmsGloss]));
  const rows=['maingloss,framestart,frameend,duration,transition,domarm,ndomarm'];
  for(const [index,segment] of segments.entries()){
    if(typeof segment.gloss!=='string'||!segment.gloss.trim())throw fail('O segmento '+index+' não possui glosa revisada.',422);
    const tokens=segment.gloss.trim().split(/\s+/u);
    const start=Number(segment.start),end=Number(segment.end);
    const segmentDuration=Number.isFinite(start)&&Number.isFinite(end)&&end>start?end-start:tokens.length*.38;
    const perSign=Math.max(.25,segmentDuration/tokens.length);
    for(const token of tokens){
      const mmsGloss=mapping.get(normalize(token));
      if(!mmsGloss)throw fail('A glosa "'+token+'" não está mapeada no dicionário de animações.',422);
      // MMS relative-time mode consumes duration in seconds; frame bounds remain zero.
      rows.push([mmsGloss,0,0,perSign.toFixed(3),'0.15','',''].map(cell).join(','));
    }
  }
  if(rows.length===1)throw fail('Nenhum sinal foi mapeado para a sequência MMS.',422);
  return rows.join('\n')+'\n';
}
