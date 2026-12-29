import { validateVideoGenerationRequest } from './video-capabilities.mjs';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';

const terminal = new Set(['succeeded','failed','cancelled']);
const now=()=>new Date().toISOString();
const safeJob=({payload,...job})=>job;
const validId=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(v);
const fail=(message,status=400)=>Object.assign(new Error(message),{status});

function pricingFromEnv(raw=process.env.MULTIAI_VIDEO_PRICING_JSON||'{}'){
  let parsed;try{parsed=JSON.parse(raw);}catch{throw new Error('MULTIAI_VIDEO_PRICING_JSON precisa ser JSON válido.');}
  const result={};
  for(const [provider,models] of Object.entries(parsed||{})){
    if(!['kling','veo','runway','replicate','fal'].includes(provider)||!models||typeof models!=='object')continue;
    result[provider]={};
    for(const [model,rate] of Object.entries(models)){
      const value=Number(rate);
      if(Number.isFinite(value)&&value>=0)result[provider][model]=value;
    }
  }
  return result;
}

export function createVideoOrchestrator({statePath,jobStore,submitVideo,runLocalVideo,getVideoJobs=()=>[],isConfigured,onVideoCompleted=async()=>({status:'skipped',reason:'capture-not-configured'}),pricing=pricingFromEnv(),maxConcurrent=Number(process.env.MULTIAI_VIDEO_MAX_CONCURRENT||3),maxProjectConcurrent=Number(process.env.MULTIAI_VIDEO_MAX_PROJECT_CONCURRENT||2),maxLocalConcurrent=Number(process.env.MULTIAI_VIDEO_MAX_LOCAL_CONCURRENT||1)}){
  const globalLimit=Number.isFinite(maxConcurrent)?Math.max(1,Math.min(32,Math.floor(maxConcurrent))):3;
  const projectLimit=Number.isFinite(maxProjectConcurrent)?Math.max(1,Math.min(globalLimit,Math.floor(maxProjectConcurrent))):Math.min(2,globalLimit);
  const localLimit=Number.isFinite(maxLocalConcurrent)?Math.max(1,Math.min(globalLimit,Math.floor(maxLocalConcurrent))):1;
  let jobs=[];let budgets={};let idempotency={};let queue=[];let active=0;let localActive=0;let timer;let refreshing=false;const activeByProject=new Map();const pendingTasks=new Set();const controllers=new Map();let chain=Promise.resolve();
  const persist=()=>{chain=chain.then(async()=>{const snapshot={version:2,jobs,budgets,idempotency};if(jobStore)await jobStore.write('orchestrator',snapshot);else{await fs.mkdir(path.dirname(statePath),{recursive:true,mode:0o700});const tmp=statePath+'.'+process.pid+'.tmp';await fs.writeFile(tmp,JSON.stringify(snapshot),{mode:0o600});await fs.rename(tmp,statePath);await fs.chmod(statePath,0o600).catch(()=>{});}});return chain;};
  const cost=(provider,model,duration)=>{const rate=pricing?.[provider]?.[model];return Number.isFinite(rate)?Math.round(rate*duration*10000)/10000:null;};
  const candidates=input=>{
    const ids=['kling','veo','runway','replicate','fal'];
    return ids.filter(providerId=>{
      if(!isConfigured(providerId)||(input.allowedProviders&&!input.allowedProviders.includes(providerId)))return false;
      const duration=Number(input.durationSeconds||(providerId==='veo'?8:5));
      const model=input.models?.[providerId]||(providerId==='veo'?'veo-3.1-fast-generate-001':providerId==='runway'?'Gen-4.5':providerId==='kling'?(duration>30?'kling-4.5-preview':'kling-4.0'):'');
      if((providerId==='replicate'||providerId==='fal')&&(!model||typeof model!=='string'||model.length>256))return false;
      const validation=validateVideoGenerationRequest({...input,providerId,model,durationSeconds:duration});
      if(!validation.valid||!validation.capability.adapterReady)return false;
      const refs=Array.isArray(input.referenceImages)?input.referenceImages:[];
      const images=input.mode==='image-to-video'?(refs.length||(input.sourceImage?1:0)):0;
      const transition=input.transitionMode===true||refs.some(x=>x?.role==='last_frame');
      if(transition&&(providerId!=='kling'||!['kling-4.0','kling-4.0-flash','kling-4.5-preview'].includes(model)||refs.filter(x=>x?.role==='first_frame').length!==1||refs.filter(x=>x?.role==='last_frame').length!==1||refs.length!==2))return false;
      if(providerId==='veo'&&(![4,6,8].includes(duration)||images>3||!String(input.outputGcsUri||'').startsWith('gs://')))return false;
      if(providerId==='runway'&&(!Number.isInteger(duration)||duration<2||duration>10||images>1||(model==='Gen-4 Turbo'&&input.mode!=='image-to-video')||(input.mode==='text-to-video'&&input.aspectRatio==='1:1')))return false;
      if(providerId==='kling'&&(duration<3||duration>(model==='kling-4.5-preview'?45:model==='kling-4.0'?30:model==='kling-4.0-flash'?20:15)||(images>1&&!['kling-4.0','kling-4.0-flash','kling-4.5-preview'].includes(model))))return false;
      if((providerId==='fal'||providerId==='replicate')&&transition)return false;
      return true;
    }).map(providerId=>{
      const duration=Number(input.durationSeconds||(providerId==='veo'?8:5));const model=input.models?.[providerId]||(providerId==='veo'?'veo-3.1-fast-generate-001':providerId==='runway'?'Gen-4.5':providerId==='kling'?(duration>30?'kling-4.5-preview':'kling-4.0'):'');
      return {providerId,model,estimatedCost:cost(providerId,model,Number(input.durationSeconds||(providerId==='veo'?8:5)))};
    });
  };
  const plan=input=>{
    if(input.providerId==='local'){
      const runtime=String(input.localRuntime||'diffusers');
      if(runtime==='workflow'){
        if(!validId(input.workflowId))throw fail('Selecione um workflow nativo válido.');
        return {selected:{providerId:'local',model:'native-workflow',runtime,estimatedCost:0},fallback:null,options:[{providerId:'local',model:'native-workflow',runtime,estimatedCost:0}],pricingAvailable:true,estimatedCost:0};
      }
      if(!validId(input.offlineModelId)||!['diffusers','native'].includes(runtime))throw fail('Selecione um modelo offline e um runtime válido.');
      return {selected:{providerId:'local',model:input.offlineModelId,runtime,estimatedCost:0},fallback:null,options:[{providerId:'local',model:input.offlineModelId,runtime,estimatedCost:0}],pricingAvailable:true,estimatedCost:0};
    }
    const options=candidates(input);
    if(!options.length){if(input.strategy==='manual'&&input.providerId){const providerId=input.providerId;const model=input.models?.[providerId]||(providerId==='veo'?'veo-3.1-fast-generate-001':providerId==='runway'?'Gen-4.5':providerId==='kling'?'kling-4.0':'');const validation=validateVideoGenerationRequest({...input,providerId,model,durationSeconds:Number(input.durationSeconds||(providerId==='veo'?8:5))});if(!validation.valid)throw fail(validation.errors.join(' '));throw fail('O provedor/modelo selecionado não atende às demais condições desta geração. Confira os requisitos do endpoint antes de enviar.');}throw fail('Nenhum provedor de vídeo compatível está configurado no cofre.');}
    const priced=options.filter(x=>x.estimatedCost!==null).sort((a,b)=>a.estimatedCost-b.estimatedCost);
    const preferred=input.providerId&&options.find(x=>x.providerId===input.providerId);
    if(input.strategy==='manual'&&input.providerId&&!preferred)throw fail('O provedor/modelo selecionado não atende à duração, resolução, áudio ou modo desta geração. Confira os limites do modelo antes de enviar.');
    if(input.strategy!=='manual'&&!priced.length)throw fail('Seleção automática exige preços por modelo em MULTIAI_VIDEO_PRICING_JSON. Configure os preços antes de usar o roteamento automático.');
    const selected=input.strategy==='manual'&&preferred?preferred:(priced[0]||preferred||options[0]);
    const fallback=['fal','replicate'].includes(selected.providerId)?null:(options.filter(x=>x.providerId!==selected.providerId&&!['fal','replicate'].includes(x.providerId)).sort((a,b)=>(a.estimatedCost??Infinity)-(b.estimatedCost??Infinity))[0]||null);
    return {selected,fallback,options,pricingAvailable:options.every(x=>x.estimatedCost!==null),estimatedCost:selected.estimatedCost};
  };
  const projectSpend=projectId=>jobs.filter(j=>j.projectId===projectId&&j.status!=='cancelled').reduce((sum,j)=>sum+(j.reservedCost||0),0);
  const notifyVideoCompleted=async(job,remote={})=>{if(job.lastFrameCapture?.status==='captured'||job.lastFrameCapture?.status==='already-captured')return;try{job.lastFrameCapture=await onVideoCompleted({job:safeJob(job),remote});}catch(error){job.lastFrameCapture={status:'failed',error:String(error.message||error).slice(0,500),retryAfter:new Date(Date.now()+30000).toISOString()};}};
  const pump=()=>{
    while(active<globalLimit){
      const index=queue.findIndex(item=>(activeByProject.get(item.projectId)||0)<projectLimit&&(item.payload?.providerId!=='local'||localActive<localLimit));
      if(index<0)return;
      const item=queue.splice(index,1)[0];const isLocal=item.payload?.providerId==='local';active++;if(isLocal)localActive++;activeByProject.set(item.projectId,(activeByProject.get(item.projectId)||0)+1);
      const task=(async()=>{
        const job=jobs.find(j=>j.id===item.id);if(!job)return;
        job.status='submitting';job.startedAt=now();await persist();
        let current=job.plan.selected;let result;let keepSlot=false;let localController=null;
        try{
          if(current.providerId==='local'){
            if(typeof runLocalVideo!=='function')throw fail('Runtime local não está configurado.',503);
            localController=new AbortController();controllers.set(job.id,localController);
            result=await runLocalVideo({...item.payload,videoId:job.videoId,modelId:current.model,runtime:current.runtime,orchestratorJobId:job.id,signal:localController.signal});
            job.status='succeeded';job.providerId='local';job.model=current.model;job.localRuntime=current.runtime;job.resultUrl=result.resultUrl||null;job.resultStorageUri=result.resultStorageUri||null;job.resultAssetId=result.assetId||result.asset?.id||null;job.nativeWorkflowId=result.workflowId||null;job.finishedAt=now();
            job.resultUrl=job.resultUrl||result.resultUrl||null;
            await notifyVideoCompleted(job,{resultUrl:job.resultUrl,resultStorageUri:job.resultStorageUri,providerId:'local',model:job.model});
          }else try{result=await submitVideo({...item.payload,videoId:job.videoId,providerId:current.providerId,model:current.model,orchestratorJobId:job.id});}
          catch(first){
            if(!job.plan.fallback)throw first;
            job.fallbackFrom=current.providerId;job.fallbackReason=String(first.message||first).slice(0,500);
            current=job.plan.fallback;
            result=await submitVideo({...item.payload,providerId:current.providerId,model:current.model,orchestratorJobId:job.id});
          }
          if(current.providerId!=='local'){job.status='submitted';job.videoJobId=result.id;job.providerId=current.providerId;job.model=current.model;job.actualEstimatedCost=current.estimatedCost;job.finishedAt=now();keepSlot=true;}
        }catch(error){job.status=localController?.signal.aborted||error.code==='WORKFLOW_CANCELLED'?'cancelled':'failed';job.error=job.status==='cancelled'?null:String(error.message||error).slice(0,1000);job.finishedAt=now();}
        finally{controllers.delete(job.id);job.updatedAt=now();if(isLocal)localActive=Math.max(0,localActive-1);if(!keepSlot){active--;activeByProject.set(item.projectId,Math.max(0,(activeByProject.get(item.projectId)||1)-1));}await persist();pump();}
      })();
      pendingTasks.add(task);
      void task.finally(()=>pendingTasks.delete(task));
    }
  };
  const refreshRemote=async()=>{
    if(refreshing)return;refreshing=true;
    try{
      const providerJobs=new Map(getVideoJobs().map(j=>[j.id,j]));let changed=false;
      for(const job of jobs){
        if(job.status==='succeeded'&&job.plan?.selected?.providerId==='local'&&job.sceneId&&(!job.lastFrameCapture||job.lastFrameCapture.status==='failed'&&(!job.lastFrameCapture.retryAfter||Date.parse(job.lastFrameCapture.retryAfter)<=Date.now()))){await notifyVideoCompleted(job,{resultUrl:job.resultUrl,resultStorageUri:job.resultStorageUri,providerId:'local',model:job.model});changed=true;continue;}
        if(!job.videoJobId)continue;
        const remote=providerJobs.get(job.videoJobId);if(!remote)continue;
        if(job.status==='succeeded'&&remote.status==='succeeded'&&job.sceneId&&(!job.lastFrameCapture||job.lastFrameCapture.status==='failed'&&(!job.lastFrameCapture.retryAfter||Date.parse(job.lastFrameCapture.retryAfter)<=Date.now()))){job.resultUrl=remote.resultUrl||job.resultUrl||null;job.resultStorageUri=remote.resultStorageUri||job.resultStorageUri||null;await notifyVideoCompleted(job,remote);changed=true;continue;}
        if(!['submitted','running'].includes(job.status))continue;
        const previousStatus=job.status;
        const next=remote.status==='succeeded'?'succeeded':remote.status==='failed'?'failed':remote.status==='cancelled'||remote.status==='cancelled_local'?'cancelled':remote.status==='running'?'running':'submitted';
        if(next==='failed'&&job.plan?.fallback&&!job.fallbackFrom&&job.providerId===job.plan.selected?.providerId&&job.payload){
          if(['submitted','running'].includes(job.status)){active=Math.max(0,active-1);activeByProject.set(job.projectId,Math.max(0,(activeByProject.get(job.projectId)||1)-1));}
          job.fallbackFrom=job.providerId;job.fallbackReason=String(remote.error||'Falha na geração remota.').slice(0,500);
          job.plan={...job.plan,selected:job.plan.fallback,fallback:null};job.providerId=null;job.videoJobId=null;job.status='queued';job.error=null;job.providerError=null;job.updatedAt=now();
          queue.push({id:job.id,projectId:job.projectId,payload:job.payload});changed=true;continue;
        }
        const captureRetryDue=next==='succeeded'&&job.lastFrameCapture?.status==='failed'&&(!job.lastFrameCapture.retryAfter||Date.parse(job.lastFrameCapture.retryAfter)<=Date.now());
        if(job.status!==next||job.providerProgress!==remote.progress||job.providerError!==(remote.error||null)||job.resultUrl!==(remote.resultUrl||null)||captureRetryDue){
          const wasActive=['submitted','running'].includes(job.status);job.status=next;job.providerProgress=remote.progress;job.providerError=remote.error||null;job.resultUrl=remote.resultUrl||job.resultUrl||null;job.resultStorageUri=remote.resultStorageUri||job.resultStorageUri||null;job.updatedAt=now();changed=true;
          if(next==='succeeded'&&previousStatus!=='succeeded')await notifyVideoCompleted(job,remote);
          if(wasActive&&terminal.has(next)){active=Math.max(0,active-1);activeByProject.set(job.projectId,Math.max(0,(activeByProject.get(job.projectId)||1)-1));}
        }
      }
      if(changed)await persist();
    }finally{refreshing=false;}
  };
  const recover=async()=>{
    try{
      const data=jobStore?await jobStore.read('orchestrator'):JSON.parse(await fs.readFile(statePath,'utf8'));
      if(data!==null&&data!==undefined){
        if(typeof data!=='object'||Array.isArray(data))throw new Error('Invalid orchestrator store format.');
        jobs=Array.isArray(data.jobs)?data.jobs.filter(j=>j&&validId(j.id)):[];
        budgets=data.budgets&&typeof data.budgets==='object'?data.budgets:{};
        idempotency=data.idempotency&&typeof data.idempotency==='object'?data.idempotency:{};
      }else{
        jobs=[];budgets={};idempotency={};
      }
      queue=[];
      for(const job of jobs){
        if(job.status==='queued'&&job.payload&&validId(job.projectId)){
          queue.push({id:job.id,projectId:job.projectId,payload:job.payload});
        }else if(job.status==='queued'||job.status==='submitting'){
          const interruptedStatus=job.status;
          job.status='interrupted';
          job.error=interruptedStatus==='submitting'
            ?'A submissão foi interrompida em estado incerto. Verifique o provedor antes de reenviar para evitar duplicidade.'
            :'O job aguardava execução, mas o payload não pôde ser recuperado.';
          job.updatedAt=now();
        }
      }
    }
    catch(e){if(e.code!=='ENOENT')throw new Error('Arquivo do orquestrador ilegível; não foi sobrescrito.');}
    active=0;activeByProject.clear();for(const j of jobs)if(['submitted','running','submitting'].includes(j.status)){active++;activeByProject.set(j.projectId,(activeByProject.get(j.projectId)||0)+1);}
    await persist();await refreshRemote();pump();timer=setInterval(()=>{void refreshRemote().then(pump);},5000);timer.unref?.();
  };
  const enqueue=async (input, options={})=>{
    const idempotencyKey=typeof options.idempotencyKey==='string'?options.idempotencyKey.trim():'';
    const clientId=typeof options.clientId==='string'?options.clientId:'';
    let idempotencyRecordKey='';
    if(idempotencyKey){
      if(!clientId||idempotencyKey.length>128||!/^[\x21-\x7E]+$/.test(idempotencyKey))throw fail('Idempotency-Key inválida ou sem cliente associado.');
      idempotencyRecordKey=createHash('sha256').update(clientId+'\\0'+idempotencyKey).digest('hex');
      const fingerprint=createHash('sha256').update(JSON.stringify(input)).digest('hex');
      const previous=idempotency[idempotencyRecordKey];
      if(previous){
        if(previous.fingerprint!==fingerprint)throw fail('A mesma Idempotency-Key foi usada com um payload diferente.',409);
        const previousJobs=previous.jobIds.map(id=>jobs.find(job=>job.id===id)).filter(Boolean).map(safeJob);
        if(previousJobs.length)return {jobs:previousJobs,queuePosition:0,plan:previous.plan,idempotentReplay:true};
      }
    }
    if(!validId(input.projectId)||!validId(input.videoId))throw fail('projectId e videoId são obrigatórios.');
    const count=Math.max(1,Math.min(3,Number(input.variantsCount||1)));
    if(!Number.isInteger(count))throw fail('variantsCount deve ser inteiro entre 1 e 3.');
    if(Array.isArray(input.variantVideoIds)&&(input.variantVideoIds.length!==count||input.variantVideoIds.some(id=>!validId(id))))throw fail('Cada variante precisa de um videoId válido e exclusivo.');
    if(queue.length+count>Number(process.env.MULTIAI_VIDEO_MAX_QUEUE||100))throw fail('A fila global atingiu o limite de itens. Aguarde a conclusão de jobs antes de adicionar mais cenas.',429);
    const selectedPlan=plan(input);const unit=selectedPlan.estimatedCost;
    if(input.providerId==='local'&&input.budgetLimit!==undefined&&input.budgetLimit!==null)throw fail('Limite de gastos online não se aplica à geração local.');
    if(unit===null&&input.budgetLimit!==undefined&&input.budgetLimit!==null)throw fail('Configure preços em MULTIAI_VIDEO_PRICING_JSON antes de aplicar limite de gastos.');
    if(input.budgetLimit!==undefined&&input.budgetLimit!==null){const requested=Number(input.budgetLimit);if(!Number.isFinite(requested)||requested<0)throw fail('Limite de gastos inválido.');budgets[input.projectId]=requested;}
    const limit=Number.isFinite(budgets[input.projectId])?budgets[input.projectId]:null;
    const reserveUnit=Math.max(unit??0,selectedPlan.fallback?.estimatedCost??0);const reserved=reserveUnit*count;
    if(limit!==null&&projectSpend(input.projectId)+reserved>limit)throw fail('Limite de gastos do projeto excedido. Estimativa: '+reserved+'; comprometido: '+projectSpend(input.projectId)+'; limite: '+limit+'.',409);
    const created=[];
    for(let n=0;n<count;n++){
      const id=randomUUID();const planForVariant=plan(input);
      const variantVideoId=Array.isArray(input.variantVideoIds)&&validId(input.variantVideoIds[n])?input.variantVideoIds[n]:input.videoId;
      const job={id,projectId:input.projectId,videoId:variantVideoId,sceneId:input.sceneId||null,workflowId:input.workflowId||null,variant:n+1,variantsCount:count,status:'queued',plan:planForVariant,reservedCost:unit===null&&selectedPlan.fallback?.estimatedCost==null?null:reserveUnit,createdAt:now(),updatedAt:now()};
      job.payload={...input,videoId:variantVideoId,variantVideoIds:undefined,variantsCount:undefined};jobs.unshift(job);queue.push({id,projectId:input.projectId,payload:job.payload});
      created.push(safeJob(job));
    }
    if(idempotencyRecordKey){
      idempotency[idempotencyRecordKey]={fingerprint:createHash('sha256').update(JSON.stringify(input)).digest('hex'),jobIds:created.map(job=>job.id),plan:selectedPlan,createdAt:now()};
      const entries=Object.entries(idempotency).sort((a,b)=>String(b[1]?.createdAt||'').localeCompare(String(a[1]?.createdAt||'')));
      idempotency=Object.fromEntries(entries.slice(0,5000));
    }
    await persist();pump();return {jobs:created,queuePosition:queue.length,plan:selectedPlan};
  };
  const cancel=async id=>{
    const job=jobs.find(item=>item.id===id);
    if(!job)throw fail('Job não encontrado.',404);
    if(terminal.has(job.status))return safeJob(job);
    if(job.status==='queued'){
      queue=queue.filter(item=>item.id!==id);
      job.status='cancelled';job.cancelledAt=now();job.updatedAt=job.cancelledAt;job.error=null;
      await persist();pump();return safeJob(job);
    }
    const controller=controllers.get(id);
    if(controller&&job.plan?.selected?.providerId==='local'){
      controller.abort();job.status='cancelling';job.updatedAt=now();const response=safeJob(job);await persist();return response;
    }
    throw fail('O provedor remoto já recebeu o job; o cancelamento remoto não é garantido por este orquestrador.',409);
  };
  const retry=async id=>{
    const job=jobs.find(j=>j.id===id);if(!job)throw fail('Job não encontrado.',404);
    if(!['failed','interrupted'].includes(job.status))throw fail('Somente jobs com falha ou interrompidos podem ser reexecutados.');
    const original=job.payload||null;
    if(!original)throw fail('Payload original não foi mantido após reinicialização. Reenvie a cena pelo storyboard.');
    return enqueue({...original,variantsCount:1});
  };
  const handle=async(req,res,url,io)=>{
    const base='/api/video-orchestrator';
    if(url.pathname===base+'/plan'&&req.method==='POST'){const input=await io.readJson(req);return io.send(res,200,{plan:plan(input)});}
    if(url.pathname===base+'/budget'&&req.method==='POST'){const input=await io.readJson(req);if(!validId(input.projectId))throw fail('projectId inválido.');if(input.budgetLimit===null){delete budgets[input.projectId];await persist();return io.send(res,200,{projectId:input.projectId,budgetLimit:null});}const value=Number(input.budgetLimit);if(!Number.isFinite(value)||value<0)throw fail('Limite de gastos inválido.');budgets[input.projectId]=value;await persist();return io.send(res,200,{projectId:input.projectId,budgetLimit:value});}
    if(url.pathname===base+'/jobs'&&req.method==='POST'){const input=await io.readJson(req,12*1024*1024);try{const result=await enqueue(input);return io.send(res,202,result);}catch(e){return io.send(res,e.status||400,{error:e.message||'Falha ao enfileirar cena.'});}}
    if(url.pathname===base+'/jobs'&&req.method==='GET'){await refreshRemote();pump();const projectId=url.searchParams.get('projectId');return io.send(res,200,{jobs:jobs.filter(j=>!projectId||j.projectId===projectId).map(safeJob),queued:queue.length,active,localActive,localLimit,budgetLimit:budgets[projectId]??null,committedEstimate:projectId?projectSpend(projectId):null});}
    const match=url.pathname.match(/^\/api\/video-orchestrator\/jobs\/([a-f0-9-]{36})\/(retry|cancel)$/);
    if(match&&req.method==='POST'){try{if(match[2]==='cancel')return io.send(res,200,{job:await cancel(match[1])});return io.send(res,202,{result:await retry(match[1])});}catch(e){return io.send(res,e.status||400,{error:e.message});}}
    return false;
  };
  return {recover,handle,list:()=>jobs.map(safeJob),estimate:input=>plan(input),enqueue,cancel,retry,close:async()=>{clearInterval(timer);while(pendingTasks.size||queue.length){pump();if(pendingTasks.size)await Promise.allSettled([...pendingTasks]);else if(queue.length)await new Promise(resolve=>setImmediate(resolve));}await chain.catch(()=>{});}};
}
