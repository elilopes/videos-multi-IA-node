export function createVideoAIUpscaling(){
 const reason='A super-resolução neural ainda não possui um adaptador nativo MultiAI validado. O caminho legado foi removido.';
 return {status:async()=>({available:false,runtime:'native-diffusers',models:[],reason}),run:async()=>{throw Object.assign(new Error(reason),{status:501,code:'NATIVE_UPSCALING_UNAVAILABLE'});}};
}
