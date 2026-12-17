const DEFAULT_BASE='http://127.0.0.1:11434';
function localBase(value){
 const url=new URL(value||DEFAULT_BASE);
 const host=url.hostname.toLowerCase();
 if(!['127.0.0.1','localhost','::1','[::1]'].includes(host)||!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash)throw Object.assign(new Error('Ollama deve apontar para localhost; destinos remotos não são permitidos.'),{status:400});
 return url;
}
export function createOllamaRuntime({baseUrl=process.env.MULTIAI_OLLAMA_BASE_URL||DEFAULT_BASE,fetchImpl=fetch,timeoutMs=1800}={}){
 const base=localBase(baseUrl);
 const request=async pathname=>{
  const response=await fetchImpl(new URL(pathname,base),{headers:{accept:'application/json'},signal:AbortSignal.timeout(timeoutMs)});
  if(!response.ok)throw new Error('Ollama respondeu HTTP '+response.status+' em '+pathname+'.');
  return response.json();
 };
 const detect=async()=>{
  try{
   const [version,tags]=await Promise.all([request('/api/version'),request('/api/tags')]);
   const models=(Array.isArray(tags.models)?tags.models:[]).filter(item=>item&&typeof item.name==='string').map(item=>({name:item.name,model:item.model||item.name,digest:item.digest||null,sizeBytes:Number(item.size)||null,modifiedAt:item.modified_at||null,family:item.details?.family||null,parameterSize:item.details?.parameter_size||null,quantization:item.details?.quantization_level||null,format:item.details?.format||null}));
   return {available:true,baseUrl:base.origin,version:version.version||null,models,count:models.length,checkedAt:new Date().toISOString(),api:'Ollama native API'};
  }catch(error){return {available:false,baseUrl:base.origin,version:null,models:[],count:0,checkedAt:new Date().toISOString(),error:String(error?.message||error).slice(0,500)};}
 };
 return {detect};
}
