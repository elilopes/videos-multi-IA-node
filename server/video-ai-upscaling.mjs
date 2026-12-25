const unavailableReason='A super-resolução neural ainda não possui um adaptador nativo MultiAI validado. O caminho legado foi removido.';
const invalid=(message)=>Object.assign(new Error(message),{status:400});
export function createVideoAIUpscalingService(){
 const upscale=async input=>{
  if(!/^[A-Za-z0-9_-]{1,128}$/.test(String(input?.projectId||'')))throw invalid('Identificador de projeto inválido.');
  if(!/^[A-Za-z0-9_-]{1,128}$/.test(String(input?.objectId||'')))throw invalid('Identificador de vídeo inválido.');
  if(typeof input?.model!=='string'||!input.model.trim())throw invalid('Selecione um modelo de super-resolução.');
  throw Object.assign(new Error(unavailableReason),{status:501,code:'NATIVE_UPSCALING_UNAVAILABLE'});
 };
 return {status:async()=>({available:false,runtime:'native-diffusers',models:[],reason:unavailableReason}),upscale,run:upscale};
}
export const createVideoAIUpscaling=createVideoAIUpscalingService;
