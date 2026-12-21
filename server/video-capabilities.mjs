const modelCatalog = [
 {providerId:'kling',model:'kling-4.5-preview',label:'Kling 4.5 Preview',minDuration:3,maxDuration:45,durationStep:1,durations:'range',resolutions:['480p','1080p'],modes:['text-to-video','image-to-video'],audio:{supported:true,optional:false,native:true,priceIncluded:true},extension:{supported:false},adapterReady:true,pricing:{billing:'per-second',currency:'Kling Units',rates:{'480p':0.42,'1080p':1.57}},pricingSource:'Kling API pricing; rates are published Units/s and may change.'},
 {providerId:'kling',model:'kling-4.0',label:'Kling 4.0',minDuration:3,maxDuration:30,durationStep:1,durations:'range',resolutions:['720p','1080p','4k'],modes:['text-to-video','image-to-video','start-end-transition'],audio:{supported:true,optional:true,native:true,priceIncluded:true},extension:{supported:false,providerDocumented:true,maxDuration:120},adapterReady:true,pricing:{billing:'per-second',currency:'Kling Units',rates:{'720p':1,'1080p':1.5,'4k':3.5}},pricingSource:'Kling API pricing; output-only rates, no input video.'},
 {providerId:'kling',model:'kling-4.0-flash',label:'Kling 4.0 Flash',minDuration:3,maxDuration:20,durationStep:1,durations:'range',resolutions:['720p'],modes:['text-to-video','image-to-video'],audio:{supported:true,optional:true,native:true,priceIncluded:true},extension:{supported:false},adapterReady:true,pricing:{billing:'per-second',currency:'Kling Units',rates:{'720p':0.6}},pricingSource:'Kling API pricing; output-only rate.'},
 {providerId:'kling',model:'kling-3.0',label:'Kling 3.0',minDuration:3,maxDuration:15,durationStep:1,durations:'range',resolutions:['720p','1080p','4k'],modes:['text-to-video','image-to-video'],audio:{supported:true,optional:true,native:true,priceIncluded:false},extension:{supported:false},adapterReady:true,pricing:{billing:'per-second-audio-tier',currency:'Kling Units',rates:{'720p':0.6,'1080p':0.8,'4k':3},audioRates:{'720p':0.9,'1080p':1.2,'4k':3}},pricingSource:'Kling API pricing; native-audio rate tier.'},
 {providerId:'kling',model:'kling-2.6',label:'Kling 2.6',minDuration:5,maxDuration:10,durationStep:5,durations:[5,10],resolutions:['720p','1080p'],modes:['text-to-video','image-to-video'],audio:{supported:true,optional:true,native:true,priceIncluded:false},extension:{supported:false},adapterReady:true},
 {providerId:'kling',model:'kling-2.5-turbo',label:'Kling 2.5 Turbo Pro',minDuration:5,maxDuration:10,durationStep:5,durations:[5,10],resolutions:['720p','1080p'],modes:['text-to-video','image-to-video'],audio:{supported:false,optional:false,native:false},extension:{supported:false},adapterReady:true},
 {providerId:'veo',model:'veo-3.1-generate-001',label:'Veo 3.1',minDuration:4,maxDuration:8,durationStep:2,durations:[4,6,8],imageToVideoDurations:[8],resolutions:['720p','1080p','4k'],modes:['text-to-video','image-to-video','start-end-transition'],audio:{supported:true,optional:true,native:true,priceIncluded:false},extension:{supported:false,providerDocumented:true},adapterReady:true,pricing:{billing:'per-generation',currency:'USD',rates:{'720p':{audio:0.4,silent:0.2},'1080p':{audio:0.4,silent:0.2},'4k':{audio:0.6,silent:0.4}}},pricingSource:'Google Cloud Vertex AI published Veo 3.1 price per output.'},
 {providerId:'veo',model:'veo-3.1-fast-generate-001',label:'Veo 3.1 Fast',minDuration:4,maxDuration:8,durationStep:2,durations:[4,6,8],imageToVideoDurations:[8],resolutions:['720p','1080p','4k'],modes:['text-to-video','image-to-video','start-end-transition'],audio:{supported:true,optional:true,native:true,priceIncluded:false},extension:{supported:false,providerDocumented:true},adapterReady:true,pricing:{billing:'per-generation',currency:'USD',rates:{'720p':{audio:0.1,silent:0.08},'1080p':{audio:0.12,silent:0.1},'4k':{audio:0.3,silent:0.25}}},pricingSource:'Google Cloud Vertex AI published Veo 3.1 Fast price per output.'},
 {providerId:'veo',model:'veo-3.1-lite-generate-001',label:'Veo 3.1 Lite',minDuration:4,maxDuration:8,durationStep:2,durations:[4,6,8],imageToVideoDurations:[8],resolutions:['720p','1080p'],modes:['text-to-video','image-to-video'],audio:{supported:true,optional:true,native:true,priceIncluded:false},extension:{supported:true},adapterReady:false,pricing:{billing:'per-generation',currency:'USD',rates:{'720p':{audio:0.05,silent:0.03},'1080p':{audio:0.08,silent:0.05}}},pricingSource:'Google Cloud Vertex AI published Veo 3.1 Lite price per output.'},
 {providerId:'runway',model:'Gen-4.5',label:'Runway Gen-4.5',minDuration:2,maxDuration:10,durationStep:1,durations:'range',resolutions:['720p'],modes:['text-to-video','image-to-video'],audio:{supported:false,optional:false,native:false},extension:{supported:false},adapterReady:true,pricing:{billing:'per-second',currency:'Runway credits',rates:{'720p':12,'1080p':12}},pricingSource:'Runway Dev published Gen-4.5 rate; verify the billing account/endpoint.'},
 {providerId:'runway',model:'Gen-4 Turbo',label:'Runway Gen-4 Turbo',minDuration:5,maxDuration:10,durationStep:5,durations:[5,10],resolutions:['720p'],modes:['image-to-video'],audio:{supported:false,optional:false,native:false},extension:{supported:false},adapterReady:true}
];
const find=(providerId,model)=>modelCatalog.find(item=>item.providerId===providerId&&item.model===model)||null;
export function listVideoModelCapabilities(){return modelCatalog.map(item=>({...item,pricing:item.pricing?{...item.pricing,rates:{...item.pricing.rates}}:null}));}
export function getVideoModelCapability(providerId,model){const item=find(providerId,model);return item?{...item,pricing:item.pricing?{...item.pricing,rates:{...item.pricing.rates}}:null}:{providerId,model,label:model||'Modelo configurado pelo usuário',minDuration:null,maxDuration:null,durations:null,resolutions:[],modes:['text-to-video','image-to-video'],audio:{supported:null,optional:null,native:null},extension:{supported:null},adapterReady:['replicate','fal'].includes(providerId),capabilityVerified:false,pricing:null,pricingSource:null};}
export function validateVideoGenerationRequest(input,{requireAdapter=false}={}){
 const providerId=String(input.providerId||''),model=String(input.model||''),cap=getVideoModelCapability(providerId,model),errors=[],warnings=[];
 if(requireAdapter&&!cap.adapterReady)errors.push('O adaptador ainda não está habilitado para este modelo.');
 const duration=Number(input.durationSeconds),resolution=String(input.resolution||'720p').toLowerCase(),mode=input.transitionMode?'start-end-transition':String(input.mode||'text-to-video'),audio=input.audioMode==='with-audio';
 if(!Number.isFinite(duration)||duration<=0)errors.push('Informe uma duração válida.');
 if(cap.minDuration!==null){
  const durationOk=Array.isArray(cap.durations)?cap.durations.includes(duration):duration>=cap.minDuration&&duration<=cap.maxDuration&&Number.isInteger((duration-cap.minDuration)/cap.durationStep);
  if(!durationOk)errors.push('Duração incompatível com '+cap.label+'. Limites: '+(Array.isArray(cap.durations)?cap.durations.join(', '):cap.minDuration+'–'+cap.maxDuration)+' segundos.');
  if(!cap.resolutions.includes(resolution))errors.push('Resolução '+resolution+' não é suportada por '+cap.label+'. Opções: '+cap.resolutions.join(', ')+'.');
  if(!cap.modes.includes(mode))errors.push('Modo '+mode+' não é suportado por '+cap.label+'.');
  if(mode==='image-to-video'&&Array.isArray(cap.imageToVideoDurations)&&!cap.imageToVideoDurations.includes(duration))errors.push('Image-to-video neste modelo aceita somente '+cap.imageToVideoDurations.join(', ')+' segundos.');
  if(audio&&!cap.audio.supported)errors.push('O modelo selecionado não gera áudio nativamente neste adaptador.');\n  if(!audio&&cap.audio.supported&&!cap.audio.optional)errors.push('Este modelo gera áudio nativamente e não oferece opção de saída muda neste endpoint.');
  if(!audio&&cap.audio.supported===false)warnings.push('Este modelo não oferece geração nativa de áudio; adicione a trilha na pós-produção.');
 }else warnings.push('Limites de duração, resolução e áudio não foram verificados para este modelo dinâmico. O endpoint do agregador fará a validação final.');
 return {valid:errors.length===0,errors,warnings,capability:cap};
}
export function estimateVideoGeneration(input){
 const validation=validateVideoGenerationRequest(input);
 if(!validation.valid)return {valid:false,errors:validation.errors,warnings:validation.warnings,capability:validation.capability};
 const cap=validation.capability,variants=Math.max(1,Math.min(3,Math.floor(Number(input.variantsCount)||1))),duration=Number(input.durationSeconds),resolution=String(input.resolution||'720p').toLowerCase(),audio=input.audioMode==='with-audio';
 let unitPrice=null,currency=null,billing=null,total=null,formula=null;
 const price=cap.pricing;
 if(price){
  currency=price.currency;billing=price.billing;
  if(price.billing==='per-second'||price.billing==='per-second-audio-tier'){
   unitPrice=price.billing==='per-second-audio-tier'&&audio?(price.audioRates?.[resolution]??price.rates?.[resolution]):price.rates?.[resolution];
   if(Number.isFinite(unitPrice)){total=Math.round(unitPrice*duration*variants*10000)/10000;formula=unitPrice+' '+currency+'/s × '+duration+'s × '+variants;}
  }else if(price.billing==='per-generation'){
   const tier=price.rates?.[resolution],amount=typeof tier==='number'?tier:tier?.[audio?'audio':'silent'];
   if(Number.isFinite(amount)){unitPrice=amount;total=Math.round(amount*variants*10000)/10000;formula=amount+' '+currency+'/generation × '+variants;}
  }
 }
 return {valid:true,providerId:cap.providerId,model:cap.model,durationSeconds:duration,resolution,audioMode:audio?'with-audio':'no-audio',variantsCount:variants,capabilityVerified:cap.minDuration!==null,maximumDurationSeconds:cap.maxDuration,pricingAvailable:total!==null,unitPrice,currency,billing,estimatedTotal:total,formula,pricingSource:cap.pricingSource,warnings:validation.warnings};
}
