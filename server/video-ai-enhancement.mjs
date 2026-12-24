/**
 * Native MultiAI video enhancement adapter boundary.
 * The retired ComfyUI runtime is never contacted or spawned here.
 * AI frame restoration remains unavailable until a persistent Diffusers
 * video-frame pipeline is registered and validated end-to-end.
 */
export function createVideoAIEnhancementService({objectStorage,outputDir}={}){
 return {
  async status(){
   return {available:false,runtime:'native-diffusers',reason:'O adaptador nativo de restauração de frames ainda não está validado. Nenhum runtime ComfyUI será iniciado como fallback.',requires:['PyTorch','Diffusers','video-frame-pipeline'],legacyRuntime:false};
  },
  async enhance(){
   throw Object.assign(new Error('Restauração de vídeo por IA ainda não está disponível: o adaptador nativo Diffusers precisa concluir a validação de processamento de frames, sincronização de áudio e exportação. O runtime ComfyUI não é mais utilizado.'),{status:501,code:'NATIVE_VIDEO_ENHANCEMENT_NOT_READY'});
  }
 };
}
