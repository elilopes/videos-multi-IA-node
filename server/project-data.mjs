import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const COLLECTIONS = new Set(['projects','conversations','messages','scenes','storyboards','characters','videos','assets','files','documents','jobs','memories','scripts','projectAssets','personas','crews','comparisons','agentRuns','productionSequences','generationHistory','editHistory','timelineVersions','environments','narrativeSuggestions','characterVersions']);
const MAX_RECORDS = 10000;
const MAX_RECORD_BYTES = 12 * 1024 * 1024;
const STOP = new Set(['a','o','os','as','um','uma','de','do','da','dos','das','e','em','no','na','nos','nas','para','por','com','que','the','and','of','to','in','is','it']);

function tokens(value) {
  return String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
    .match(/[a-z0-9_]{2,}/g)?.filter(t => !STOP.has(t)) || [];
}
const searchableState=value=>{if(!value||typeof value!=='object'||Array.isArray(value))return '';const {referenceImage,referenceImages,lastFrameImage,...fields}=value;return JSON.stringify(fields);};
function searchable(record) {
  return [record.title,record.name,record.content,record.text,record.description,record.visualIdentity,record.referenceImageAnalysis,record.logline,record.theme,record.style,record.fileText,record.documentText,record.extractedText,record.ocrText,record.storyboardText,record.sceneDescription,record.generationPrompt,record.prompt,record.negativePrompt,record.editSummary,record.changeSummary,record.reason,record.transcriptText,
    record.synopsis,record.summary,record.promptText,record.filename,record.category,record.status,record.type,record.entityType,
    record.personality,record.appearance,record.bodyDescription,record.wardrobe,record.evolution,record.continuityNotes,record.sourceText,record.sceneNames,record.role,record.systemPrompt,record.instructions,record.capabilities,record.request,record.videoPrompt,record.objective,record.toolId,record.toolPermissions,record.changeType,record.version,record.narrativeEvents,record.temporaryVisualChanges,record.permanentIdentityChanges,record.architecturalDescription,record.geographicDescription,record.lighting,record.weather,record.currentState,record.visualStyle,record.permanentObjects,record.approvedStateUpdates,record.providerId,record.model,record.resolution,record.finalAnswer,JSON.stringify(record.proposedIdentity||{}),JSON.stringify(record.evidence||[]),record.evidenceMessageIds,searchableState(record.after),record.result?.script,record.result?.content,record.result?.text,record.result?.summary,record.result?.output,(record.outputs||[]).map(output=>output?.content||'').join(' '),record.metadata].filter(Boolean).join(' ').slice(0,50000);
}
function score(query, record) {
  const terms = [...new Set(tokens(query))];
  if (!terms.length) return 0;
  const words = tokens(searchable(record));
  if (!words.length) return 0;
  const counts = new Map();
  for (const word of words) counts.set(word,(counts.get(word)||0)+1);
  let value = 0;
  for (const term of terms) {
    const tf = counts.get(term)||0;
    if (tf) value += (1 + Math.log(tf)) * (1 + Math.log(1 + words.length / (1 + tf)));
  }
  const exact = searchable(record).toLowerCase().includes(query.toLowerCase()) ? 2 : 0;
  if (!value && !exact) return 0;
  const recency = record.updatedAt || record.createdAt;
  const ageDays = recency ? Math.max(0,(Date.now()-Date.parse(recency))/86400000) : 3650;
  return value + exact + 1/(1+ageDays/30);
}

export async function createProjectDataService({ dataPath, encryptData, decryptData, onChange = null }) {
  let state = { version:1, projects:{} };
  let writeQueue = Promise.resolve();
  async function load() {
    try {
      const stored = JSON.parse(await fs.readFile(dataPath,'utf8'));
      const parsed = stored?.encrypted === true && stored.payload ? JSON.parse(decryptData(stored.payload)) : stored;
      if (parsed && parsed.version === 1 && parsed.projects && typeof parsed.projects === 'object') state = parsed;
    } catch (error) { if (error.code !== 'ENOENT') throw new Error('Armazenamento de projetos ilegível; arquivo preservado.'); }
  }
  async function persist() {
    const snapshot = JSON.stringify(state);
    writeQueue = writeQueue.then(async()=>{
      await fs.mkdir(path.dirname(dataPath),{recursive:true,mode:0o700});
      const temp = dataPath+'.'+process.pid+'.'+randomUUID()+'.tmp';
      const persisted = typeof encryptData === 'function' ? JSON.stringify({ encrypted:true, payload:encryptData(snapshot) }) : snapshot;
      await fs.writeFile(temp,persisted,{mode:0o600,flag:'wx'});
      await fs.rename(temp,dataPath);
      await fs.chmod(dataPath,0o600).catch(()=>{});
    });
    return writeQueue;
  }
  function project(id, create=false) {
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw Object.assign(new Error('projectId inválido.'),{status:400});
    if (!state.projects[id] && create) state.projects[id] = { collections:{}, events:[], updatedAt:new Date().toISOString() };
    return state.projects[id];
  }
  function collection(p,name) { p.collections[name] ||= {}; return p.collections[name]; }
  async function sync(input) {
    const projectId = input.projectId;
    const p = project(projectId,true);
    const changes = [];
    for (const deletion of Array.isArray(input.deletions)?input.deletions:[]) {
      const name=deletion?.collection,id=deletion?.id;
      if(typeof id!=='string'||!id||id.length>128)continue;
      if(name==='projectEvents'){
        p.events=p.events.filter(event=>event?.id!==id);
        changes.push({collection:'projectEvents',id,deleted:true});
        continue;
      }
      if(!COLLECTIONS.has(name))continue;
      const target=p.collections?.[name];
      if(target&&Object.prototype.hasOwnProperty.call(target,id))delete target[id];
      changes.push({collection:name,id,deleted:true});
    }
    for (const [name,records] of Object.entries(input.collections || {})) {
      if (!COLLECTIONS.has(name) || !Array.isArray(records)) continue;
      if (records.length > 1000) throw Object.assign(new Error('Máximo de 1000 registros por coleção e sincronização.'),{status:413});
      const target = collection(p,name);
      for (const record of records) {
        if (!record || typeof record.id !== 'string' || record.id.length > 128) continue;
        const encoded = JSON.stringify(record);
        if (Buffer.byteLength(encoded) > MAX_RECORD_BYTES) throw Object.assign(new Error('Registro excede 12 MiB.'),{status:413});
        const previous = target[record.id];
        const incomingTime = Date.parse(record.updatedAt || record.createdAt || '') || 0;
        const previousTime = Date.parse(previous?.updatedAt || previous?.createdAt || '') || 0;
        if (!previous || incomingTime >= previousTime) {
          target[record.id] = record;
          changes.push({ collection:name,id:record.id });
          const label = record.title || record.name || record.filename || record.promptText || record.id;
          const stateChanged = Boolean(previous && record.status && previous.status !== record.status);
          const eventId = 'sync:' + name + ':' + record.id + (stateChanged ? ':' + record.status + ':' + (record.updatedAt || incomingTime) : '');
          if (!p.events.some(item=>item.id===eventId || (!stateChanged && item.entityId===record.id))) {
            const eventTitle = stateChanged ? 'Estado do job alterado: ' + record.status : (({messages:'Mensagem registrada',narrativeSuggestions:'Sugestão narrativa registrada',characterVersions:'Versão de personagem registrada',jobs:'Job de geração registrado',assets:'Arquivo adicionado à biblioteca',characters:'Personagem registrado',scenes:'Cena registrada',videos:'Vídeo registrado',conversations:'Conversa registrada',memories:'Memória registrada',scripts:'Roteiro sincronizado',projectAssets:'Ativo de projeto sincronizado',personas:'Persona de IA sincronizada',crews:'Equipe de agentes sincronizada',comparisons:'Comparação de modelos registrada',agentRuns:'Execução de agentes sincronizada',projects:'Projeto sincronizado'})[name] || 'Registro atualizado');
            p.events.push({id:eventId,projectId,type:stateChanged ? name+'.status.changed' : name+'.recorded',title:eventTitle,description:(String(label)+' · '+String(record.status || '')).slice(0,240),entityId:record.id,entityType:name,createdAt:record.updatedAt || record.createdAt || new Date().toISOString()});
          }
        }
      }
      if (Object.keys(target).length > MAX_RECORDS) throw Object.assign(new Error('Limite de registros por coleção excedido.'),{status:413});
    }
    p.events.sort((a,b)=>String(a.createdAt).localeCompare(String(b.createdAt)));
    if (p.events.length > 20000) p.events.splice(0,p.events.length-20000);
    p.updatedAt = new Date().toISOString();
    await persist();
    let indexing = null;
    if (typeof onChange === 'function') {
      try { indexing = await onChange({ projectId, snapshot: snapshot(projectId), changes }); }
      catch (error) { indexing = { failed: 1, error: error.message || 'Falha ao atualizar o índice semântico.' }; }
    }
    return { projectId, accepted:changes.length, updatedAt:p.updatedAt, ...(indexing ? { indexing } : {}) };
  }
  async function appendEvent(input) {
    const p = project(input.projectId,true);
    const event = input.event;
    if (!event || typeof event.id !== 'string' || typeof event.type !== 'string') throw Object.assign(new Error('Evento inválido.'),{status:400});
    if (!p.events.some(item=>item.id===event.id)) {
      p.events.push({ ...event, createdAt:event.createdAt || new Date().toISOString() });
      p.events.sort((a,b)=>String(a.createdAt).localeCompare(String(b.createdAt)));
      if (p.events.length > 20000) p.events.splice(0,p.events.length-20000);
      await persist();
      if (typeof onChange === 'function') {
        try { await onChange({ projectId: input.projectId, snapshot: snapshot(input.projectId), changes: [{ collection: 'projectEvents', id: event.id }] }); }
        catch (error) { return { accepted: true, eventId: event.id, indexing: { failed: 1, error: error.message || 'Falha ao atualizar o índice semântico.' } }; }
      }
    }
    return { accepted:true,eventId:event.id };
  }
  function timeline(projectId, options={}) {
    const p = project(projectId);
    if (!p) return { events:[], nextCursor:null };
    const limit = Math.max(1,Math.min(200,Number(options.limit)||50));
    const before = options.before ? Date.parse(options.before) : Infinity;
    const events = (p.events||[]).filter(e=>Date.parse(e.createdAt)<before).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).slice(0,limit);
    return { events, nextCursor:events.length===limit?events[events.length-1].createdAt:null };
  }
  async function createProject({ name, description = '', ownerClientId = '' } = {}) {
    const cleanName = typeof name === 'string' ? name.trim() : '';
    const cleanDescription = typeof description === 'string' ? description.trim() : '';
    if (!cleanName || cleanName.length > 160 || cleanDescription.length > 4000) {
      throw Object.assign(new Error('Nome ou descrição do projeto inválidos.'), { status: 400 });
    }
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    const record = { id, name: cleanName, description: cleanDescription, ownerClientId: String(ownerClientId || ''), createdAt, updatedAt: createdAt, archived: false };
    state.projects[id] = { collections: { projects: { [id]: record } }, events: [], updatedAt: createdAt };
    try { await persist(); } catch (error) { delete state.projects[id]; throw error; }
    if (typeof onChange === 'function') {
      try { await onChange({ projectId: id, snapshot: snapshot(id), changes: [{ collection: 'projects', id }] }); }
      catch (error) { process.stderr.write('Vector indexing failed for new project ' + id + ': ' + (error.message || error) + '\n'); }
    }
    return { projectId: id, project: record };
  }
  async function removeProject(projectId) {
    const existing = project(projectId);
    if (!existing) return false;
    delete state.projects[projectId];
    try { await persist(); } catch (error) { state.projects[projectId] = existing; throw error; }
    if (typeof onChange === 'function') {
      try { await onChange({ projectId, deleted: true }); } catch (error) { process.stderr.write('Vector cleanup failed for deleted project ' + projectId + ': ' + (error.message || error) + '\n'); }
    }
    return true;
  }
  function projectIds(){ return Object.keys(state.projects); }
  function snapshot(projectId) {
    const p = project(projectId);
    if (!p) return { projectId, collections:{} };
    const collections = {};
    for (const [name,records] of Object.entries(p.collections||{})) collections[name] = Object.values(records);
    collections.projectEvents = p.events || [];
    return { projectId, collections, events:p.events||[], updatedAt:p.updatedAt };
  }
  function retrieve(projectId, query, options={}) {
    const p = project(projectId);
    if (!p) return { results:[], strategy:'lexical', total:0 };
    const limit = Math.max(1,Math.min(30,Number(options.limit)||12));
    const results = [];
    const searchableCollections = { ...(p.collections || {}), projectEvents: Object.fromEntries((p.events || []).map(event => [event.id, event])) };
    for (const [name,records] of Object.entries(searchableCollections)) {
      if (name === 'narrativeSuggestions') continue;
      for (const record of Object.values(records)) {
        if (!record || record.deleted === true || record.archived === true) continue;
        if (name === 'characterVersions' && (record.revertedBy || record.changeType === 'revert')) continue;
        const relevance = score(query,record);
        if (relevance > 0) results.push({ collection:name,record,relevance });
      }
    }
    results.sort((a,b)=>b.relevance-a.relevance);
    return { results:results.slice(0,limit),total:results.length,strategy:'lexical-bm25-lite',updatedAt:p.updatedAt };
  }
  await load();
  return { sync, appendEvent, timeline, retrieve, snapshot, projectIds, createProject, removeProject };
}
