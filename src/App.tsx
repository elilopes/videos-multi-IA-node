import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Film, Clapperboard, Users, Images, MessageSquare, Bot, Settings, Plus, Search, Bell, Cloud, HardDrive, Sparkles, MoreHorizontal, Play, FolderOpen, ChevronRight, X, ShieldCheck, Video, Send, ArrowLeft, KeyRound, Download, ExternalLink, Cpu, LoaderCircle, Clock, AudioLines } from 'lucide-react';
import { invokeDesktop, isDesktopNative } from './lib/platformBridge';
import { db, estimateTokenCount, makeId, now } from './lib/db';
import { hydrateProjectSnapshot, recordProjectEvent, searchProjectHistory, syncProjectSnapshot } from './lib/project-sync';
import { providers, type ProviderDefinition } from './lib/providers';
const ProductionPlanner = lazy(() => import('./components/ProductionPlanner'));
const NativeWorkflowEditor = lazy(() => import('./components/NativeWorkflowEditor'));
const NativeWorkflowStorageSettings = lazy(() => import('./components/NativeWorkflowStorageSettings'));
const NativeWorkflowLaunchPanel = lazy(() => import('./components/NativeWorkflowLaunchPanel'));
const ContextManagerPanel = lazy(() => import('./components/ContextManagerPanel'));
const VideoJobsPanel = lazy(() => import('./components/VideoJobsPanel'));
const MediaLibraryPanel = lazy(() => import('./components/MediaLibraryPanel'));
const ProjectTimelinePanel = lazy(() => import('./components/ProjectTimelinePanel'));
const CharacterMemoryPanel = lazy(() => import('./components/CharacterMemoryPanel'));
const AvatarLipSyncPanel = lazy(() => import('./components/AvatarLipSyncPanel'));
const LibrasTrainingCenter = lazy(() => import('./components/LibrasTrainingCenter'));
const ProductionEditorPanel = lazy(() => import('./components/ProductionEditorPanel'));
const CharacterReplacementPanel = lazy(() => import('./components/CharacterReplacementPanel'));
const CreativeEditingAgentPanel = lazy(() => import('./components/CreativeEditingAgentPanel'));
const ScriptStudioPanel = lazy(() => import('./components/ScriptStudioPanel'));
const ProjectAssetLibrary = lazy(() => import('./components/ProjectAssetLibrary'));
const OfflineVideoModelsPanel = lazy(() => import('./components/OfflineVideoModelsPanel'));
const AIWorkbenchPanel = lazy(() => import('./components/AIWorkbenchPanel'));
const AgentAdministrationPanel = lazy(() => import('./components/AgentAdministrationPanel'));
const ProjectSemanticSearchPanel = lazy(() => import('./components/ProjectSemanticSearchPanel'));
const SubtitleStudioPanel = lazy(() => import('./components/SubtitleStudioPanel'));
import NativeLlmPanel from './components/NativeLlmPanel';
import TransformersRuntimePanel from './components/TransformersRuntimePanel';
import { isProviderEnabled, setProviderEnabled, subscribeProviderPreferences } from './lib/provider-preferences';
import type { Character, Project, Scene, Conversation, ChatMessage, GeneratedVideo, GeneratedAsset, VideoDuration, VideoQuality, VideoResolution, VideoVariants, VideoStyle, CameraStyle, LightingStyle } from './lib/types';
import type { EditorExternalAction } from './components/ProductionEditorPanel';
import { buildStructuredVideoPrompt, transformFreeTextToStructuredPrompt } from './lib/prompt';
import { detectNarrativeChangesNative } from './lib/narrative-detection';
import PromptQualityPanel from './components/PromptQualityPanel';
import ModuleErrorBoundary from './components/ModuleErrorBoundary';
import AuthNoticeText from './components/AuthNoticeText';

type GlobalPage = 'overview' | 'projects' | 'providers' | 'workflows' | 'libras' | 'settings';
type ProjectSection = 'overview' | 'scripts' | 'production' | 'ai-workbench' | 'storyboard' | 'characters' | 'conversations' | 'videos' | 'assets' | 'timeline' | 'avatar-lipsync' | 'character-replacement' | 'semantic-search';
const projectNav: {id: ProjectSection; label: string; icon: typeof Film}[] = [
  {id:'overview',label:'Visão do projeto',icon:Clapperboard},
  {id:'semantic-search',label:'Pesquisa semântica',icon:Search},
  {id:'assets',label:'Biblioteca de mídia',icon:FolderOpen},
  {id:'scripts',label:'Roteiros',icon:Clapperboard},
  {id:'production',label:'Produção multi-IA',icon:Bot},
  {id:'ai-workbench',label:'AI Workbench',icon:Bot},
  {id:'storyboard',label:'Cenas e storyboard',icon:Images},
  {id:'characters',label:'Personagens',icon:Users},
  {id:'conversations',label:'Conversas',icon:MessageSquare},
  {id:'videos',label:'Editor / Animação de imagem / Vídeos gerados',icon:Video},
  {id:'timeline',label:'Linha do tempo',icon:Clock},
  {id:'character-replacement',label:'Substituir personagens',icon:Users},
  {id:'avatar-lipsync',label:'Avatar & Lip Sync',icon:AudioLines},
];

export default function App() {
  const [page,setPage]=useState<GlobalPage>('overview');
  const [settingsTab,setSettingsTab]=useState<'general'|'security'|'agents'>('general');
  const [sidebarCollapsed,setSidebarCollapsed]=useState(false);
  useEffect(()=>{const token=new URLSearchParams(window.location.search).get('resetPassword');if(token){setPage('settings');setSettingsTab('security');}},[]);
  useEffect(()=>{const openAuth=()=>{setPage('settings');setSettingsTab('security');setNotice('');};window.addEventListener('multiai-open-auth',openAuth);return()=>window.removeEventListener('multiai-open-auth',openAuth);},[]);
  const [section,setSection]=useState<ProjectSection>('overview');
  const [projects,setProjects]=useState<Project[]>([]);
  const [scenes,setScenes]=useState<Scene[]>([]);
  const [characters,setCharacters]=useState<Character[]>([]);
  const [conversations,setConversations]=useState<Conversation[]>([]);
  const [messages,setMessages]=useState<ChatMessage[]>([]);
  const [videos,setVideos]=useState<GeneratedVideo[]>([]);
  const [activeProject,setActiveProject]=useState('');
  const [activeConversation,setActiveConversation]=useState('');
  const [viewCharacter,setViewCharacter]=useState('');
  const [modal,setModal]=useState<'project'|'scene'|'character'|'conversation'|'video'|null>(null);
  const [providerConfig,setProviderConfig]=useState<string|null>(null);
  const [providerTab,setProviderTab]=useState<'credentials'|'guide'>('credentials');
  const [query,setQuery]=useState('');
  const [notice,setNotice]=useState('');
  const [notificationsOpen,setNotificationsOpen]=useState(false);
  const [recentEvents,setRecentEvents]=useState<Array<{id:string;projectId:string;type:string;title:string;description?:string;createdAt:string}>>([]);
  const [editorAction,setEditorAction]=useState<EditorExternalAction|null>(null);
  const [animationMediaAction,setAnimationMediaAction]=useState<{nonce:number;kind:'image'|'video';url:string;label:string}|null>(null);
  const [runtime,setRuntime]=useState<'local'|'cloud'>('local');
  const [draft,setDraft]=useState('');
  const [chatProvider,setChatProvider]=useState<'openai'|'gemini'|'claude'|'local-gguf'|'local-transformers'>('openai');
  const [chatModel,setChatModel]=useState('gpt-4o-mini');
  const [localGgufModels,setLocalGgufModels]=useState<Array<{id:string;name:string;quantization?:string|null;loaded?:boolean}>>([]);
  const [localTransformersModels,setLocalTransformersModels]=useState<Array<{id:string;name:string;modelType?:string|null;installed?:boolean}>>([]);
  const [detectionProvider,setDetectionProvider]=useState<'openai'|'gemini'|'claude'|'openai-compatible'>(()=>{try{return (localStorage.getItem('multiai-narrative-provider') as any)||'openai';}catch{return 'openai';}});
  const [detectionModel,setDetectionModel]=useState(()=>{try{return localStorage.getItem('multiai-narrative-model')||'gpt-4o-mini';}catch{return 'gpt-4o-mini';}});
  const [detectionFallbackProvider,setDetectionFallbackProvider]=useState<'none'|'openai'|'gemini'|'claude'|'openai-compatible'>(()=>{try{return (localStorage.getItem('multiai-narrative-fallback-provider') as any)||'none';}catch{return 'none';}});
  const [detectionFallbackModel,setDetectionFallbackModel]=useState(()=>{try{return localStorage.getItem('multiai-narrative-fallback-model')||'';}catch{return '';}});
  const [sending,setSending]=useState(false);
  const [,setProviderPreferencesVersion]=useState(0);
  useEffect(()=>subscribeProviderPreferences(()=>setProviderPreferencesVersion(v=>v+1)),[]);
  useEffect(()=>{if(isDesktopNative())return;let active=true;Promise.all([fetch('/api/local-ai/gguf/models',{credentials:'same-origin'}).then(r=>r.ok?r.json():null),fetch('/api/local-ai/transformers/models',{credentials:'same-origin'}).then(r=>r.ok?r.json():null)]).then(([gguf,transformers])=>{if(!active)return;if(Array.isArray(gguf?.models))setLocalGgufModels(gguf.models);if(Array.isArray(transformers?.models))setLocalTransformersModels(transformers.models);}).catch(()=>{});return()=>{active=false;};},[page,section]);

  const refresh=async()=>{
    const [p,s,c,ch,m,v,ev]=await Promise.all([
      db.projects.orderBy('updatedAt').reverse().toArray(),db.scenes.toArray(),db.characters.toArray(),
      db.conversations.toArray(),db.messages.toArray(),db.videos.toArray(),
      db.projectEvents.orderBy('createdAt').reverse().limit(15).toArray().catch(()=>[])
    ]);
    setProjects(p);setScenes(s);setCharacters(c);setConversations(ch);setMessages(m);setVideos(v);setRecentEvents(ev);
    if(activeProject)void syncProjectSnapshot(activeProject).catch(()=>{});
    if(!activeProject&&p[0])setActiveProject(p[0].id);
  };
  useEffect(()=>{void refresh();},[]);
  const currentProject=projects.find(p=>p.id===activeProject);
  const projectScenes=useMemo(()=>scenes.filter(s=>s.projectId===activeProject),[scenes,activeProject]);
  const projectCharacters=useMemo(()=>characters.filter(c=>c.projectId===activeProject),[characters,activeProject]);
  const projectConversations=useMemo(()=>conversations.filter(c=>c.projectId===activeProject),[conversations,activeProject]);
  const projectVideos=useMemo(()=>videos.filter(v=>v.projectId===activeProject),[videos,activeProject]);
  const currentConversation=conversations.find(c=>c.id===activeConversation&&c.projectId===activeProject);
  const conversationMessages=messages.filter(m=>m.conversationId===activeConversation).sort((a,b)=>a.createdAt.localeCompare(b.createdAt));
  const filteredProjects=projects.filter(p=>p.title.toLowerCase().includes(query.toLowerCase()));

  const openProject=async(id:string,tab:ProjectSection='overview')=>{setActiveProject(id);setSection(tab);setActiveConversation('');setPage('projects');try{await hydrateProjectSnapshot(id);await refresh();await syncProjectSnapshot(id);}catch{/* sessão Node opcional; os dados locais continuam disponíveis */}};
  const createProject=async(title:string,genre:string)=>{
    const p:Project={id:makeId(),title,description:'',genre,updatedAt:now()};
    await db.projects.add(p);await recordProjectEvent({id:makeId(),projectId:p.id,type:'project.created',title:'Projeto criado',description:p.title,entityId:p.id,entityType:'project',createdAt:now()});void syncProjectSnapshot(p.id).catch(()=>{});setModal(null);await refresh();await openProject(p.id);
  };
  const createScene=async(title:string,synopsis:string,characterIds:string[])=>{
    if(!activeProject)return;
    const scene:Scene={id:makeId(),projectId:activeProject,title,synopsis,status:'draft',characterIds,createdAt:now()};await db.scenes.add(scene);await recordProjectEvent({id:makeId(),projectId:activeProject,type:'scene.created',title:'Cena criada: '+title,description:synopsis,entityId:scene.id,entityType:'scene',createdAt:scene.createdAt});void syncProjectSnapshot(activeProject).catch(()=>{});
    setModal(null);await refresh();setSection('storyboard');
  };
  const createCharacter=async(name:string,description:string,referenceImage?:string,identity?:{appearance:string;bodyDescription:string;wardrobe:string;personality:string;behavior:string;continuityNotes:string})=>{
    if(!activeProject)return;
    const character:Character={id:makeId(),projectId:activeProject,name,description,visualIdentity:[identity?.appearance,identity?.bodyDescription,identity?.wardrobe].filter(Boolean).join('; ')||description,referenceImage,appearance:identity?.appearance||description,bodyDescription:identity?.bodyDescription||'',wardrobe:identity?.wardrobe||'',personality:identity?.personality||'',behavior:identity?.behavior||'',continuityNotes:identity?.continuityNotes||'',visualVersion:1,updatedAt:now()};
    const memoryContent=['Aparência: '+(character.appearance||''),'Corpo: '+(character.bodyDescription||''),'Figurino: '+(character.wardrobe||''),'Personalidade: '+(character.personality||''),'Comportamento: '+(character.behavior||''),'Evolução/continuidade: '+(character.continuityNotes||'')].join('\\n');
    await db.transaction('rw',db.characters,db.characterVersions,db.contextMemories,async()=>{
      await db.characters.add(character);
      await db.characterVersions.add({id:makeId(),projectId:activeProject,characterId:character.id,version:1,changeType:'reference-image',title:'Versão inicial da identidade: '+character.name,before:{},after:{...character},evidenceMessageIds:[],evidence:[],createdAt:now()});
      await db.contextMemories.add({id:makeId(),projectId:activeProject,title:'Ficha de continuidade: '+name,content:memoryContent,category:'personagem',priority:'high',updatedAt:now()});
    });
    await recordProjectEvent({id:makeId(),projectId:activeProject,type:'character.created',title:'Personagem e ficha de continuidade criados: '+name,description:memoryContent.slice(0,240),entityId:character.id,entityType:'character',createdAt:now()});
    await syncProjectSnapshot(activeProject).catch(error=>console.warn('Character creation sync unavailable:',error));
    setModal(null);await refresh();setSection('characters');
  };
  const updateCharacterMemory=async(characterId:string,patch:Partial<Character>)=>{
    let next:Character|undefined,version=0,visualChanged=false,content='';
    await db.transaction('rw',db.characters,db.characterVersions,db.contextMemories,async()=>{
      const current=await db.characters.get(characterId);if(!current||current.projectId!==activeProject)return;
      const visualKeys:(keyof Character)[]=['appearance','bodyDescription','wardrobe','personality','behavior','visualIdentity','referenceImage'];
      visualChanged=visualKeys.some(key=>patch[key]!==undefined&&patch[key]!==current[key]);
      next={...current,...patch,visualVersion:(current.visualVersion||1)+(visualChanged?1:0),updatedAt:now()};
      const history=await db.characterVersions.where('characterId').equals(characterId).toArray();
      version=(history.reduce((n,v)=>Math.max(n,v.version),0)||0)+1;
      await db.characters.put(next);
      const beforeVersion={...current},afterVersion={...next};delete beforeVersion.referenceImage;delete beforeVersion.referenceImages;delete afterVersion.referenceImage;delete afterVersion.referenceImages;
      await db.characterVersions.add({id:makeId(),projectId:next.projectId,characterId:next.id,version,changeType:visualChanged?'visual-identity':'narrative',title:(visualChanged?'Identidade visual atualizada: ':'Evolução narrativa atualizada: ')+next.name,before:beforeVersion,after:afterVersion,evidenceMessageIds:[],evidence:[],createdAt:now()});
      content=['Aparência: '+(next.appearance||''),'Corpo: '+(next.bodyDescription||''),'Figurino: '+(next.wardrobe||''),'Personalidade: '+(next.personality||''),'Comportamento: '+(next.behavior||''),'Evolução/continuidade: '+(next.continuityNotes||'')].join('\\n');
      await db.contextMemories.add({id:makeId(),projectId:next.projectId,title:'Ficha de continuidade: '+next.name+' · histórico '+version,content,category:'personagem',priority:'high',updatedAt:now()});
    });
    if(!next)return;
    await recordProjectEvent({id:makeId(),projectId:next.projectId,type:'character.updated',title:'Memória do personagem atualizada: '+next.name+' · histórico '+version,description:content.slice(0,240),entityId:next.id,entityType:'character',createdAt:now(),metadata:{version,visualVersion:next.visualVersion,changeType:visualChanged?'visual-identity':'narrative'}});
    await syncProjectSnapshot(next.projectId).catch(error=>console.warn('Character continuity sync unavailable:',error));await refresh();
  };
  const createConversation=async(title:string)=>{
    if(!activeProject)return;
    const c:Conversation={id:makeId(),projectId:activeProject,title,createdAt:now(),updatedAt:now()};
    await db.conversations.add(c);await recordProjectEvent({id:makeId(),projectId:activeProject,type:'conversation.created',title:'Conversa criada: '+title,entityId:c.id,entityType:'conversation',createdAt:now()});void syncProjectSnapshot(activeProject).catch(()=>{});setModal(null);await refresh();setActiveConversation(c.id);
  };
  const createVideoDraft=async(title:string,sceneId:string,resolution:VideoResolution,quality:VideoQuality,durationSeconds:VideoDuration,variantsCount:VideoVariants,audioMode:'with-audio'|'no-audio',sourceImage?:string,characterIds:string[]=[],style?:VideoStyle,cameraStyle?:CameraStyle,lightingStyle?:LightingStyle,structuredPrompt?:string)=>{
    if(!activeProject)return;
    const video:GeneratedVideo={id:makeId(),projectId:activeProject,sceneId:sceneId||undefined,title,provider:'Não selecionado',status:'draft',resolution,quality,durationSeconds,variantsCount,audioMode,sourceImage,characterIds,style,cameraStyle,lightingStyle,structuredPrompt,createdAt:now()};await db.videos.add(video);await recordProjectEvent({id:makeId(),projectId:activeProject,type:'video.draft.created',title:'Configuração de vídeo criada: '+title,entityId:video.id,entityType:'video',createdAt:video.createdAt});void syncProjectSnapshot(activeProject).catch(()=>{});
    setModal(null);await refresh();setSection('videos');
  };
  const openAssetInTimeline=(asset:GeneratedAsset)=>{setSection('videos');setEditorAction({nonce:Date.now(),mode:'append',assetId:asset.id});};
  const openAssetInEditor=(asset:GeneratedAsset)=>{setSection('videos');setEditorAction({nonce:Date.now(),mode:'edit',assetId:asset.id});};
  const addAudioAssetToTimeline=(asset:GeneratedAsset,audioKind:'music'|'sfx'|'narration')=>{setSection('videos');setEditorAction({nonce:Date.now(),mode:'audio',assetId:asset.id,audioKind});};
  const addOverlayAssetToTimeline=(asset:GeneratedAsset)=>{setSection('videos');setEditorAction({nonce:Date.now(),mode:'overlay',assetId:asset.id});};
  const sendAssetToAnimation=(asset:GeneratedAsset,kind:'image'|'video')=>{setSection('videos');setAnimationMediaAction({nonce:Date.now(),kind,url:asset.sourceUrl,label:asset.filename});};
  const saveProjectReferenceImage=async(file:File)=>{
    if(!activeProject||!file.type.startsWith('image/')){setNotice('Selecione um arquivo de imagem válido.');return;}
    if(file.size>8*1024*1024){setNotice('A imagem deve ter no máximo 8 MB.');return;}
    try{
      const referenceImage=await readImageFile(file);
      await db.projects.update(activeProject,{referenceImage,referenceImageAnalysis:undefined,referenceImageAnalysisUpdatedAt:undefined,referenceImageAnalysisProvider:undefined,referenceImageAnalysisModel:undefined,updatedAt:now()});
      await db.contextMemories.delete('ref-analysis-'+activeProject).catch(()=>{});
      void syncProjectSnapshot(activeProject).catch(()=>{});
      await refresh();
      setNotice('Imagem de referência salva neste projeto. Clique em "Analisar imagem com IA" para gerar uma descrição.');
    }catch{setNotice('Não foi possível ler a imagem selecionada.');}
  };
  const removeProjectReferenceImage=async()=>{
    if(!activeProject)return;
    await db.projects.update(activeProject,{referenceImage:undefined,referenceImageAnalysis:undefined,referenceImageAnalysisUpdatedAt:undefined,referenceImageAnalysisProvider:undefined,referenceImageAnalysisModel:undefined,updatedAt:now()});
    await db.contextMemories.delete('ref-analysis-'+activeProject).catch(()=>{});
    void syncProjectSnapshot(activeProject).catch(()=>{});
    await refresh();
    setNotice('Imagem de referência removida deste projeto.');
  };
  const confirmProjectReferenceAnalysis=async(analysis:string,providerId:string,model:string)=>{
    if(!activeProject)return;
    const cleaned=analysis.trim();
    if(!cleaned){setNotice('A análise da imagem não pode estar vazia.');return;}
    const timestamp=now();
    await db.projects.update(activeProject,{
      referenceImageAnalysis:cleaned,
      referenceImageAnalysisUpdatedAt:timestamp,
      referenceImageAnalysisProvider:providerId||undefined,
      referenceImageAnalysisModel:model||undefined,
      updatedAt:timestamp,
    });
    await db.contextMemories.put({
      id:'ref-analysis-'+activeProject,
      projectId:activeProject,
      title:'Análise visual da imagem de referência do projeto',
      content:cleaned,
      category:'estilo',
      priority:'high',
      updatedAt:timestamp,
    });
    await recordProjectEvent({
      id:makeId(),
      projectId:activeProject,
      type:'project.reference_analysis.confirmed',
      title:'Análise da imagem de referência confirmada',
      description:cleaned.slice(0,240),
      entityId:activeProject,
      entityType:'project',
      createdAt:timestamp,
      metadata:{providerId,model},
    });
    void syncProjectSnapshot(activeProject).catch(()=>{});
    await refresh();
    setNotice('Análise da imagem de referência confirmada e salva no projeto.');
  };
  const sendMessage=async()=>{
    if(!['local-gguf','local-transformers'].includes(chatProvider)&&!isProviderEnabled(chatProvider)){setNotice('O provedor selecionado para a conversa está desativado em Provedores de IA.');return;}
    const prompt=draft.trim();
    if(!prompt||!currentConversation||sending)return;
    setSending(true);
    const userMessage={id:makeId(),projectId:activeProject,conversationId:currentConversation.id,role:'user' as const,content:prompt,tokenCount:estimateTokenCount(prompt),createdAt:now()};
    try{
      await db.messages.add(userMessage);
      await recordProjectEvent({id:makeId(),projectId:activeProject,type:'message.created',title:'Mensagem enviada',description:prompt.slice(0,240),entityId:userMessage.id,entityType:'message',createdAt:userMessage.createdAt,metadata:{conversationId:currentConversation.id,role:'user'}});
      await db.conversations.update(currentConversation.id,{updatedAt:now()});
      setDraft('');
      await refresh();
      const [project,allMessages,scenes,characters,memories,characterVersions]=await Promise.all([
        db.projects.get(activeProject),
        db.messages.where('conversationId').equals(currentConversation.id).sortBy('createdAt'),
        db.scenes.where('projectId').equals(activeProject).toArray(),
        db.characters.where('projectId').equals(activeProject).toArray(),
        db.contextMemories.where('projectId').equals(activeProject).toArray(),
        db.characterVersions.where('projectId').equals(activeProject).toArray()
      ]);
      let retrievedContext='';
      try{
        const retrieval=await searchProjectHistory(activeProject,prompt,14);
        retrievedContext=retrieval.results.map(hit=>{
          const r=hit.record as any;
          const text=[hit.matchedContent,r.title||r.name,r.content||r.text||r.synopsis||r.description||r.visualIdentity||r.summary,r.personality,r.appearance,r.wardrobe,r.evolution].filter(Boolean).join(' — ');
          return '['+hit.collection+' · relevância '+hit.relevance.toFixed(2)+'] '+text;
        }).filter(Boolean).join('\n');
      }catch{/* backend central opcional; contexto local continua disponível */}
      const imageReferences:{dataUrl:string;label:string}[]=[];
      const addReference=(dataUrl:string|undefined,label:string)=>{
        if(!dataUrl||!dataUrl.startsWith('data:image/')||imageReferences.length>=3)return;
        if(dataUrl.length>3_400_000||imageReferences.some(x=>x.dataUrl===dataUrl))return;
        if(imageReferences.reduce((sum,x)=>sum+x.dataUrl.length,0)+dataUrl.length<=6_800_000)imageReferences.push({dataUrl,label});
      };
      addReference(project?.referenceImage,'referência visual geral do projeto');
      const mentionedCharacters=characters.filter(ch=>prompt.toLocaleLowerCase().includes(ch.name.toLocaleLowerCase()));
      for(const ch of mentionedCharacters.slice(0,2))addReference(ch.referenceImage,'referência visual de '+ch.name);
      const continuityCandidates=[...scenes].filter(s=>s.lastFrameImage).sort((a,b)=>(b.lastFrameCapturedAt||b.createdAt||'').localeCompare(a.lastFrameCapturedAt||a.createdAt||''));
      const relatedFrame=continuityCandidates.find(scene=>scene.title&&prompt.toLocaleLowerCase().includes(scene.title.toLocaleLowerCase()))||continuityCandidates.find(scene=>mentionedCharacters.some(character=>scene.characterIds?.includes(character.id)));
      const previousFrame=relatedFrame||continuityCandidates[0];
      const continuityRequested=/\b(continue|continuação|continuar|último frame|ultimo frame|último quadro|ultimo quadro|quadro anterior|cena anterior|sequência|sequencia|de onde parou|mesma tomada|mesmo plano)\b/i.test(prompt);
      if(continuityRequested&&previousFrame)addReference(previousFrame.lastFrameImage,'último quadro da cena '+previousFrame.title);
      const budget=project?.contextBudgetTokens||8000;
      let centralizedNarrativeContext='';
      if(!isDesktopNative())try{
        const response=await fetch('/api/project-data/context/build',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({projectId:activeProject,characterIds:mentionedCharacters.slice(0,20).map(character=>character.id),query:prompt,maxContextTokens:Math.min(900,Math.max(128,Math.floor(budget*0.18))),includeContinuity:true,includeReferenceImages:false})});
        const data=await response.json();if(response.ok)centralizedNarrativeContext=String(data.context?.promptAppendix||'');
      }catch(error){console.warn('Central narrative context unavailable; using project-local memory.',error);}
      const memoryText=memories.sort((a,b)=>(a.priority==='high'?-1:0)-(b.priority==='high'?-1:0))
        .map(m=>'['+m.category+' · '+m.priority+'] '+m.title+': '+m.content).join('\n');
      const narrativeText=[
        ...scenes.map(s=>'Cena: '+s.title+' — '+s.synopsis),
        ...characters.map(ch=>{const history=characterVersions.filter(version=>version.characterId===ch.id).sort((x,y)=>x.createdAt.localeCompare(y.createdAt)).slice(-5);return 'Personagem: '+ch.name+' — aparência: '+(ch.appearance||ch.visualIdentity||ch.description)+'; corpo: '+(ch.bodyDescription||'não definido')+'; figurino: '+(ch.wardrobe||'não definido')+'; personalidade: '+(ch.personality||'não definida')+'; comportamento: '+(ch.behavior||'não definido')+'; evolução: '+(ch.continuityNotes||ch.evolution||'não registrada')+'; alterações visuais temporárias aprovadas: '+(ch.temporaryVisualChanges||'nenhuma')+(history.length?'; histórico de mudanças aprovadas: '+history.map(version=>'v'+version.version+' '+version.title).join(' | '):'');})
      ].join('\n');
      const baseContext=[
        'Projeto: '+(project?.title||'Projeto audiovisual'),
        project?.description?'Descrição: '+project.description:'',
        project?.contextSummary?'Memória compartilhada do projeto: '+project.contextSummary:'',
        memoryText?'Memórias estruturadas compartilhadas entre conversas:\n'+memoryText:'',
        centralizedNarrativeContext?'Memória narrativa centralizada e versões aprovadas do projeto:\n'+centralizedNarrativeContext:'',
        narrativeText?'Referências narrativas do projeto:\n'+narrativeText:'',
        currentConversation.contextSummary?'Resumo desta conversa: '+currentConversation.contextSummary:'',
        imageReferences.length?'Referências visuais anexadas: '+imageReferences.map(ref=>ref.label).join(', '):'',
        retrievedContext?'Recuperação de histórico de todas as conversas e registros do projeto (trechos relevantes):\n'+retrievedContext:''
      ].filter(Boolean).join('\n\n');
      let history=allMessages.slice(-24).map(m=>({role:m.role==='assistant'?'assistant':'user',content:m.content}));
      let context=baseContext;
      while(estimateTokenCount(context+'\n'+history.map(m=>m.content).join('\n'))>budget&&history.length>2)history=history.slice(1);
      if(estimateTokenCount(context)>Math.floor(budget*0.7))context=context.slice(0,Math.floor(budget*2.8));
      let systemPrompt='Você é o assistente de produção audiovisual deste projeto. Responda em português, salvo pedido contrário. Preserve decisões e continuidade. Para cada personagem, trate rosto, aparência, corpo, proporções, figurino e traços de personalidade como atributos persistentes; não os altere sem solicitação narrativa explícita. Distinga mudanças temporárias de figurino/cena de mudanças permanentes de identidade. Respeite a evolução já registrada e não invente fatos ausentes. Use o contexto compartilhado abaixo como referência.\n\n'+context;
      const textBudget=Math.max(512,budget-(imageReferences.length?1200:0));
      const contextCap=Math.floor(textBudget*0.62);
      if(estimateTokenCount(systemPrompt)>contextCap)systemPrompt=systemPrompt.slice(0,contextCap*2.8);
      const historyCap=Math.max(256,textBudget-estimateTokenCount(systemPrompt));
      while(history.length>1&&estimateTokenCount(history.map(m=>m.content).join('\n'))>historyCap)history=history.slice(1);
      if(history.length){const last=history[history.length-1];const remaining=Math.max(64,historyCap-estimateTokenCount(history.slice(0,-1).map(m=>m.content).join('\n')));if(estimateTokenCount(last.content)>remaining)history[history.length-1]={...last,content:last.content.slice(0,Math.floor(remaining*2.8))};}

      let measuredContextTokens:number|undefined;
      if(!isDesktopNative()&&!['local-gguf','local-transformers'].includes(chatProvider)){
        for(let attempt=0;attempt<6;attempt++){
          try{
            const countResponse=await fetch('/api/context/count',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({providerId:chatProvider,model:chatModel,system:systemPrompt,messages:history,images:imageReferences.map(ref=>({dataUrl:ref.dataUrl,detail:'high'}))})});
            const countData=await countResponse.json();
            if(!countResponse.ok)throw new Error(countData.error||'Contagem de tokens indisponível.');
            measuredContextTokens=Number(countData.inputTokens)||undefined;
            if(!measuredContextTokens||measuredContextTokens<=budget)break;
            if(history.length>1){history=history.slice(1);continue;}
            if(context.length>500){context=context.slice(0,Math.floor(context.length*0.72));systemPrompt='Você é o assistente de produção audiovisual deste projeto. Responda em português, salvo pedido contrário. Preserve decisões e continuidade. Não invente fatos ausentes.\n\n'+context;continue;}
            break;
          }catch(error){console.warn('Provider token counting unavailable; using conservative local budget.',error);break;}
        }
      }
      if(measuredContextTokens&&measuredContextTokens>budget)throw new Error('O contexto multimodal ainda excede o orçamento configurado ('+measuredContextTokens+' / '+budget+' tokens). Reduza as referências ou aumente o orçamento.');
            let answer='';
      if(chatProvider==='local-gguf'||chatProvider==='local-transformers'){
        if(isDesktopNative())throw new Error('Os runtimes GGUF e Transformers estão disponíveis no backend Node da versão Web; a ponte desktop será integrada em etapa própria.');
        if(chatProvider==='local-gguf'){
          const selected=localGgufModels.find(item=>item.id===chatModel);
          if(!selected)throw new Error('Selecione um modelo GGUF registrado na página Provedores de IA.');
          const multimodalMessages=[{role:'system',content:systemPrompt},...history.map((message:any,index:number)=>index===history.length-1&&message.role==='user'&&imageReferences.length?{...message,content:[{type:'text',text:message.content},...imageReferences.map(ref=>({type:'image_url',image_url:{url:ref.dataUrl,detail:'high'}}))]}:message)];
          const endpoint=imageReferences.length?'/api/local-ai/vision':'/api/local-ai/chat';
          const response=await fetch(endpoint,{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({model:chatModel,messages:multimodalMessages,temperature:0.7,maxTokens:2048})});
          const data=await response.json();if(!response.ok)throw new Error(data.error||'Falha na inferência local GGUF.');
          answer=data.choices?.[0]?.message?.content||'';
        }else{
          const selected=localTransformersModels.find(item=>item.id===chatModel&&item.installed);
          if(!selected)throw new Error('Selecione um checkpoint Transformers instalado na página Provedores de IA.');
          const multimodalMessages=[{role:'system',content:systemPrompt},...history];
          const endpoint=imageReferences.length?'/api/local-ai/vision':'/api/local-ai/chat';
          const body=imageReferences.length?{engine:'transformers',model:chatModel,prompt:multimodalMessages.map(item=>item.role.toUpperCase()+': '+item.content).join('\n\n'),image:imageReferences[0].dataUrl,maxTokens:2048}:{engine:'transformers',model:chatModel,messages:multimodalMessages,temperature:0.7,maxTokens:2048};
          const response=await fetch(endpoint,{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
          const data=await response.json();if(!response.ok)throw new Error(data.error||'Falha na inferência local Transformers.');
          answer=data.choices?.[0]?.message?.content||data.text||'';
        }
      }else{
let endpoint='',authMode='bearer',baseUrl='',body:any;
      if(chatProvider==='openai'){
        baseUrl='https://api.openai.com';endpoint='/v1/chat/completions';authMode='bearer';
        const imageParts=imageReferences.map(ref=>({type:'image_url',image_url:{url:ref.dataUrl,detail:'high'}}));const openAiHistory=history.map((m,i)=>i===history.length-1&&m.role==='user'&&imageParts.length?{...m,content:[{type:'text',text:m.content},...imageParts]}:m);body={model:chatModel||'gpt-4o-mini',messages:[{role:'system',content:systemPrompt},...openAiHistory],temperature:0.7};
      }else if(chatProvider==='gemini'){
        baseUrl='https://generativelanguage.googleapis.com';endpoint='/v1beta/models/'+(chatModel||'gemini-2.0-flash')+':generateContent';authMode='x-goog-api-key';
        const geminiContents=history.map((m,i)=>({role:m.role==='assistant'?'model':'user',parts:[{text:m.content},...(i===history.length-1&&m.role==='user'?imageReferences.map(ref=>{const match=ref.dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);return match?{inlineData:{mimeType:match[1],data:match[2]}}:null;}).filter(Boolean):[])]}));body={systemInstruction:{parts:[{text:systemPrompt}]},contents:geminiContents,generationConfig:{temperature:0.7}};
      }else{
        baseUrl='https://api.anthropic.com';endpoint='/v1/messages';authMode='x-api-key';
        const claudeHistory=history.map((m,i)=>i===history.length-1&&m.role==='user'&&imageReferences.length?{...m,content:[{type:'text',text:m.content},...imageReferences.map(ref=>{const match=ref.dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);return match?{type:'image',source:{type:'base64',media_type:match[1],data:match[2]}}:null;}).filter(Boolean)]}:m);body={model:chatModel||'claude-3-5-haiku-latest',max_tokens:2048,system:systemPrompt,messages:claudeHistory};
      }
      let responseBody:any;
      if(isDesktopNative()){
        const native=await invokeDesktop<{status:number;ok:boolean;body:string}>('secure_provider_request',{providerId:chatProvider,baseUrl,endpoint,method:'POST',authMode,body});
        responseBody=JSON.parse(native.body||'{}');
        if(!native.ok)throw new Error(responseBody.error?.message||responseBody.message||'O provedor respondeu HTTP '+native.status+'.');
      }else{
        const response=await fetch('/api/providers/request',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({providerId:chatProvider,endpoint,method:'POST',body})});
        const data=await response.json();
        if(!response.ok||!data.ok)throw new Error(data.error||data.body?.error?.message||data.body?.message||'Falha HTTP '+response.status+' ao consultar o provedor.');
        responseBody=typeof data.body==='string'?JSON.parse(data.body):data.body;
      }
      if(chatProvider==='openai')answer=responseBody.choices?.[0]?.message?.content||'';
      else if(chatProvider==='gemini')answer=(responseBody.candidates?.[0]?.content?.parts||[]).map((p:any)=>p.text||'').join('\n');
      else answer=(responseBody.content||[]).map((p:any)=>p.text||'').join('\n');
      
      }
if(!answer.trim())throw new Error('O provedor concluiu a chamada, mas não retornou texto de resposta.');
      const assistantMessage={id:makeId(),projectId:activeProject,conversationId:currentConversation.id,role:'assistant' as const,content:answer,tokenCount:estimateTokenCount(answer),createdAt:now()};await db.messages.add(assistantMessage);await recordProjectEvent({id:makeId(),projectId:activeProject,type:'message.created',title:'Resposta do assistente',description:answer.slice(0,240),entityId:assistantMessage.id,entityType:'message',createdAt:assistantMessage.createdAt,metadata:{conversationId:currentConversation.id,role:'assistant'}});void syncProjectSnapshot(activeProject).catch(()=>{});
      if(characters.length&&isProviderEnabled(detectionProvider)){try{
        localStorage.setItem('multiai-narrative-provider',detectionProvider);localStorage.setItem('multiai-narrative-model',detectionModel);localStorage.setItem('multiai-narrative-fallback-provider',detectionFallbackProvider);localStorage.setItem('multiai-narrative-fallback-model',detectionFallbackModel);
        const sourceMessages=[...allMessages.slice(-11),assistantMessage].filter(m=>m.role==='user'||m.role==='assistant').map(m=>({...m,role:m.role as 'user'|'assistant'}));
        const fallbacks=detectionFallbackProvider!=='none'&&detectionFallbackModel.trim()&&isProviderEnabled(detectionFallbackProvider)?[{providerId:detectionFallbackProvider,model:detectionFallbackModel.trim()}]:[];
        const compatibleConfig=JSON.parse(localStorage.getItem('multiai-provider-openai-compatible')||'{}');
        const detection=isDesktopNative()
          ?await detectNarrativeChangesNative({providerId:detectionProvider,model:detectionModel,baseUrl:detectionProvider==='openai-compatible'?compatibleConfig.baseUrl||'':'' ,fallbacks,characters,messages:sourceMessages})
          :await (async()=>{const response=await fetch('/api/project-data/narrative/detect',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({projectId:activeProject,conversationId:currentConversation.id,providerId:detectionProvider,model:detectionModel,fallbacks,messages:sourceMessages})});const data=await response.json();if(!response.ok)throw new Error(data.error||'Falha na detecção narrativa.');return data;})();
        for(const suggestion of detection.suggestions||[]){
          const id=suggestion.id||('narrative-'+assistantMessage.id+'-'+suggestion.characterId);
          const existing=await db.narrativeSuggestions.get(id);
          if(!existing)await db.narrativeSuggestions.put({...suggestion,id,projectId:activeProject,conversationId:currentConversation.id,status:'pending',narrativeStatus:(suggestion.narrativeEvents?.length||suggestion.temporaryVisualChanges?.length)?'pending':'not-applicable',visualStatus:suggestion.permanentIdentityChanges?.length?'pending':'not-applicable',createdAt:now(),updatedAt:now()});
        }
        if((detection.suggestions||[]).length)await syncProjectSnapshot(activeProject).catch(error=>console.warn('Narrative suggestion sync unavailable:',error));
      }catch(error){console.warn('Automatic narrative detection unavailable:',error);}}
      await db.conversations.update(currentConversation.id,{updatedAt:now()});
      await refresh();
    }catch(error){
      setNotice(error instanceof Error?error.message:'Falha ao consultar o modelo de IA. A mensagem enviada foi preservada no histórico.');
      await refresh();
    }finally{setSending(false);}
  };

  return <div className={sidebarCollapsed?'app-shell sidebar-collapsed':'app-shell'}>
    <aside className="sidebar">
      <div className="sidebar-header-row"><div className="brand"><div className="brand-mark"><Clapperboard size={21}/></div><div><strong>Multi-AI</strong><span>FILM AUDIO VISUAL STUDIO</span></div></div><button type="button" className="icon-button sidebar-collapse-button" title={sidebarCollapsed?'Expandir barra lateral':'Retrair barra lateral'} aria-label={sidebarCollapsed?'Expandir barra lateral':'Retrair barra lateral'} onClick={()=>setSidebarCollapsed(v=>!v)}><ChevronRight size={16} style={{transform:sidebarCollapsed?'rotate(0deg)':'rotate(180deg)',transition:'transform 0.2s ease'}}/></button></div>
      <div className="nav-label">ESTÚDIO</div>
      <nav>
        <SideButton active={page==='overview'} icon={<Clapperboard/>} label="Visão geral" onClick={()=>setPage('overview')}/>
        <SideButton active={page==='projects'} icon={<Film/>} label="Projetos de vídeo" onClick={()=>setPage('projects')}/>
      </nav>
      {currentProject&&page==='projects'&&<><div className="nav-label">PROJETO ATUAL</div><nav>{projectNav.map(n=><SideButton key={n.id} active={section===n.id} icon={<n.icon/>} label={n.label} onClick={()=>setSection(n.id)}/>)}</nav></>}
      <div className="nav-label">SISTEMA</div>
      <nav>
        <SideButton active={page==='providers'} icon={<Bot/>} label="Provedores de IA" onClick={()=>setPage('providers')}/>
        <SideButton active={page==='workflows'} icon={<Cpu/>} label="Workflows nativos" onClick={()=>setPage('workflows')}/>
        <SideButton active={page==='libras'} icon={<AudioLines/>} label="Central Libras" onClick={()=>setPage('libras')}/>
        <SideButton active={page==='settings'} icon={<Settings/>} label="Configurações" onClick={()=>setPage('settings')}/>
      </nav>
      <div className="sidebar-bottom"><div className="storage-card"><div className="storage-head"><HardDrive size={16}/> <span>Armazenamento</span></div><div className="storage-track"><span/></div><small>Conteúdo local neste dispositivo</small></div><div className="profile"><div className="profile-avatar">EL</div><span><b>Meu perfil</b><small>Workspace pessoal</small></span></div></div>
    </aside>
    <main className="main-area">
      <header className="topbar"><div className="breadcrumbs">Estúdio <ChevronRight size={14}/><strong>{page==='projects'?(currentProject?.title||'Projetos'):page==='overview'?'Visão geral':page==='providers'?'Provedores de IA':page==='workflows'?'Workflows nativos':page==='libras'?'Central Libras':'Configurações'}</strong>{page==='projects'&&currentProject&&<><ChevronRight size={14}/><span>{projectNav.find(n=>n.id===section)?.label}</span></>}</div>
        <div className="top-actions"><label className="search"><Search size={16}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Buscar projetos..."/></label><div className="notifications-wrap"><button type="button" className={notificationsOpen?'icon-button active':'icon-button'} title="Notificações" aria-label="Notificações" aria-expanded={notificationsOpen} onClick={()=>{setNotificationsOpen(open=>!open);void db.projectEvents.orderBy('createdAt').reverse().limit(15).toArray().then(setRecentEvents).catch(()=>{});}}><Bell size={18}/></button>{notificationsOpen&&<div className="notifications-popover" role="dialog" aria-label="Notificações e eventos recentes"><div className="notifications-head"><strong>Notificações recentes</strong><button type="button" className="text-button" onClick={()=>setNotificationsOpen(false)}>Fechar</button></div>{notice&&<div className="notifications-item highlight"><small>Último aviso</small><p>{notice}</p></div>}{recentEvents.length===0?<p className="notifications-empty">Nenhum evento registrado ainda neste estúdio.</p>:<ul>{recentEvents.slice(0,10).map(item=><li key={item.id}><small>{new Date(item.createdAt).toLocaleString('pt-BR')} · {item.type}</small><strong>{item.title}</strong>{item.description&&<p>{item.description}</p>}</li>)}</ul>}</div>}</div><span className="top-divider"/><div className="runtime-toggle"><button className={runtime==='local'?'selected':''} onClick={()=>setRuntime('local')}><HardDrive size={14}/> Local</button><button className={runtime==='cloud'?'selected':''} onClick={()=>setRuntime('cloud')}><Cloud size={14}/> Nuvem</button></div><button type="button" className={page==='settings'?'header-settings-button selected':'header-settings-button'} title="Configurações" aria-label="Configurações" onClick={()=>setPage('settings')}><Settings size={14}/> <span>Configurações</span></button></div>
      </header>
      <div className="content"><ModuleErrorBoundary resetKey={page+':'+section+':'+activeProject}><Suspense fallback={<div className="section-block" role="status">Carregando módulo...</div>}>
        {page==='overview'&&<><div className="welcome-row"><div><div className="eyebrow"><Sparkles size={14}/> ESTÚDIO DE PRODUÇÃO AUDIOVISUAL</div><h1>Transforme ideias em <em>cinema.</em></h1><p>Todos os roteiros, conversas, cenas e vídeos organizados dentro dos seus projetos.</p></div><button className="primary-button" onClick={()=>setModal('project')}><Plus size={17}/> Novo projeto</button></div>
          <section className="stats-grid"><Stat label="Projetos" value={projects.length}/><Stat label="Cenas" value={scenes.length}/><Stat label="Personagens" value={characters.length}/><Stat label="Vídeos gerados" value={videos.length}/></section>
          <section className="section-block"><div className="section-heading"><div><h2>Seus projetos de vídeo</h2><p>Cada projeto reúne conversas, cenas, personagens e resultados gerados.</p></div><button className="text-button" onClick={()=>setPage('projects')}>Ver projetos <ChevronRight size={15}/></button></div>
            {projects.length===0?<Empty title="Comece seu primeiro projeto audiovisual" description="Crie um projeto. As conversas e todos os vídeos gerados ficarão vinculados a ele." action="Criar projeto" onClick={()=>setModal('project')}/>:<div className="project-grid">{filteredProjects.slice(0,4).map(p=><ProjectCard key={p.id} project={p} sceneCount={scenes.filter(s=>s.projectId===p.id).length} videoCount={videos.filter(v=>v.projectId===p.id).length} onClick={()=>openProject(p.id)}/>)}</div>}
          </section>
          <section className="section-block"><div className="section-heading"><div><h2>Fluxo de produção</h2><p>Do conceito à biblioteca de vídeos finais.</p></div></div><div className="workflow-grid"><Workflow icon={<MessageSquare/>} title="Conversas do projeto" text="Desenvolva e refine a narrativa mantendo o contexto do filme."/><Workflow icon={<Users/>} title="Personagens consistentes" text="Reaproveite fichas e referências visuais em diferentes cenas."/><Workflow icon={<Images/>} title="Cenas independentes" text="Crie cenas separadas sem perder o contexto global do projeto."/><Workflow icon={<Video/>} title="Vídeos organizados" text="Todas as gerações e versões ficam na biblioteca do projeto."/></div></section>
        </>}
        {page==='projects'&&!currentProject&&<><PageTitle title="Projetos de vídeo" subtitle="O projeto é a unidade central: chats, cenas, personagens e vídeos sempre pertencem a um projeto." action={<button className="primary-button" onClick={()=>setModal('project')}><Plus size={16}/> Novo projeto</button>}/>{filteredProjects.length?<div className="project-grid">{filteredProjects.map(p=><ProjectCard key={p.id} project={p} sceneCount={scenes.filter(s=>s.projectId===p.id).length} videoCount={videos.filter(v=>v.projectId===p.id).length} onClick={()=>openProject(p.id)}/>)}</div>:<Empty title="Nenhum projeto encontrado" description="Crie um projeto para começar a produção do seu vídeo ou filme." action="Criar projeto" onClick={()=>setModal('project')}/>}</>}
        {page==='projects'&&currentProject&&<><div className="project-heading"><button className="back-button" onClick={()=>{setActiveProject('');setActiveConversation('');}}><ArrowLeft size={15}/> Todos os projetos</button><div className="project-heading-row"><div><div className="eyebrow"><Film size={13}/> PROJETO DE VÍDEO · {currentProject.genre}</div><h1>{currentProject.title}</h1><p>Conversas, cenas, personagens e vídeos deste projeto.</p></div>{section!=='avatar-lipsync'&&section!=='character-replacement'&&<button className="primary-button" onClick={()=>{if(section==='videos'){document.getElementById('video-generation-panel')?.scrollIntoView({behavior:'smooth',block:'start'});return;}setModal(section==='storyboard'?'scene':section==='characters'?'character':'conversation');}}><Plus size={16}/>{section==='storyboard'?'Nova cena':section==='characters'?'Personagem':section==='videos'?'Novo vídeo':'Nova conversa'}</button>}</div><div className="project-tabs">{projectNav.map(n=><button key={n.id} className={section===n.id?'active':''} onClick={()=>{setSection(n.id);setActiveConversation('');}}><n.icon size={15}/>{n.label}</button>)}</div></div>
          {section==='overview'&&<><ProjectReferencePanel project={currentProject} onUpload={saveProjectReferenceImage} onRemove={removeProjectReferenceImage} onConfirmAnalysis={confirmProjectReferenceAnalysis} onNotice={setNotice} localGgufModels={localGgufModels} localTransformersModels={localTransformersModels}/><div className="stats-grid"><Stat label="Cenas" value={projectScenes.length}/><Stat label="Personagens" value={projectCharacters.length}/><Stat label="Conversas" value={projectConversations.length}/><Stat label="Vídeos" value={projectVideos.length}/></div><div className="project-summary-grid"><SummaryPanel title="Storyboard" detail={projectScenes.length+' cenas'} onClick={()=>setSection('storyboard')}/><SummaryPanel title="Conversas" detail={projectConversations.length+' conversas deste projeto'} onClick={()=>setSection('conversations')}/><SummaryPanel title="Personagens" detail={projectCharacters.length+' personagens reutilizáveis'} onClick={()=>setSection('characters')}/><SummaryPanel title="Editor / Animação de imagem / Vídeos gerados" detail={projectVideos.length+' arquivos de vídeo'} onClick={()=>setSection('videos')}/></div></>}
          {section==='semantic-search'&&<ProjectSemanticSearchPanel projectId={activeProject} onNotice={setNotice}/>}
          {section==='scripts'&&<><ScriptStudioPanel projectId={activeProject} projectTitle={currentProject.title} onNotice={setNotice}/><NativeWorkflowLaunchPanel projectId={activeProject} scenes={projectScenes} integrationSource="script" onNotice={setNotice} onRefresh={refresh} onOpenAuth={()=>{setPage('settings');setSettingsTab('security');}}/></>}
          {section==='production'&&<><ProductionPlanner project={currentProject} scenes={projectScenes} characters={projectCharacters} onRefresh={refresh} onNotice={setNotice}/><NativeWorkflowLaunchPanel projectId={activeProject} scenes={projectScenes} integrationSource="production" onNotice={setNotice} onRefresh={refresh} onOpenAuth={()=>{setPage('settings');setSettingsTab('security');}}/></>}
          {section==='ai-workbench'&&<><AIWorkbenchPanel project={currentProject} scenes={projectScenes} characters={projectCharacters} onRefresh={refresh} onNotice={setNotice}/><NativeWorkflowLaunchPanel projectId={activeProject} scenes={projectScenes} integrationSource="agent" onNotice={setNotice} onRefresh={refresh} onOpenAuth={()=>{setPage('settings');setSettingsTab('security');}}/></>}
          {section==='storyboard'&&<><>{projectScenes.length?<div className="scene-grid">{projectScenes.map((s,i)=><article className="scene-card" key={s.id}><div className="scene-art"><span>CENA {String(i+1).padStart(2,'0')}</span><Play size={25}/></div><div className="scene-body"><div><strong>{s.title}</strong><small>{s.synopsis||'Sem descrição'} · {s.characterIds.length} personagens</small></div><span className={'status '+s.status}>{s.status==='draft'?'Rascunho':s.status}</span></div></article>)}</div>:<Empty title="Storyboard vazio" description="Adicione cenas independentes e associe personagens cadastrados neste projeto." action="Adicionar cena" onClick={()=>setModal('scene')}/>}</><NativeWorkflowLaunchPanel projectId={activeProject} scenes={projectScenes} integrationSource="storyboard" onNotice={setNotice} onRefresh={refresh} onOpenAuth={()=>{setPage('settings');setSettingsTab('security');}}/></>}
          {section==='characters'&&<><div className="character-library-intro"><div><h2>Elenco do projeto</h2><p>Cadastre uma vez e reutilize os mesmos personagens em diferentes cenas e vídeos sequenciais.</p></div><span>{projectCharacters.length} personagens</span></div>{projectCharacters.length?<div className="character-grid">{projectCharacters.map(c=><button className="character-card character-card-button" key={c.id} onClick={()=>setViewCharacter(c.id)}><div className="character-avatar">{c.referenceImage?<img src={c.referenceImage} alt={c.name}/>:<Users size={27}/>}</div><div><strong>{c.name}</strong><p>{c.description||'Sem descrição visual.'}</p><small>Abrir visualizador · {projectVideos.filter(v=>v.characterIds?.includes(c.id)).length} vídeos associados</small></div><ChevronRight size={16}/></button>)}</div>:<Empty title="Biblioteca de personagens vazia" description="Cadastre personagens uma vez e reutilize-os em todas as cenas deste projeto." action="Criar personagem" onClick={()=>setModal('character')}/>}<NativeWorkflowLaunchPanel projectId={activeProject} scenes={projectScenes} integrationSource="characters" onNotice={setNotice} onRefresh={refresh} onOpenAuth={()=>{setPage('settings');setSettingsTab('security');}}/></>}
          {section==='conversations'&&<>{currentConversation?<><div className="chat-panel"><div className="chat-head"><div><button className="text-button" onClick={()=>setActiveConversation('')}><ArrowLeft size={14}/> Conversas do projeto</button><h2>{currentConversation.title}</h2><small>Esta conversa pertence ao projeto {currentProject.title}.</small></div></div><div className="chat-messages">{conversationMessages.length?conversationMessages.map(m=><div className={'chat-message '+m.role} key={m.id}><span>{m.role==='user'?'Você':'Assistente'}</span><p>{m.content}</p></div>):<p className="chat-empty">Comece a conversa. O histórico ficará salvo dentro deste projeto.</p>}</div><div className="chat-composer"><div className="chat-model-controls"><label>Modelo da conversa<select value={chatProvider} onChange={e=>{const p=e.target.value as 'openai'|'gemini'|'claude'|'local-gguf'|'local-transformers';setChatProvider(p);setChatModel(p==='openai'?'gpt-4o-mini':p==='gemini'?'gemini-2.0-flash':p==='claude'?'claude-3-5-haiku-latest':p==='local-transformers'?(localTransformersModels.find(m=>m.installed)?.id||''):(localGgufModels.find(m=>m.loaded)?.id||localGgufModels[0]?.id||''));}}>{isProviderEnabled('openai')&&<option value="openai">OpenAI</option>}{isProviderEnabled('gemini')&&<option value="gemini">Gemini</option>}{isProviderEnabled('claude')&&<option value="claude">Claude</option>}{localGgufModels.length>0&&<option value="local-gguf">Multi IA local · GGUF</option>}{localTransformersModels.some(m=>m.installed)&&<option value="local-transformers">Multi IA local · Transformers</option>}</select></label>{chatProvider==='local-gguf'?<select aria-label="Modelo GGUF local" value={chatModel} onChange={e=>setChatModel(e.target.value)}>{localGgufModels.map(m=><option key={m.id} value={m.id}>{m.name}{m.quantization?' · '+m.quantization:''}{m.loaded?' · carregado':''}</option>)}</select>:chatProvider==='local-transformers'?<select aria-label="Checkpoint Transformers local" value={chatModel} onChange={e=>setChatModel(e.target.value)}>{localTransformersModels.filter(m=>m.installed).map(m=><option key={m.id} value={m.id}>{m.name}{m.modelType?' · '+m.modelType:''}</option>)}</select>:<input aria-label="ID do modelo de conversa" value={chatModel} onChange={e=>setChatModel(e.target.value)} placeholder="Modelo da conversa"/>}<label>Modelo detector<select value={detectionProvider} onChange={e=>{const p=e.target.value as typeof detectionProvider;setDetectionProvider(p);if(p==='openai-compatible'){try{const c=JSON.parse(localStorage.getItem('multiai-provider-openai-compatible')||'{}');setDetectionModel(c.model||'llama3.1');}catch{setDetectionModel('llama3.1');}}else setDetectionModel(p==='openai'?'gpt-4o-mini':p==='gemini'?'gemini-2.0-flash':'claude-3-5-haiku-latest');}}>{isProviderEnabled('openai')&&<option value="openai">OpenAI</option>}{isProviderEnabled('gemini')&&<option value="gemini">Gemini</option>}{isProviderEnabled('claude')&&<option value="claude">Claude</option>}{isProviderEnabled('openai-compatible')&&<option value="openai-compatible">OpenAI-compatible / endpoint local</option>}</select></label><input aria-label="Modelo detector" value={detectionModel} onChange={e=>setDetectionModel(e.target.value)} placeholder="Modelo para detecção"/><label>Fallback<select value={detectionFallbackProvider} onChange={e=>{const p=e.target.value as typeof detectionFallbackProvider;setDetectionFallbackProvider(p);if(p!=='none')setDetectionFallbackModel(p==='openai'?'gpt-4o-mini':p==='gemini'?'gemini-2.0-flash':p==='claude'?'claude-3-5-haiku-latest':'llama3.1');}}><option value="none">Desativado</option>{isProviderEnabled('openai')&&<option value="openai">OpenAI</option>}{isProviderEnabled('gemini')&&<option value="gemini">Gemini</option>}{isProviderEnabled('claude')&&<option value="claude">Claude</option>}{isProviderEnabled('openai-compatible')&&<option value="openai-compatible">OpenAI-compatible local/remoto</option>}</select></label><input aria-label="Modelo de fallback" value={detectionFallbackModel} onChange={e=>setDetectionFallbackModel(e.target.value)} placeholder="Modelo fallback (opcional)"/></div><textarea value={draft} onChange={e=>setDraft(e.target.value)} placeholder="Descreva a ideia, roteiro ou alteração que deseja..." rows={2}/><button className="primary-button" disabled={!draft.trim()||sending} onClick={()=>void sendMessage()}>{sending?<LoaderCircle size={15} className="spin"/>:<Send size={15}/>} {sending?'Consultando IA…':'Enviar'}</button></div><p className="chat-disclaimer">A cada envio, o aplicativo injeta a memória compartilhada do projeto, o resumo desta conversa e o histórico recente. As respostas reais são salvas no histórico.</p></div><NativeWorkflowLaunchPanel projectId={activeProject} scenes={projectScenes} initialPrompt={[...conversationMessages].reverse().find(message=>message.role==='user')?.content||''} integrationSource="conversation" onNotice={setNotice} onRefresh={refresh} onOpenAuth={()=>{setPage('settings');setSettingsTab('security');}}/></>:<>{projectConversations.length?<div className="conversation-list">{projectConversations.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)).map(c=><button className="conversation-row" key={c.id} onClick={()=>setActiveConversation(c.id)}><div className="provider-icon"><MessageSquare size={18}/></div><div><strong>{c.title}</strong><small>Conversa deste projeto · {new Date(c.updatedAt).toLocaleString('pt-BR')}</small></div><ChevronRight size={17}/></button>)}</div>:<Empty title="Nenhuma conversa neste projeto" description="Crie conversas dentro do projeto para desenvolver roteiro, personagens e cenas com contexto compartilhado." action="Nova conversa" onClick={()=>setModal('conversation')}/>}</>}</>}
          {section==='videos'&&<><SubtitleStudioPanel projectId={activeProject} onNotice={setNotice}/><nav className="videos-section-nav" aria-label="Atalhos da aba Editor / Animação de imagem / Vídeos gerados"><button type="button" className="secondary-button" onClick={()=>document.getElementById('video-generation-panel')?.scrollIntoView({behavior:'smooth',block:'start'})}>Gerar / Animar imagem</button><button type="button" className="secondary-button" onClick={()=>document.getElementById('video-history-panel')?.scrollIntoView({behavior:'smooth',block:'start'})}>Histórico de vídeos ({projectVideos.length})</button><button type="button" className="secondary-button" onClick={()=>document.getElementById('video-media-library-panel')?.scrollIntoView({behavior:'smooth',block:'start'})}>Biblioteca de mídias</button><button type="button" className="secondary-button" onClick={()=>document.getElementById('video-editor-panel')?.scrollIntoView({behavior:'smooth',block:'start'})}>Preview e editor da timeline</button></nav><VideoJobsPanel projectId={activeProject} videos={projectVideos} projectReferenceImage={currentProject.referenceImage} characters={projectCharacters} scenes={projectScenes} externalMediaAction={animationMediaAction} onNotice={setNotice} onRefresh={refresh}/><div id="video-history-panel"><VideoHistory videos={projectVideos} onConfigure={()=>document.getElementById('video-generation-panel')?.scrollIntoView({behavior:'smooth',block:'start'})} onAddToTimeline={video=>setEditorAction({nonce:Date.now(),mode:'append',videoId:video.id})} onEditVideo={video=>setEditorAction({nonce:Date.now(),mode:'edit',videoId:video.id})}/></div><div id="video-media-library-panel"><MediaLibraryPanel projectId={activeProject} embedded onNotice={setNotice} onAddToTimeline={openAssetInTimeline} onEditInEditor={openAssetInEditor} onAddAudioToTimeline={addAudioAssetToTimeline} onAddOverlayToTimeline={addOverlayAssetToTimeline} onSendToAnimation={sendAssetToAnimation}/></div><div id="video-editor-panel"><ProductionEditorPanel project={currentProject} scenes={projectScenes} characters={projectCharacters} videos={projectVideos} externalAction={editorAction} onNotice={setNotice} onProjectDuplicated={id=>void refresh().then(()=>openProject(id))}/></div><CreativeEditingAgentPanel project={currentProject} onNotice={setNotice}/><NativeWorkflowLaunchPanel projectId={activeProject} scenes={projectScenes} integrationSource="editor" onNotice={setNotice} onRefresh={refresh} onOpenAuth={()=>{setPage('settings');setSettingsTab('security');}}/></>}
          {section==='character-replacement'&&<CharacterReplacementPanel project={currentProject} characters={projectCharacters} videos={projectVideos} onNotice={setNotice} onRefresh={refresh}/>}
          {section==='timeline'&&<><CharacterMemoryPanel projectId={activeProject} characters={projectCharacters} onNotice={setNotice} onRefresh={refresh}/><ProjectTimelinePanel projectId={activeProject}/><NativeWorkflowLaunchPanel projectId={activeProject} scenes={projectScenes} integrationSource="timeline" onNotice={setNotice} onRefresh={refresh} onOpenAuth={()=>{setPage('settings');setSettingsTab('security');}}/></> }
          {section==='avatar-lipsync'&&<AvatarLipSyncPanel projectId={activeProject} onNotice={setNotice}/>}
          {section==='assets'&&<><ProjectAssetLibrary projectId={activeProject}/><MediaLibraryPanel projectId={activeProject} onNotice={setNotice} onAddToTimeline={openAssetInTimeline} onEditInEditor={openAssetInEditor} onAddAudioToTimeline={addAudioAssetToTimeline} onAddOverlayToTimeline={addOverlayAssetToTimeline} onSendToAnimation={sendAssetToAnimation}/><NativeWorkflowLaunchPanel projectId={activeProject} scenes={projectScenes} integrationSource="media" onNotice={setNotice} onRefresh={refresh} onOpenAuth={()=>{setPage('settings');setSettingsTab('security');}}/><section className="settings-card" style={{display:'flex',gap:12,flexWrap:'wrap',alignItems:'center',justifyContent:'space-between'}}><div><strong>Referências visuais organizadas em um só lugar</strong><p style={{margin:'4px 0 0'}}>A imagem global do projeto fica em “Visão do projeto” e as imagens do elenco ficam em “Personagens”. Ambas podem ser escolhidas com 1 clique no painel de geração de vídeo.</p></div><div style={{display:'flex',gap:8,flexWrap:'wrap'}}><button type="button" className="secondary-button" onClick={()=>setSection('overview')}>Visão do projeto</button><button type="button" className="secondary-button" onClick={()=>setSection('characters')}>Abrir elenco</button></div></section></>}
        </>}
        {page==='providers'&&<><PageTitle title="Provedores de IA" subtitle="Catálogo de modelos, credenciais seguras e instruções de configuração." action={<button className="primary-button" onClick={()=>{setProviderTab('credentials');setProviderConfig('openai')}}><KeyRound size={15}/> Configurar API e chaves</button>}/><div className="modal-actions" style={{justifyContent:'flex-start',marginBottom:16}}><button className={providerTab==='credentials'?'primary-button':'secondary-button'} onClick={()=>setProviderTab('credentials')}>Provedores e credenciais</button><button className={providerTab==='guide'?'primary-button':'secondary-button'} onClick={()=>setProviderTab('guide')}>Ajuda / Guia de configuração</button></div>{providerTab==='credentials'?<><div className="provider-list">{providers.map(p=><div className="provider-row" key={p.id}><div className="provider-icon"><Bot size={19}/></div><div className="provider-info"><strong>{p.name}</strong><small>{p.category} · {p.capabilities.join(' · ')}{p.models?.length?' · '+p.models.join(', '):''}</small></div><ProviderCredits providerId={p.id}/><span className="planned-pill">{p.connection==='adapter-ready'?'Adaptador disponível':'Integração pendente'}</span><button className={isProviderEnabled(p.id)?'secondary-button provider-toggle enabled':'secondary-button provider-toggle'} aria-pressed={isProviderEnabled(p.id)} onClick={()=>setProviderEnabled(p.id,!isProviderEnabled(p.id))}>{isProviderEnabled(p.id)?'Ativado':'Desativado'}</button><button className="secondary-button" onClick={()=>setProviderConfig(p.id)}>API / Key</button></div>)}</div><OfflineVideoModelsPanel onNotice={setNotice}/><NativeLlmPanel onNotice={setNotice}/><TransformersRuntimePanel onNotice={setNotice}/><LocalModelManager onNotice={setNotice}/></>:<div className="provider-list">{providers.filter(p=>p.docsUrl||p.credentialHelp).map(p=><article className="settings-card" key={p.id} style={{marginBottom:12}}><h3>{p.name}</h3><p>{p.credentialHelp||'Consulte a documentação oficial para criar uma credencial de API.'}</p><p><strong>Modelos:</strong> {p.models?.join(' · ')||'Selecione o modelo habilitado no painel do provedor.'}</p><p><strong>Configuração:</strong> abra Provedores e credenciais, selecione API / Key, informe a chave e o identificador do modelo quando aplicável.</p>{p.docsUrl&&<a href={p.docsUrl} target="_blank" rel="noreferrer">Abrir painel / documentação oficial <ExternalLink size={13}/></a>}</article>)}</div>}</>}
        {page==='workflows'&&<NativeWorkflowEditor projects={projects} scenes={scenes} characters={characters} activeProjectId={activeProject} onProjectChange={setActiveProject} onRefresh={refresh} onNotice={setNotice}/>}
        {page==='libras'&&<LibrasTrainingCenter onNotice={setNotice}/>}
        {page==='settings'&&<><PageTitle title="Configurações" subtitle="Gerencie as preferências gerais do estúdio e as opções de segurança da conta."/><div className="settings-tabs" role="tablist" aria-label="Seções de configurações"><button type="button" role="tab" aria-selected={settingsTab==='general'} className={settingsTab==='general'?'active':''} onClick={()=>setSettingsTab('general')}><Settings size={15}/> Gerais</button><button type="button" role="tab" aria-selected={settingsTab==='security'} className={settingsTab==='security'?'active':''} onClick={()=>setSettingsTab('security')}><ShieldCheck size={15}/> Segurança</button><button type="button" role="tab" aria-selected={settingsTab==='agents'} className={settingsTab==='agents'?'active':''} onClick={()=>setSettingsTab('agents')}><Bot size={15}/> Agentes</button></div>{settingsTab==='general'?<><NativeWorkflowStorageSettings onNotice={setNotice}/><ContextManagerPanel projects={projects} onNotice={setNotice}/></>:settingsTab==='security'?<><LoginSecuritySettings onNotice={setNotice}/><GoogleOAuthSettings onNotice={setNotice}/></>:<AgentAdministrationPanel projects={projects} onNotice={setNotice}/>}</>}
      </Suspense></ModuleErrorBoundary></div>
    </main>
    {modal&&<Modal kind={modal} characters={projectCharacters} scenes={projectScenes} onClose={()=>setModal(null)} onProject={createProject} onScene={createScene} onCharacter={createCharacter} onConversation={createConversation} onVideo={createVideoDraft}/>}
    {providerConfig&&<ProviderConfigModal providerId={providerConfig} onClose={()=>setProviderConfig(null)} onNotice={setNotice}/>}
    {viewCharacter&&projectCharacters.find(c=>c.id===viewCharacter)&&<CharacterViewer character={projectCharacters.find(c=>c.id===viewCharacter)!} videos={projectVideos} scenes={projectScenes} onClose={()=>setViewCharacter('')} onSave={patch=>void updateCharacterMemory(viewCharacter,patch)}/>}
    {notice&&<div className="toast"><span><AuthNoticeText message={notice} onOpenAuth={()=>{setPage('settings');setSettingsTab('security');setNotice('');}}/></span><button onClick={()=>setNotice('')}><X size={15}/></button></div>}
  </div>;
}


const LOCAL_MODELS=[
 {id:'ltx23',name:'LTX-2.3',repo:'Lightricks/LTX-2.3',kind:'Modelo de vídeo · texto/imagem para vídeo',detail:'Pesos abertos de 22B. Download muito grande; confira VRAM, RAM e espaço livre antes de iniciar.',url:'https://huggingface.co/Lightricks/LTX-2.3'},
 {id:'ltx2',name:'LTX-2',repo:'Lightricks/LTX-2',kind:'Modelo de vídeo · texto/imagem para vídeo',detail:'Modelo audiovisual aberto da Lightricks. O tamanho depende da variante.',url:'https://huggingface.co/Lightricks/LTX-2'},
 {id:'wan21',name:'Wan 2.1 · T2V 1.3B',repo:'Wan-AI/Wan2.1-T2V-1.3B',kind:'Modelo de vídeo · texto para vídeo',detail:'Checkpoint oficial de 1.3B, opção mais compacta da família Wan 2.1.',url:'https://huggingface.co/Wan-AI/Wan2.1-T2V-1.3B'},
 {id:'wan21i2v',name:'Wan 2.1 · I2V 14B',repo:'Wan-AI/Wan2.1-I2V-14B-480P',kind:'Modelo de vídeo · imagem para vídeo',detail:'Checkpoint oficial de 14B para image-to-video; exige muito espaço e VRAM.',url:'https://huggingface.co/Wan-AI/Wan2.1-I2V-14B-480P'},
 {id:'wan22',name:'Wan 2.2 · TI2V 5B',repo:'Wan-AI/Wan2.2-TI2V-5B',kind:'Modelo de vídeo · texto e imagem para vídeo',detail:'Checkpoint oficial de 5B, suporta T2V e I2V em 720p. Repositório com dezenas de GB.',url:'https://huggingface.co/Wan-AI/Wan2.2-TI2V-5B'},
 {id:'minimaxh3',name:'MiniMax H3',repo:'MiniMaxAI/MiniMax-H3',kind:'Modelo audiovisual · vídeo e áudio',detail:'Modelo 33B. O workflow completo usa Context-IR/API; o checkpoint local Base tem requisitos elevados.',url:'https://huggingface.co/MiniMaxAI/MiniMax-H3'},
 {id:'onlyflow',name:'Obvious Research · OnlyFlow',repo:'obvious-research/onlyflow',kind:'Modelo de vídeo · fluxo óptico condicionado',detail:'Modelo experimental de pesquisa para controle de movimento; não é um gerador T2V moderno de uso geral.',url:'https://huggingface.co/obvious-research/onlyflow'},
 {id:'wan22prime',name:'Wan 2.2 TI2V 5B · PRIME-Quant',repo:'batteryphil/Wan2.2-TI2V-5B-PRIME-Quant',kind:'Modelo de vídeo · T2V/I2V · quantização 4-bit',detail:'Versão quantizada comunitária. O autor informa cerca de 6 GB em disco e VRAM de 12–16 GB em hardware testado; confira licença, runtime e compatibilidade antes do uso.',url:'https://huggingface.co/batteryphil/Wan2.2-TI2V-5B-PRIME-Quant'},
 {id:'whisperprime',name:'Whisper Prime v2.2',repo:'ajajali09/whisper_prime_v2.2',kind:'Modelo de áudio · reconhecimento/transcrição de fala',detail:'Modelo de fala, não gerador de vídeo. Pode apoiar transcrição e legendas quando houver adaptador de áudio compatível.',url:'https://huggingface.co/ajajali09/whisper_prime_v2.2'},
 {id:'prime3b',name:'PRIME-3B v2.2',repo:'Klevin/PRIME-3B-v2.2',kind:'Modelo de linguagem · 3B parâmetros',detail:'Modelo de texto, não checkpoint de geração de vídeo. Uso futuro depende de runtime e licença compatíveis.',url:'https://huggingface.co/Klevin/PRIME-3B-v2.2'},
 {id:'one2345',name:'One-2-3-45 · código e pesos',repo:'One-2-3-45/code',kind:'Reconstrução de imagem para malha 3D · não gera vídeo',detail:'Repositório de código e pesos de reconstrução 3D (aprox. 18,1 GB). Não é um modelo de vídeo; download é opcional para fluxos de imagem-para-3D.',url:'https://huggingface.co/One-2-3-45/code'}
];
type ProviderCreditSnapshot={provider_id:string;state:'ok'|'unsupported'|'unconfigured';balance:number|null;unit:string;label:string;used:number|null;total:number|null;checked_at:string;message:string|null};
let webCreditRequest:Promise<{providers:any[]}>|null=null;
let webCreditTimestamp=0;
async function fetchWebProviderStatuses(force=false){
 if(!force&&webCreditRequest&&Date.now()-webCreditTimestamp<5000)return webCreditRequest;
 webCreditTimestamp=Date.now();
 webCreditRequest=fetch('/api/provider-accounts/status',{credentials:'same-origin'}).then(async r=>{const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||'Sessão backend não autenticada para consulta de saldo.');return {providers:Array.isArray(d.providers)?d.providers:[]};});
 return webCreditRequest;
}
function ProviderCredits({providerId}:{providerId:string}){
 const [snapshot,setSnapshot]=useState<ProviderCreditSnapshot|null>(null);const [busy,setBusy]=useState(false);const [error,setError]=useState('');
 const refreshCredits=async(force=false)=>{setBusy(true);setError('');try{if(isDesktopNative()){setSnapshot(await invokeDesktop<ProviderCreditSnapshot>('get_provider_credits',{providerId}));}else{const data=await fetchWebProviderStatuses(force);const entry=data.providers.find((item:any)=>item.providerId===providerId);if(!entry){setSnapshot({provider_id:providerId,state:'unsupported',balance:null,unit:'',label:'Consulta via adaptador de vídeo',used:null,total:null,checked_at:String(Math.floor(Date.now()/1000)),message:'Saldo automático disponível para provedores de vídeo com API de conta (Kling/Runway).'});}else{const state:ProviderCreditSnapshot['state']=entry.status==='available'?'ok':entry.status==='not_configured'?'unconfigured':'unsupported';setSnapshot({provider_id:providerId,state,balance:typeof entry.balance==='number'?entry.balance:null,unit:String(entry.unit||''),label:entry.packageCount!==undefined?entry.packageCount+' pacote(s)':String(entry.note||'Saldo consultado no backend'),used:null,total:null,checked_at:entry.checkedAt?String(Math.floor(Date.parse(entry.checkedAt)/1000)):String(Math.floor(Date.now()/1000)),message:entry.note||entry.error||null});}}}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}};
 useEffect(()=>{void refreshCredits(false);},[providerId]);
 const value=snapshot?.state==='ok'&&snapshot.balance!==null?new Intl.NumberFormat('pt-BR',{maximumFractionDigits:2}).format(snapshot.balance)+' '+snapshot.unit:snapshot?.state==='unsupported'?'Não disponibilizado':snapshot?.state==='unconfigured'?'Chave não cadastrada':'Aguardando consulta';
 const detail=snapshot?.state==='ok'?snapshot.label:snapshot?.message||error;
 return <div className="provider-credits"><div><span>Saldo / créditos</span><strong>{busy?'Consultando…':value}</strong><small>{detail||''}</small>{snapshot?.checked_at&&<small>Atualizado: {new Date(Number(snapshot.checked_at)*1000).toLocaleString('pt-BR')}</small>}{error&&<small className="credit-error"><AuthNoticeText message={error}/></small>}</div><button type="button" className="credit-refresh" disabled={busy} title="Consultar saldo real agora" aria-label="Consultar saldo real agora" onClick={()=>void refreshCredits(true)}>{busy?<LoaderCircle size={14} className="spin"/>:'Atualizar'}</button></div>;
}
function VideoHistory({videos,onConfigure,onAddToTimeline,onEditVideo}:{videos:GeneratedVideo[];onConfigure:()=>void;onAddToTimeline:(video:GeneratedVideo)=>void;onEditVideo:(video:GeneratedVideo)=>void}){
 const [filter,setFilter]=useState<'all'|'ready'|'active'|'failed'|'draft'>('all');
 const ordered=[...videos].sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
 const match=(v:GeneratedVideo,id:string)=>id==='all'||(id==='ready'?v.status==='ready':id==='active'?v.status==='queued'||v.status==='generating':id==='failed'?v.status==='failed':v.status==='draft');
 const filtered=ordered.filter(v=>match(v,filter));
 const labels:{[key:string]:string}={draft:'Rascunho',queued:'Na fila',generating:'Gerando',ready:'Gerado',failed:'Falhou'};
 return <section className="video-history"><div className="video-history-head"><div><h2>Histórico de vídeos do projeto</h2><p>{videos.length} registro(s), do mais recente ao mais antigo. Selecione qualquer vídeo para editar ou adicionar em sequência na timeline logo abaixo.</p></div><button className="secondary-button" onClick={onConfigure}><Plus size={14}/> Novo vídeo</button></div><div className="video-history-filters">{[['all','Todos'],['ready','Gerados'],['active','Em andamento'],['failed','Falhas'],['draft','Rascunhos']].map(([id,label])=><button key={id} className={filter===id?'active':''} onClick={()=>setFilter(id as typeof filter)}>{label} ({ordered.filter(v=>match(v,id)).length})</button>)}</div>{filtered.length?<div className="video-list">{filtered.map(v=><article className="video-row" key={v.id}><div className="video-thumb"><Video/></div><div><strong>{v.title}</strong><small><span className={'video-status '+v.status}>{labels[v.status]||v.status}</span> · {v.sceneId?'Cena vinculada':'Vídeo do projeto'} · {v.provider}</small><small>Registrado em {new Date(v.createdAt).toLocaleString('pt-BR')} · {v.resolution||'Resolução não definida'} · {v.quality==='ultra'?'Ultra':v.quality==='high'?'Alta':v.quality==='standard'?'Padrão':v.quality==='low'?'Baixa':'Qualidade não definida'} · {v.durationSeconds?v.durationSeconds+'s':'Duração não definida'} · {v.variantsCount||1} variante(s) · {v.audioMode==='no-audio'?'Sem áudio':'Com áudio'}</small>{v.sourceImage&&<small>Imagem de origem anexada</small>}{(v.style||v.cameraStyle||v.lightingStyle)&&<small>Direção visual: {v.style||'padrão'} · Câmera: {v.cameraStyle||'não definida'} · Iluminação: {v.lightingStyle||'não definida'}</small>}{v.structuredPrompt&&<details className="history-prompt"><summary>Ver prompt JSON salvo</summary><pre>{v.structuredPrompt}</pre></details>}</div><div className="video-row-actions"><button type="button" className="secondary-button" onClick={()=>onAddToTimeline(v)}><Plus size={13}/> Adicionar à timeline</button><button type="button" className="primary-button" onClick={()=>onEditVideo(v)}><Film size={13}/> Editar</button>{v.url&&<a className="text-button" href={v.url} target="_blank" rel="noreferrer">Abrir vídeo</a>}</div></article>)}</div>:<Empty title={videos.length?'Nenhum registro nesta categoria':'Nenhum vídeo neste projeto'} description={videos.length?'Altere o filtro para consultar outros registros.':'Quando as gerações forem executadas, cada resultado e seu estado ficarão registrados aqui.'} action="Configurar vídeo" onClick={onConfigure}/>}</section>;
}
function LoginSecuritySettings({onNotice}:{onNotice:(message:string)=>void}) {
 const [configured,setConfigured]=useState(false),[authenticated,setAuthenticated]=useState(false);
 const [password,setPassword]=useState(''),[currentPassword,setCurrentPassword]=useState(''),[newPassword,setNewPassword]=useState(''),[confirmPassword,setConfirmPassword]=useState('');
 const [resetToken,setResetToken]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[loading,setLoading]=useState(true);
 const [recoveryMode,setRecoveryMode]=useState(false),[resetMode,setResetMode]=useState(false),[recoveryMethod,setRecoveryMethod]=useState('resend');
 const [resendConfigured,setResendConfigured]=useState(false),[smtpConfigured,setSmtpConfigured]=useState(false);
 const [resendApiKey,setResendApiKey]=useState(''),[resendFrom,setResendFrom]=useState('');
  const [requestEmail,setRequestEmail]=useState('');
 const [smtpHost,setSmtpHost]=useState(''),[smtpPort,setSmtpPort]=useState('587'),[smtpSecure,setSmtpSecure]=useState(false),[smtpUser,setSmtpUser]=useState(''),[smtpPassword,setSmtpPassword]=useState(''),[smtpFrom,setSmtpFrom]=useState(''),[recoveryEmail,setRecoveryEmail]=useState('');
 const refresh=async()=>{try{const response=await fetch('/api/session/status',{credentials:'same-origin'});const data=await response.json();if(!response.ok)throw new Error(data.error||'Não foi possível consultar a segurança do backend.');setConfigured(Boolean(data.configured));setAuthenticated(Boolean(data.authenticated));}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setLoading(false);}};
 const loadRecoveryConfig=async()=>{const response=await fetch('/api/session/recovery/config',{credentials:'same-origin'});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'Não foi possível carregar os métodos de recuperação.');setResendConfigured(Boolean(data.resendConfigured));setSmtpConfigured(Boolean(data.smtpConfigured));setResendFrom(data.resendFrom||'');setSmtpHost(data.smtpHost||'');setSmtpPort(String(data.smtpPort||587));setSmtpSecure(Boolean(data.smtpSecure));setSmtpUser(data.smtpUser||'');setSmtpFrom(data.smtpFrom||'');setRecoveryEmail(data.recoveryEmail||'');};
 useEffect(()=>{void refresh();const params=new URLSearchParams(window.location.search);const token=params.get('resetPassword');if(token){setResetToken(token);setResetMode(true);setRecoveryMode(false);}},[]);
 useEffect(()=>{void fetch('/api/session/recovery/methods',{credentials:'same-origin'}).then(r=>r.json()).then(data=>{const resend=Boolean(data.resendConfigured),smtp=Boolean(data.smtpConfigured);setResendConfigured(resend);setSmtpConfigured(smtp);setRecoveryMethod(resend?'resend':smtp?'smtp':'resend');}).catch(()=>{});},[]);
 useEffect(()=>{if(authenticated)void loadRecoveryConfig().catch(e=>setError(e instanceof Error?e.message:String(e)));},[authenticated]);
 const parseResponse=async(response:Response)=>{const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'Não foi possível concluir a operação.');return data;};
 const login=async()=>{setError('');if(!currentPassword){setError('Informe a senha de acesso.');return;}setBusy(true);try{await parseResponse(await fetch('/api/session',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({password:currentPassword})}));setAuthenticated(true);window.dispatchEvent(new Event('multiai-session-updated'));setCurrentPassword('');onNotice('Sessão autenticada.');}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}};
 const submit=async()=>{setError('');const value=configured?newPassword:password;if(value.length<8){setError('Use uma senha com pelo menos 8 caracteres.');return;}if(value!==confirmPassword){setError('A confirmação da senha não corresponde.');return;}if(configured&&!currentPassword){setError('Informe a senha atual.');return;}setBusy(true);try{await parseResponse(await fetch(configured?'/api/session/password':'/api/session/setup',{method:configured?'PUT':'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify(configured?{currentPassword,newPassword}:{password})}));setConfigured(true);setAuthenticated(true);window.dispatchEvent(new Event('multiai-session-updated'));setPassword('');setCurrentPassword('');setNewPassword('');setConfirmPassword('');onNotice(configured?'Senha de acesso alterada com segurança.':'Senha de acesso cadastrada com sucesso.');}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}};
 const saveRecoveryConfig=async()=>{setError('');setBusy(true);try{const payload={resendApiKey,resendFrom,smtpHost,smtpPort:Number(smtpPort),smtpSecure,smtpUser,smtpPassword,smtpFrom,recoveryEmail};const data=await parseResponse(await fetch('/api/session/recovery/config',{method:'PUT',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify(payload)}));setResendConfigured(Boolean(data.resendConfigured));setSmtpConfigured(Boolean(data.smtpConfigured));setResendApiKey('');setSmtpPassword('');await loadRecoveryConfig();onNotice('Métodos de recuperação salvos no cofre criptografado.');}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}};
 const requestRecovery=async()=>{setError('');const email=requestEmail.trim().toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){setError('Informe um endereço de e-mail válido.');return;}setBusy(true);try{await parseResponse(await fetch('/api/session/recovery/request',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({method:recoveryMethod,email})}));onNotice('Se o e-mail corresponder ao endereço autorizado e a recuperação estiver disponível, enviaremos o link.');setRecoveryMode(false);setRequestEmail('');}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}};
 const completeRecovery=async()=>{setError('');if(newPassword.length<8){setError('Use uma senha com pelo menos 8 caracteres.');return;}if(newPassword!==confirmPassword){setError('A confirmação da senha não corresponde.');return;}setBusy(true);try{await parseResponse(await fetch('/api/session/recovery/complete',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({token:resetToken,newPassword})}));setConfigured(true);setAuthenticated(true);setResetMode(false);window.history.replaceState({},'',window.location.pathname+window.location.hash);window.dispatchEvent(new Event('multiai-session-updated'));setNewPassword('');setConfirmPassword('');onNotice('Senha redefinida com sucesso.');}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}};
 return <section className="section-block"><div className="section-heading"><div><h2>Segurança</h2><p>Gerencie a senha de acesso e os métodos de recuperação. Credenciais de e-mail são armazenadas criptografadas no backend.</p></div></div>
 <div className="settings-card"><div className="settings-icon"><ShieldCheck/></div><h3>{resetMode?'Redefinir senha':recoveryMode?'Recuperar senha':configured&&authenticated?'Alterar senha de acesso':'Senha de acesso'}</h3>
 <p className="chat-disclaimer">Todas as funções que usam o servidor estão bloqueadas até iniciar uma sessão autenticada com senha (válida por 12 horas), como por exemplo o cofre de chaves de API dos modelos e os recursos pesados de geração e agentes.</p>
 {loading&&!resetMode&&!recoveryMode?<p>Verificando configuração...</p>:resetMode?<><p>Crie uma nova senha. O link recebido por e-mail é temporário e pode ser usado uma única vez.</p><label>Nova senha (mínimo de 8 caracteres)<input type="password" autoComplete="new-password" value={newPassword} onChange={e=>setNewPassword(e.target.value)} placeholder="Digite a nova senha"/></label><label>Confirmar nova senha<input type="password" autoComplete="new-password" value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)} placeholder="Repita a nova senha"/></label><button className="primary-button" disabled={busy||newPassword.length<8||!confirmPassword} onClick={()=>void completeRecovery()}>{busy?'Redefinindo...':'Redefinir senha'}</button></>:recoveryMode?<><p>Informe o e-mail autorizado para receber o link e escolha o serviço de envio.</p><label>E-mail para receber o link<input type="email" autoComplete="email" value={requestEmail} onChange={e=>setRequestEmail(e.target.value)} placeholder="seu-email@dominio.com" required/></label><label>Método de envio<select value={recoveryMethod} onChange={e=>setRecoveryMethod(e.target.value)}><option value="resend" disabled={!resendConfigured}>Resend{resendConfigured?'':' (não configurado)'}</option><option value="smtp" disabled={!smtpConfigured}>SMTP{smtpConfigured?'':' (não configurado)'}</option></select></label><button className="primary-button" disabled={busy||!requestEmail.trim()||(recoveryMethod==='resend'?!resendConfigured:!smtpConfigured)} onClick={()=>void requestRecovery()}>{busy?'Enviando...':'Enviar link de recuperação'}</button><button className="secondary-button" disabled={busy} onClick={()=>{setRecoveryMode(false);setError('');}}>Voltar</button></>:!configured?<><p>Cadastre a senha inicial para proteger o acesso ao backend.</p><label>Nova senha (mínimo de 8 caracteres)<input type="password" autoComplete="new-password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="Crie uma senha"/></label><label>Confirmar nova senha<input type="password" autoComplete="new-password" value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)} placeholder="Repita a senha"/></label><button className="primary-button" disabled={busy||password.length<8||!confirmPassword} onClick={()=>void submit()}>{busy?'Salvando...':'Cadastrar senha'}</button></>:!authenticated?<><p>A senha já está cadastrada. Autentique-se para gerenciar a segurança.</p><label>Senha atual<input type="password" autoComplete="current-password" value={currentPassword} onChange={e=>setCurrentPassword(e.target.value)} placeholder="Digite sua senha"/></label><button className="primary-button" disabled={busy||!currentPassword} onClick={()=>void login()}>{busy?'Autenticando...':'Entrar'}</button><button className="secondary-button" disabled={busy} onClick={()=>{setRecoveryMode(true);setError('');}}>Esqueci minha senha</button></>:<><p>Para mudar sua senha, informe a senha antiga, digite a nova senha e repita a nova senha para confirmação. A alteração só será concluída se a senha antiga estiver correta.</p><label>Senha atual<input type="password" autoComplete="current-password" value={currentPassword} onChange={e=>setCurrentPassword(e.target.value)} placeholder="Confirme a senha atual"/></label><label>Nova senha (mínimo de 8 caracteres)<input type="password" autoComplete="new-password" value={newPassword} onChange={e=>setNewPassword(e.target.value)} placeholder="Digite a nova senha"/></label><label>Confirmar nova senha<input type="password" autoComplete="new-password" value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)} placeholder="Repita a nova senha"/></label><button className="primary-button" disabled={busy||!currentPassword||newPassword.length<8||!confirmPassword} onClick={()=>void submit()}>{busy?'Salvando...':'Alterar senha'}</button><button className="secondary-button" disabled={busy} onClick={()=>{setRecoveryMode(true);setError('');}}>Esqueci minha senha</button></>}
 {error&&<p className="error-text" role="alert">{error}</p>}</div>
 {authenticated&&<div className="settings-card"><div className="settings-icon"><ShieldCheck/></div><h3>Serviços de recuperação de senha</h3><p>O administrador pode configurar os dois serviços. As chaves secretas nunca são devolvidas à interface após o salvamento.</p>
 <h4>Resend</h4><p>{resendConfigured?'Configurado':'Não configurado'}</p><label>Resend API Key<input type="password" autoComplete="new-password" value={resendApiKey} onChange={e=>setResendApiKey(e.target.value)} placeholder={resendConfigured?'Chave salva · preencha somente para substituir':'re_...'}/></label><label>Remetente Resend<input value={resendFrom} onChange={e=>setResendFrom(e.target.value)} placeholder="Multi-AI film audio visual studio <no-reply@seudominio.com>"/></label>
 <h4>SMTP</h4><p>{smtpConfigured?'Configurado':'Não configurado'}</p><label>Servidor SMTP<input value={smtpHost} onChange={e=>setSmtpHost(e.target.value)} placeholder="smtp.seuprovedor.com"/></label><label>Porta SMTP<input type="number" min="1" max="65535" value={smtpPort} onChange={e=>setSmtpPort(e.target.value)}/></label><label><input type="checkbox" checked={smtpSecure} onChange={e=>setSmtpSecure(e.target.checked)}/> TLS implícito (normalmente porta 465)</label><label>Usuário SMTP<input value={smtpUser} onChange={e=>setSmtpUser(e.target.value)} placeholder="usuario@seudominio.com"/></label><label>Senha SMTP<input type="password" autoComplete="new-password" value={smtpPassword} onChange={e=>setSmtpPassword(e.target.value)} placeholder={smtpConfigured?'Senha salva · preencha somente para substituir':'Senha ou senha de aplicativo'}/></label><label>Remetente SMTP<input value={smtpFrom} onChange={e=>setSmtpFrom(e.target.value)} placeholder="Multi-AI film audio visual studio <no-reply@seudominio.com>"/></label>
 <h4>Destinatário de recuperação</h4><label>E-mail que receberá os links<input type="email" value={recoveryEmail} onChange={e=>setRecoveryEmail(e.target.value)} placeholder="administrador@seudominio.com"/></label><button className="primary-button" disabled={busy||!recoveryEmail.trim()} onClick={()=>void saveRecoveryConfig()}>{busy?'Salvando...':'Salvar serviços de recuperação'}</button>
 </div>}
 </section>;
}
function GoogleOAuthSettings({onNotice}:{onNotice:(message:string)=>void}) {
 const [clientId,setClientId]=useState('');
 const [clientSecret,setClientSecret]=useState('');
 const [allowedEmail,setAllowedEmail]=useState('');
 const [adminEmails,setAdminEmails]=useState<string[]>(['liclopes@gmail.com']);
 const [configured,setConfigured]=useState(false);
 const [authenticated,setAuthenticated]=useState(false);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 useEffect(()=>{let active=true;const readJson=async(response:Response,label:string)=>{const raw=await response.text();let data:{configured?:boolean;clientId?:string;allowedEmail?:string;adminEmails?:string[];error?:string}={};if(raw.trim()){try{data=JSON.parse(raw);}catch{throw new Error(label+': o backend retornou uma resposta inválida (HTTP '+response.status+').');}}else if(!response.ok){throw new Error(label+': o backend respondeu sem conteúdo (HTTP '+response.status+'). Verifique se npm run server está ativo e atualizado.');}else{throw new Error(label+': o backend respondeu sem JSON. Verifique se npm run server está ativo na porta 8787.');}if(!response.ok)throw new Error(data.error||label+': falha HTTP '+response.status+'.');return data;};const refresh=async()=>{try{const [session,status]=await Promise.all([fetch('/api/session',{credentials:'same-origin'}),fetch('/api/auth/google/status',{credentials:'same-origin'})]);const data=await readJson(status,'Verificação do login Google');if(!active)return;setAuthenticated(session.ok);setConfigured(Boolean(data.configured));setAdminEmails(Array.isArray(data.adminEmails)?data.adminEmails:[]);if(session.ok){const saved=await fetch('/api/auth/google/config',{credentials:'same-origin'});const config=await readJson(saved,'Leitura das configurações Google');if(!active)return;setAdminEmails(Array.isArray(config.adminEmails)?config.adminEmails:[]);if(data.configured){setClientId(config.clientId||'');setAllowedEmail(config.allowedEmail||'');}}setError('');}catch(e){if(active)setError(e instanceof Error?e.message:String(e));}};void refresh();window.addEventListener('multiai-session-updated',refresh);return()=>{active=false;window.removeEventListener('multiai-session-updated',refresh);};},[]);
 const save=async()=>{setError('');setBusy(true);try{const response=await fetch('/api/auth/google/config',{method:'PUT',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({clientId,clientSecret,allowedEmail})});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'Não foi possível salvar as credenciais Google.');setConfigured(true);setClientSecret('');onNotice('Login Google configurado com armazenamento criptografado.');}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}};
 const login=async()=>{setError('');setBusy(true);try{const response=await fetch('/api/auth/google/start',{credentials:'same-origin'});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'Não foi possível iniciar o login Google.');window.location.assign(data.url);}catch(e){setError(e instanceof Error?e.message:String(e));setBusy(false);}};
 const remove=async()=>{setError('');setBusy(true);try{const response=await fetch('/api/auth/google/config',{method:'DELETE',credentials:'same-origin'});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'Não foi possível remover a configuração Google.');setConfigured(false);setClientId('');setClientSecret('');onNotice('Login Google desativado.');}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}};
 return <section className="section-block"><div className="section-heading"><div><h2>Autenticação Google</h2><p>Cadastro e login com Google OAuth 2.0.</p></div></div><div className="settings-card"><div className="settings-icon"><ShieldCheck/></div><h3>Conta Google</h3><p>As credenciais OAuth são criptografadas no cofre do backend. Configure o Client ID e o Client Secret no Google Cloud Console.</p>{authenticated?<><label>Google OAuth Client ID<input value={clientId} onChange={e=>setClientId(e.target.value)} placeholder="...apps.googleusercontent.com"/></label><label>Google OAuth Client Secret<input type="password" autoComplete="new-password" value={clientSecret} onChange={e=>setClientSecret(e.target.value)} placeholder={configured?'Informe para substituir o segredo salvo':'Cole o Client Secret'}/></label><label>E-mail Google autorizado<input type="email" autoComplete="email" value={allowedEmail} onChange={e=>setAllowedEmail(e.target.value)} placeholder="seu-email@gmail.com"/></label><p><strong>URI de redirecionamento autorizada:</strong><br/><code>http://localhost:3000/api/auth/google/callback</code></p><p><strong>Administradores autorizados pelo backend:</strong> {adminEmails.length?adminEmails.join(', '):'Nenhum e-mail adicional configurado.'} <small>Lista definida em MULTIAI_ADMIN_EMAILS no arquivo .env. Somente contas Google verificadas podem entrar.</small></p><button className="primary-button" disabled={busy||!clientId.trim()||clientSecret.trim().length<8||!allowedEmail.includes('@')} onClick={()=>void save()}>{busy?'Salvando...':'Salvar credenciais Google'}</button>{configured&&<button className="secondary-button" disabled={busy} onClick={()=>void remove()}>Remover configuração</button>}</>:<p>Entre com a senha de acesso ou use o botão Google quando a integração estiver configurada. A configuração das credenciais exige uma sessão autenticada.</p>}{configured&&<p>Login Google configurado. Você também pode autenticar-se abaixo.</p>}<button className="secondary-button" disabled={busy||!configured} onClick={()=>void login()}>Continuar com Google</button>{error&&<p className="error-text" role="alert">{error}</p>}</div></section>;
}
function ProviderConfigModal({providerId,onClose,onNotice}:{providerId:string;onClose:()=>void;onNotice:(message:string)=>void}){
 const provider:ProviderDefinition=providers.find(p=>p.id===providerId)||{id:providerId,name:providerId,category:'Vídeo',capabilities:[],connection:'planned'};
 const [apiKey,setApiKey]=useState('');const [accessKey,setAccessKey]=useState('');const [secretKey,setSecretKey]=useState('');const [klingMode,setKlingMode]=useState<'api-key'|'kling-ak-sk'>('api-key');const [serviceAccountJson,setServiceAccountJson]=useState('');const [googleLocation,setGoogleLocation]=useState('us-central1');
 const [baseUrl,setBaseUrl]=useState('');const [model,setModel]=useState('');const [configured,setConfigured]=useState(false);const [busy,setBusy]=useState(false);const [error,setError]=useState('');const [serverPassword,setServerPassword]=useState('');const [webAuthenticated,setWebAuthenticated]=useState(false);
 const credentialReady=providerId==='openai-compatible'?Boolean(baseUrl.trim()):providerId==='kling'&&!isDesktopNative()?(klingMode==='api-key'?Boolean(apiKey.trim()):Boolean(accessKey.trim()&&secretKey.trim())):providerId==='veo'&&!isDesktopNative()?Boolean(serviceAccountJson.trim()):Boolean(apiKey.trim());
 useEffect(()=>{try{const saved=JSON.parse(localStorage.getItem('multiai-provider-'+providerId)||'{}');setBaseUrl(saved.baseUrl||'');setModel(saved.model||'');}catch{};if(isDesktopNative()){void invokeDesktop<boolean>('get_api_key_status',{providerId}).then(setConfigured).catch(()=>setConfigured(false));}else{void fetch('/api/session',{credentials:'same-origin'}).then(r=>{setWebAuthenticated(r.ok);return r.ok?fetch('/api/provider-credentials/'+providerId,{credentials:'same-origin'}):null;}).then(r=>r?.ok?r.json():null).then(v=>{if(v){setConfigured(Boolean(v.configured));if(v.baseUrl)setBaseUrl(v.baseUrl);if(v.model)setModel(v.model);}}).catch(()=>{setWebAuthenticated(false);setConfigured(false);});}},[providerId]);
 const save=async()=>{setError('');if(!credentialReady){setError(providerId==='openai-compatible'?'Informe a Base URL do endpoint OpenAI-compatible.':providerId==='veo'?'Cole o JSON completo da conta de serviço Google.':providerId==='kling'&&klingMode==='kling-ak-sk'?'Informe Access Key e Secret Key da Kling.':'Informe a credencial do provedor.');return;}setBusy(true);try{if(isDesktopNative()){if(providerId==='veo'||providerId==='kling')throw new Error('Esta credencial específica está disponível no backend Node.js da versão web. O cofre Tauri ainda não implementa esse formato.');await invokeDesktop('save_provider_config',{providerId,apiKey:providerId==='openai-compatible'?(apiKey.trim()||'__NO_AUTH__'):apiKey.trim(),baseUrl:providerId==='kling'||providerId==='veo'?'':baseUrl.trim(),model:model.trim()});}else{if(!webAuthenticated){if(!serverPassword)throw new Error('Informe a senha de acesso ao backend para autenticar esta sessão.');const login=await fetch('/api/session',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({password:serverPassword})});const loginData=await login.json().catch(()=>({}));if(!login.ok)throw new Error(loginData.error||'Não foi possível autenticar no backend.');setWebAuthenticated(true);setServerPassword('');}
 const payload=providerId==='openai-compatible'?{baseUrl:baseUrl.trim(),apiKey:apiKey.trim(),model:model.trim()}:providerId==='kling'?(klingMode==='api-key'?{kind:'api-key',apiKey:apiKey.trim()}:{kind:'kling-ak-sk',accessKey:accessKey.trim(),secretKey:secretKey.trim()}):providerId==='veo'?{serviceAccount:serviceAccountJson,location:googleLocation}:{apiKey:apiKey.trim(),baseUrl:providerId==='kling'||providerId==='veo'?'':baseUrl.trim(),model:model.trim()};
 const response=await fetch('/api/provider-credentials/'+providerId,{method:'PUT',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify(payload)});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'Falha ao salvar credencial no backend.');}
 localStorage.setItem('multiai-provider-'+providerId,JSON.stringify({baseUrl:baseUrl.trim(),model:model.trim()}));setApiKey('');setAccessKey('');setSecretKey('');setServiceAccountJson('');setConfigured(true);onNotice('Credencial de '+provider.name+' salva '+(isDesktopNative()?'no cofre do sistema operacional.':'no cofre criptografado do servidor.'));}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}};
 const remove=async()=>{setBusy(true);setError('');try{if(isDesktopNative()){await invokeDesktop('remove_api_key',{providerId});}else{const response=await fetch('/api/provider-credentials/'+providerId,{method:'DELETE',credentials:'same-origin'});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'Falha ao remover credencial do backend.');}setConfigured(false);onNotice('Credencial removida do cofre seguro.');}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}};
 return <div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}><div className="modal credential-modal"><div className="modal-head"><div><span className="eyebrow">CREDENCIAIS DO PROVEDOR</span><h2>{provider.name}</h2></div><button className="icon-button" onClick={onClose}><X size={18}/></button></div>
 {providerId==='kling'||providerId==='veo'?<div className="chat-disclaimer">Endpoint oficial gerenciado automaticamente pelo adaptador deste provedor.</div>:<label>Endpoint / Base URL {providerId==='openai-compatible'?'(obrigatório)':'(opcional)'}<input value={baseUrl} onChange={e=>setBaseUrl(e.target.value)} placeholder={providerId==='openai-compatible'?'https://api.exemplo.com/v1 ou http://127.0.0.1:11434':'https://api.exemplo.com/v1'}/></label>}<label>Modelo / Deployment (opcional){provider.models?.length?<select value={model} onChange={e=>setModel(e.target.value)}><option value="">Selecione um modelo</option>{provider.models.map((m:string)=><option key={m} value={m}>{m}</option>)}</select>:<input value={model} onChange={e=>setModel(e.target.value)} placeholder="ID do modelo no provedor"/>}</label>{provider.credentialHelp&&<div className="chat-disclaimer"><strong>Como obter a credencial:</strong> {provider.credentialHelp} {provider.docsUrl&&<a href={provider.docsUrl} target="_blank" rel="noreferrer">Abrir documentação oficial</a>}</div>}
 {!isDesktopNative()&&providerId==='kling'&&<><label>Tipo de autenticação Kling<select value={klingMode} onChange={e=>setKlingMode(e.target.value as 'api-key'|'kling-ak-sk')}><option value="api-key">API Key (atual)</option><option value="kling-ak-sk">Access Key + Secret Key (legada)</option></select></label>{klingMode==='api-key'?<label>API Key Kling<input type="password" autoComplete="new-password" value={apiKey} onChange={e=>setApiKey(e.target.value)} placeholder="Cole sua API Key Kling"/></label>:<><label>Access Key<input type="password" autoComplete="off" value={accessKey} onChange={e=>setAccessKey(e.target.value)} placeholder="Access Key"/></label><label>Secret Key<input type="password" autoComplete="new-password" value={secretKey} onChange={e=>setSecretKey(e.target.value)} placeholder="Secret Key"/></label></>}</>}
 {!isDesktopNative()&&providerId==='veo'&&<><label>JSON da conta de serviço Google<textarea rows={7} value={serviceAccountJson} onChange={e=>setServiceAccountJson(e.target.value)} placeholder='Cole o conteúdo integral do arquivo JSON da Service Account'/></label><label>Região do Vertex AI<input value={googleLocation} onChange={e=>setGoogleLocation(e.target.value)} placeholder="us-central1"/></label><p className="chat-disclaimer">O backend valida o JSON, assina uma assertion JWT RS256 e troca por um access token OAuth de curta duração. O token é mantido apenas em memória no servidor; a chave privada fica criptografada no cofre.</p></>}
 {(providerId!=='kling'&&providerId!=='veo'||isDesktopNative())&&<label>{providerId==='openai-compatible'?'API Key (opcional para endpoint local)':'API Key'}<input type="password" autoComplete="new-password" value={apiKey} onChange={e=>setApiKey(e.target.value)} placeholder={providerId==='openai-compatible'?'Deixe vazio para endpoint local sem autenticação':configured?'Credencial já cadastrada · digite para substituir':'Cole sua chave de API'}/></label>}
 {!isDesktopNative()&&!webAuthenticated&&<label>Senha de acesso ao backend<input type="password" autoComplete="current-password" value={serverPassword} onChange={e=>setServerPassword(e.target.value)} placeholder="Senha configurada no servidor"/></label>}
 <div className="credential-status"><ShieldCheck size={16}/>{configured?'Existe uma credencial salva no cofre seguro.':'Nenhuma credencial salva.'}</div>{error&&<p className="inline-error">{error}</p>}
 <p className="chat-disclaimer">{isDesktopNative()?'No desktop, as credenciais compatíveis são guardadas pelo cofre do sistema operacional.':'Na versão web, as credenciais são enviadas ao backend autenticado e armazenadas criptografadas no servidor; nunca são persistidas no navegador.'} Modelo e Base URL são persistidos junto à credencial no cofre criptografado do backend (na Web). Para provedores com host oficial fixo, a Base URL pode alterar somente o caminho-base; o domínio é validado pelo servidor. OpenAI-compatible aceita HTTPS e HTTP somente em localhost. No Tauri, a chave fica no cofre do sistema operacional.</p>
 <div className="modal-actions">{configured&&<button className="secondary-button" disabled={busy} onClick={()=>void remove()}>Remover credencial</button>}<button className="secondary-button" onClick={onClose}>Fechar</button><button className="primary-button" disabled={busy||!credentialReady} onClick={()=>void save()}>{busy?'Salvando…':'Salvar credencial'}</button></div></div></div>;
}
function LocalModelManager({onNotice}:{onNotice:(message:string)=>void}){
 const [busy,setBusy]=useState('');const [result,setResult]=useState('');const [customRepo,setCustomRepo]=useState('');
 const [repoSizes,setRepoSizes]=useState<Record<string,{available?:boolean;totalBytes?:number;weightsBytes?:number;files?:number;weightsFiles?:number;error?:string}>>({});
 const [customSize,setCustomSize]=useState<{available?:boolean;totalBytes?:number;weightsBytes?:number;files?:number;weightsFiles?:number;error?:string}|null>(null);
 const formatBytes=(bytes?:number)=>{const n=Number(bytes||0);if(!Number.isFinite(n)||n<=0)return '0 MiB';if(n>=1024**3)return (n/1024**3).toFixed(2).replace('.',',')+' GiB';if(n>=1024**2)return (n/1024**2).toFixed(1).replace('.',',')+' MiB';return Math.round(n/1024).toLocaleString('pt-BR')+' KiB';};
 useEffect(()=>{
  let alive=true;
  let index=0;
  const runWorker=async()=>{
   while(alive&&index<LOCAL_MODELS.length){
    const model=LOCAL_MODELS[index++];
    try{
     const response=await fetch('/api/local/models/size?repo='+encodeURIComponent(model.repo),{credentials:'same-origin'});
     const data=await response.json().catch(()=>null);
     if(!alive)return;
     if(response.ok&&data){setRepoSizes(prev=>({...prev,[model.repo]:data}));}
     else{setRepoSizes(prev=>({...prev,[model.repo]:{available:false,error:data?.error||'Indisponível'}}));}
    }catch{
     if(alive)setRepoSizes(prev=>({...prev,[model.repo]:{available:false,error:'Indisponível'}}));
    }
   }
  };
  void Promise.all([runWorker(),runWorker(),runWorker()]);
  return()=>{alive=false;};
 },[]);
 const inspectCustomSize=async()=>{
  const repo=customRepo.trim();
  if(!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)){setCustomSize({available:false,error:'Informe no formato organização/modelo.'});return;}
  setBusy('size');setCustomSize(null);
  try{
   const response=await fetch('/api/local/models/size?repo='+encodeURIComponent(repo),{credentials:'same-origin'});
   const data=await response.json().catch(()=>({}));
   if(!response.ok)throw new Error(data.error||'Não foi possível consultar o tamanho.');
   setCustomSize(data);
  }catch(e){setCustomSize({available:false,error:e instanceof Error?e.message:String(e)});}finally{setBusy('');}
 };
 const download=async(model:{id:string;name:string;repo:string})=>{if(!isDesktopNative()){onNotice('O download direto de modelos exige o aplicativo desktop Tauri.');return;}setBusy(model.id);setResult('');try{const path=await invokeDesktop<string>('download_hf_model',{modelId:model.id});setResult(model.name+' baixado em '+path);onNotice(model.name+' baixado para o desktop.');}catch(e){setResult(String(e));}finally{setBusy('');}};
 const downloadCustom=async()=>{const repo=customRepo.trim();if(!repo.includes('/')||repo.length>180){setResult('Informe o ID no formato organização/modelo.');return;}if(!isDesktopNative()){onNotice('O download direto exige o aplicativo desktop Tauri.');return;}setBusy('custom');setResult('');try{const path=await invokeDesktop<string>('download_hf_model',{modelId:'custom:'+repo});setResult(repo+' baixado em '+path);onNotice('Repositório '+repo+' baixado.');}catch(e){setResult(String(e));}finally{setBusy('');}};
 return <section className="section-block local-model-section"><div className="section-heading"><div><h2><Cpu size={17}/> Modelos locais · Hugging Face</h2><p>Baixe checkpoints para o computador desktop. A execução exige runtime compatível, drivers e hardware suficientes.</p></div><span className="planned-pill">Desktop Tauri</span></div><div className="local-model-grid">{LOCAL_MODELS.map(m=>{const size=repoSizes[m.repo];return <article className="local-model-card" key={m.id}><div className="local-model-top"><div className="provider-icon"><Download size={18}/></div><a href={m.url} target="_blank" rel="noreferrer" className="model-external" title="Abrir Hugging Face"><ExternalLink size={14}/></a></div><strong>{m.name}</strong><small>{m.kind}</small><code>{m.repo}</code><small>{size?.available?('Download total: '+formatBytes(size.totalBytes)+(size.weightsBytes?' · Pesos: '+formatBytes(size.weightsBytes):'')+(size.files?' · '+size.files+' arq.':'')):size?'Tamanho oficial indisponível':'Consultando tamanho oficial…'}</small><p>{m.detail}</p><button className="secondary-button" disabled={!!busy} onClick={()=>void download(m)}>{busy===m.id?<><LoaderCircle size={14} className="spin"/> Baixando…</>:<><Download size={14}/> Baixar para desktop</>}</button></article>;})}</div>{result&&<div className="model-result">{result}</div>}<div className="local-tools"><div><strong>OA Prime v2.2 Flash · Bucket</strong><p>Recurso Hugging Face Buckets, não repositório padrão de pesos. Acesso e transferência devem ser feitos pela ferramenta de buckets.</p><a href="https://huggingface.co/buckets/Drtamar/oa-prime-v2.2-flash-10-bucket" target="_blank" rel="noreferrer">Abrir bucket <ExternalLink size={12}/></a></div><div><strong>LLaVA OneVision · Streaming Data</strong><p>Dataset de dados para treinamento/avaliação, não checkpoint de geração. Não é adicionado ao download de modelos.</p><a href="https://huggingface.co/datasets/mvp-lab/LLaVA-OneVision-2.5-Streaming-Data" target="_blank" rel="noreferrer">Abrir dataset <ExternalLink size={12}/></a></div><div><strong>FramePack</strong><p>Aplicativo open-source para image-to-video; instalação e pesos seguem o repositório oficial.</p><a href="https://github.com/lllyasviel/FramePack" target="_blank" rel="noreferrer">Repositório oficial <ExternalLink size={12}/></a></div><div><strong>Pinokio</strong><p>Launcher para instalar e administrar aplicativos de IA locais; não é um checkpoint de modelo.</p><a href="https://pinokio.work/" target="_blank" rel="noreferrer">Site oficial <ExternalLink size={12}/></a></div><div><strong>GGUF</strong><p>Formato de quantização/empacotamento de modelos, não um modelo independente. Selecione um repositório GGUF específico.</p><a href="https://huggingface.co/models?search=GGUF%20video" target="_blank" rel="noreferrer">Explorar GGUF no Hugging Face <ExternalLink size={12}/></a></div></div><div className="custom-model-download"><strong>Outro repositório Hugging Face / GGUF</strong><p>GGUF é um formato; informe o ID exato do repositório que contém os arquivos desejados.</p><div><input value={customRepo} onChange={e=>setCustomRepo(e.target.value)} placeholder="organização/nome-do-modelo"/><button className="secondary-button" disabled={!!busy||!customRepo.trim()} onClick={()=>void inspectCustomSize()}>{busy==='size'?<><LoaderCircle size={14} className="spin"/> Consultando…</>:'Consultar tamanho real'}</button><button className="secondary-button" disabled={!!busy||!customRepo.trim()} onClick={()=>void downloadCustom()}>{busy==='custom'?<><LoaderCircle size={14} className="spin"/> Baixando…</>:<><Download size={14}/> Baixar repositório</>}</button></div>{customSize&&<small>{customSize.available?('Download total: '+formatBytes(customSize.totalBytes)+(customSize.weightsBytes?' · Pesos: '+formatBytes(customSize.weightsBytes):'')+(customSize.files?' · '+customSize.files+' arq. ('+(customSize.weightsFiles||0)+' de pesos)':'')):(customSize.error||'Tamanho indisponível.')}</small>}</div><p className="chat-disclaimer">O download usa o comando oficial <code>hf download</code> instalado no desktop. Configure um token Hugging Face no provedor Hugging Face quando o repositório exigir autenticação. Downloads podem ocupar dezenas ou centenas de GB; o app não inicia geração local automaticamente.</p></section>;
}

function readImageFile(file:File):Promise<string>{return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>typeof reader.result==='string'?resolve(reader.result):reject(new Error('Formato de imagem inválido'));reader.onerror=()=>reject(reader.error);reader.readAsDataURL(file);});}
type ReferenceAnalysisProvider='openai'|'gemini'|'claude'|'openai-compatible'|'local-gguf'|'local-transformers';
function defaultReferenceAnalysisModel(providerId:ReferenceAnalysisProvider,ggufModels:Array<{id:string;loaded?:boolean}>,transformersModels:Array<{id:string;installed?:boolean}>){
 if(providerId==='openai')return 'gpt-4o-mini';
 if(providerId==='gemini')return 'gemini-3.5-flash-lite';
 if(providerId==='claude')return 'claude-3-5-haiku-latest';
 if(providerId==='openai-compatible'){try{return JSON.parse(localStorage.getItem('multiai-provider-openai-compatible')||'{}').model||'gpt-4o-mini';}catch{return 'gpt-4o-mini';}}
 if(providerId==='local-gguf')return ggufModels.find(m=>m.loaded)?.id||ggufModels[0]?.id||'';
 return transformersModels.find(m=>m.installed)?.id||'';
}
function ProjectReferencePanel({project,onUpload,onRemove,onConfirmAnalysis,onNotice,localGgufModels,localTransformersModels}:{
 project:Project;
 onUpload:(file:File)=>void;
 onRemove?:()=>void;
 onConfirmAnalysis:(analysis:string,providerId:string,model:string)=>Promise<void>;
 onNotice:(message:string)=>void;
 localGgufModels:Array<{id:string;name:string;quantization?:string|null;loaded?:boolean}>;
 localTransformersModels:Array<{id:string;name:string;modelType?:string|null;installed?:boolean}>;
}){
 const availableProviders=useMemo<Array<{id:ReferenceAnalysisProvider;label:string}>>(()=>{
  const list:Array<{id:ReferenceAnalysisProvider;label:string}>=[];
  if(isProviderEnabled('openai'))list.push({id:'openai',label:'OpenAI'});
  if(isProviderEnabled('gemini'))list.push({id:'gemini',label:'Gemini'});
  if(isProviderEnabled('claude'))list.push({id:'claude',label:'Claude'});
  if(isProviderEnabled('openai-compatible'))list.push({id:'openai-compatible',label:'OpenAI-compatible'});
  if(!isDesktopNative()&&localGgufModels.length>0)list.push({id:'local-gguf',label:'Local · GGUF'});
  if(!isDesktopNative()&&localTransformersModels.some(m=>m.installed))list.push({id:'local-transformers',label:'Local · Transformers'});
  return list;
 },[localGgufModels,localTransformersModels]);
 const [providerId,setProviderId]=useState<ReferenceAnalysisProvider>(()=>(availableProviders[0]?.id||'gemini'));
 const [model,setModel]=useState(()=>defaultReferenceAnalysisModel(availableProviders[0]?.id||'gemini',localGgufModels,localTransformersModels));
 const [draftText,setDraftText]=useState(project.referenceImageAnalysis||'');
 const [draftMeta,setDraftMeta]=useState<{providerId:string;model:string;source:'ai'|'saved'}>({
  providerId:project.referenceImageAnalysisProvider||'',
  model:project.referenceImageAnalysisModel||'',
  source:'saved',
 });
 const [analyzing,setAnalyzing]=useState(false);
 const [saving,setSaving]=useState(false);
 const [error,setError]=useState('');
 useEffect(()=>{
  setDraftText(project.referenceImageAnalysis||'');
  setDraftMeta({
   providerId:project.referenceImageAnalysisProvider||'',
   model:project.referenceImageAnalysisModel||'',
   source:'saved',
  });
  setError('');
 },[project.id,project.referenceImage,project.referenceImageAnalysis,project.referenceImageAnalysisProvider,project.referenceImageAnalysisModel]);
 useEffect(()=>{
  if(availableProviders.length&&!availableProviders.some(p=>p.id===providerId)){
   const next=availableProviders[0].id;
   setProviderId(next);
   setModel(defaultReferenceAnalysisModel(next,localGgufModels,localTransformersModels));
  }
 },[availableProviders,providerId,localGgufModels,localTransformersModels]);
 const savedText=project.referenceImageAnalysis||'';
 const hasAnalysisArea=Boolean(project.referenceImage&&(draftText||savedText||analyzing||error));
 const isDirty=draftText.trim()!==savedText.trim();
 const isConfirmed=!isDirty&&Boolean(savedText.trim());
 const analyze=async()=>{
  if(!project.referenceImage||analyzing)return;
  if(!availableProviders.some(p=>p.id===providerId)){
   setError('Ative um provedor com suporte a visão em "Provedores de IA" para analisar a imagem.');
   return;
  }
  const chosenModel=model.trim()||defaultReferenceAnalysisModel(providerId,localGgufModels,localTransformersModels);
  if(!chosenModel){
   setError('Informe ou selecione um modelo de visão válido.');
   return;
  }
  setAnalyzing(true);
  setError('');
  try{
   let text='';
   if(isDesktopNative()){
    if(providerId==='local-gguf'||providerId==='local-transformers'){
     throw new Error('Modelos locais de visão estão disponíveis apenas no backend Node da versão Web.');
    }
    const match=project.referenceImage.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if(!match)throw new Error('Imagem de referência inválida para análise.');
    const mimeType=match[1]==='image/jpg'?'image/jpeg':match[1];
    const base64=match[2].replace(/\s+/g,'');
    const system='Você é um diretor de fotografia e supervisor de continuidade audiovisual. Analise objetivamente a imagem de referência do projeto. Descreva somente o que está visível em português, organizado em tópicos curtos: Estilo visual, Cenário e ambiente, Iluminação e atmosfera, Paleta de cores, Composição e Elementos para continuidade.';
    const userPrompt=`Projeto: ${project.title}\nAnalise esta imagem de referência do projeto para orientar estilo visual, cenários, iluminação e continuidade.`;
    let baseUrl='',endpoint='',authMode='bearer',body:any;
    if(providerId==='openai'||providerId==='openai-compatible'){
     const compat=providerId==='openai-compatible'?JSON.parse(localStorage.getItem('multiai-provider-openai-compatible')||'{}'):{};
     baseUrl=providerId==='openai'?'https://api.openai.com':String(compat.baseUrl||'');
     endpoint='/v1/chat/completions';authMode='bearer';
     body={model:chosenModel,temperature:0.2,max_tokens:1200,messages:[{role:'system',content:system},{role:'user',content:[{type:'text',text:userPrompt},{type:'image_url',image_url:{url:project.referenceImage,detail:'high'}}]}]};
    }else if(providerId==='claude'){
     baseUrl='https://api.anthropic.com';endpoint='/v1/messages';authMode='x-api-key';
     body={model:chosenModel,max_tokens:1200,system,messages:[{role:'user',content:[{type:'text',text:userPrompt},{type:'image',source:{type:'base64',media_type:mimeType,data:base64}}]}]};
    }else{
     baseUrl='https://generativelanguage.googleapis.com';endpoint='/v1beta/models/'+encodeURIComponent(chosenModel)+':generateContent';authMode='x-goog-api-key';
     body={systemInstruction:{parts:[{text:system}]},contents:[{role:'user',parts:[{text:userPrompt},{inlineData:{mimeType,data:base64}}]}],generationConfig:{temperature:0.2,maxOutputTokens:1200}};
    }
    const native=await invokeDesktop<{status:number;ok:boolean;body:string}>('secure_provider_request',{providerId,baseUrl,endpoint,method:'POST',authMode,body});
    const parsed=JSON.parse(native.body||'{}');
    if(!native.ok)throw new Error(parsed.error?.message||parsed.message||('O provedor retornou HTTP '+native.status+'.'));
    if(providerId==='gemini')text=(parsed.candidates?.[0]?.content?.parts||[]).map((p:any)=>p?.text||'').join('\n').trim();
    else if(providerId==='claude')text=(parsed.content||[]).map((p:any)=>p?.text||'').join('\n').trim();
    else text=String(parsed.choices?.[0]?.message?.content||'').trim();
   }else{
    const response=await fetch('/api/project-data/reference-image/analyze',{
     method:'POST',
     credentials:'same-origin',
     headers:{'content-type':'application/json'},
     body:JSON.stringify({projectId:project.id,projectTitle:project.title,providerId,model:chosenModel,image:project.referenceImage}),
    });
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.error||'Falha ao analisar a imagem de referência com a IA.');
    text=String(data.analysis||'').trim();
   }
   if(!text)throw new Error('O modelo não retornou texto de análise para esta imagem.');
   setDraftText(text);
   setDraftMeta({providerId,model:chosenModel,source:'ai'});
   onNotice('Análise gerada pela IA. Revise o texto, faça ajustes se necessário e clique em "Confirmar análise".');
  }catch(e){
   const message=e instanceof Error?e.message:'Não foi possível analisar a imagem de referência.';
   setError(message);
   onNotice(message);
  }finally{
   setAnalyzing(false);
  }
 };
 const confirm=async()=>{
  if(!draftText.trim()||saving)return;
  setSaving(true);
  setError('');
  try{
   await onConfirmAnalysis(draftText,draftMeta.providerId||providerId,draftMeta.model||model);
  }finally{
   setSaving(false);
  }
 };
 const discard=()=>{
  setDraftText(savedText);
  setDraftMeta({providerId:project.referenceImageAnalysisProvider||'',model:project.referenceImageAnalysisModel||'',source:'saved'});
  setError('');
 };
 return <section className="project-reference-panel">
  <div className="project-reference-header">
   <div className="project-reference-preview">{project.referenceImage?<img src={project.referenceImage} alt="Referência visual do projeto"/>:<Images size={27}/>}</div>
   <div className="project-reference-copy">
    <strong>Imagem de referência do projeto</strong>
    <p>É permitida apenas 1 imagem de referência por projeto (estilo, cenário ou identidade visual). Ao enviar outra imagem, a atual é substituída automaticamente.</p>
    <div className="project-reference-actions">
     <label className="secondary-button upload-button">{project.referenceImage?'Substituir imagem':'Enviar imagem'}<input type="file" accept="image/*" onChange={e=>{const file=e.target.files?.[0];if(file)onUpload(file);e.currentTarget.value='';}}/></label>
     {project.referenceImage&&<button type="button" className="primary-button" disabled={analyzing||availableProviders.length===0} onClick={()=>void analyze()}>{analyzing?<><LoaderCircle size={14} className="spin"/> Analisando imagem…</>:<><Sparkles size={14}/> {savedText||draftText?'Reanalisar com IA':'Analisar imagem com IA'}</>}</button>}
     {project.referenceImage&&onRemove&&<button type="button" className="text-button" onClick={onRemove}>Remover imagem</button>}
    </div>
    {project.referenceImage&&<div className="project-reference-ai-controls">
     <label>Provedor de visão
      <select value={availableProviders.some(p=>p.id===providerId)?providerId:''} disabled={analyzing||availableProviders.length===0} onChange={e=>{const next=e.target.value as ReferenceAnalysisProvider;setProviderId(next);setModel(defaultReferenceAnalysisModel(next,localGgufModels,localTransformersModels));}}>
       {availableProviders.length===0?<option value="">Nenhum provedor ativo</option>:availableProviders.map(p=><option key={p.id} value={p.id}>{p.label}</option>)}
      </select>
     </label>
     {providerId==='local-gguf'?<label>Modelo GGUF
      <select value={model} disabled={analyzing} onChange={e=>setModel(e.target.value)}>{localGgufModels.map(m=><option key={m.id} value={m.id}>{m.name}{m.quantization?' · '+m.quantization:''}{m.loaded?' · carregado':''}</option>)}</select>
     </label>:providerId==='local-transformers'?<label>Modelo Transformers
      <select value={model} disabled={analyzing} onChange={e=>setModel(e.target.value)}>{localTransformersModels.filter(m=>m.installed).map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select>
     </label>:<label>Modelo
      <input value={model} disabled={analyzing} onChange={e=>setModel(e.target.value)} placeholder="ID do modelo com visão"/>
     </label>}
    </div>}
   </div>
  </div>
  {hasAnalysisArea&&<div className="project-reference-analysis">
   <div className="project-reference-analysis-head">
    <strong>Análise da imagem de referência (editável)</strong>
    <span className={isConfirmed?'project-reference-analysis-status confirmed':'project-reference-analysis-status'}>
     {analyzing?'Aguardando análise da IA…':isConfirmed?`Confirmada${project.referenceImageAnalysisUpdatedAt?' em '+new Date(project.referenceImageAnalysisUpdatedAt).toLocaleString('pt-BR'):''}${project.referenceImageAnalysisModel?' · '+project.referenceImageAnalysisModel:''}`:draftMeta.source==='ai'&&draftText?`Rascunho gerado por ${draftMeta.providerId} (${draftMeta.model}) — revise e confirme`:isDirty?'Alterações não confirmadas':'Revise e confirme'}
    </span>
   </div>
   {error&&<p className="project-reference-analysis-error" role="alert">{error}</p>}
   <textarea aria-label="Texto da análise da imagem de referência do projeto" rows={8} value={draftText} disabled={analyzing||saving} onChange={e=>setDraftText(e.target.value)} placeholder="A análise gerada pela IA aparecerá aqui. Você pode editar livremente antes de confirmar."/>
   <div className="project-reference-analysis-actions">
    <button type="button" className="primary-button" disabled={analyzing||saving||!draftText.trim()||!isDirty} onClick={()=>void confirm()}>{saving?<><LoaderCircle size={14} className="spin"/> Salvando…</>:savedText?'Confirmar alterações':'Confirmar análise'}</button>
    {(isDirty||(draftMeta.source==='ai'&&!savedText))&&<button type="button" className="secondary-button" disabled={analyzing||saving} onClick={discard}>{savedText?'Descartar alterações':'Limpar rascunho'}</button>}
   </div>
  </div>}
 </section>;
}
function CharacterViewer({character,videos,scenes,onClose,onSave}:{character:Character;videos:GeneratedVideo[];scenes:Scene[];onClose:()=>void;onSave:(patch:Partial<Character>)=>void}){
 const linkedVideos=videos.filter(v=>v.characterIds?.includes(character.id));
 const [editing,setEditing]=useState(false);
 const [appearance,setAppearance]=useState(character.appearance||character.visualIdentity||'');
 const [bodyDescription,setBodyDescription]=useState(character.bodyDescription||'');
 const [wardrobe,setWardrobe]=useState(character.wardrobe||'');
 const [personality,setPersonality]=useState(character.personality||'');
 const [behavior,setBehavior]=useState(character.behavior||'');
 const [continuityNotes,setContinuityNotes]=useState(character.continuityNotes||'');
 const save=()=>{onSave({appearance,bodyDescription,wardrobe,personality,behavior,continuityNotes,visualIdentity:[appearance,bodyDescription,wardrobe].filter(Boolean).join('; ')});setEditing(false);};
 return <div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}><div className="character-viewer"><div className="modal-head"><div><span className="eyebrow">MEMÓRIA E CONTINUIDADE DO PERSONAGEM</span><h2>{character.name}</h2></div><button className="icon-button" onClick={onClose}><X size={18}/></button></div><div className="character-viewer-stage">{character.referenceImage?<img src={character.referenceImage} alt={character.name}/>:<div className="character-no-image"><Users size={54}/><span>Sem imagem de referência</span></div>}</div>
 {editing?<div className="character-viewer-info"><strong>Revisão da ficha · nova versão { (character.visualVersion||1)+1 }</strong><p>Rosto, corpo e figurino definem a identidade visual a preservar. Registre mudanças narrativas em evolução, sem apagar o histórico anterior.</p><label>Rosto e aparência física<textarea rows={3} value={appearance} onChange={e=>setAppearance(e.target.value)}/></label><label>Corpo e proporções<textarea rows={3} value={bodyDescription} onChange={e=>setBodyDescription(e.target.value)}/></label><label>Figurino e acessórios<textarea rows={3} value={wardrobe} onChange={e=>setWardrobe(e.target.value)}/></label><label>Personalidade<textarea rows={3} value={personality} onChange={e=>setPersonality(e.target.value)}/></label><label>Comportamento e maneirismos<textarea rows={3} value={behavior} onChange={e=>setBehavior(e.target.value)}/></label><label>Evolução e continuidade<textarea rows={3} value={continuityNotes} onChange={e=>setContinuityNotes(e.target.value)}/></label><div className="modal-actions"><button className="secondary-button" onClick={()=>setEditing(false)}>Cancelar</button><button className="primary-button" onClick={save}>Salvar nova versão</button></div></div>:<><div className="character-viewer-info"><strong>Identidade visual · versão {character.visualVersion||1}</strong><p>{character.description||character.visualIdentity||'Nenhuma descrição cadastrada.'}</p><strong>Aparência e rosto</strong><p>{character.appearance||character.visualIdentity||'Não definido.'}</p><strong>Corpo e proporções</strong><p>{character.bodyDescription||'Não definido.'}</p><strong>Figurino</strong><p>{character.wardrobe||'Não definido.'}</p><strong>Personalidade</strong><p>{character.personality||'Não definida.'}</p><strong>Comportamento e maneirismos</strong><p>{character.behavior||'Não definido.'}</p><strong>Notas de continuidade e evolução</strong><p>{character.continuityNotes||character.evolution||'Sem evolução registrada.'}</p><strong>Continuidade em vídeos</strong><p>{linkedVideos.length?linkedVideos.map(v=>v.title).join(' · '):'Este personagem ainda não foi associado a vídeos.'}</p><strong>Cenas do projeto</strong><p>{scenes.filter(s=>s.characterIds.includes(character.id)).map(s=>s.title).join(' · ')||'Ainda não associado a cenas.'}</p></div><div className="modal-actions"><button className="secondary-button" onClick={onClose}>Fechar visualizador</button><button className="primary-button" onClick={()=>setEditing(true)}>Editar memória / evolução</button></div></>}
 </div></div>;
}
function SideButton({active,icon,label,onClick}:{active:boolean;icon:ReactNode;label:string;onClick:()=>void}){return <button type="button" className={active?'nav-item active':'nav-item'} aria-label={label} title={label} aria-current={active?'page':undefined} onClick={onClick}>{icon}<span>{label}</span></button>}
function Stat({label,value}:{label:string;value:number}){return <div className="stat-card"><span>{label}</span><strong>{String(value).padStart(2,'0')}</strong><small>neste estúdio</small></div>}
function PageTitle({title,subtitle,action}:{title:string;subtitle:string;action?:ReactNode}){return <div className="page-title"><div><h1>{title}</h1><p>{subtitle}</p></div>{action}</div>}
function Workflow({icon,title,text}:{icon:ReactNode;title:string;text:string}){return <div className="workflow-card"><div>{icon}</div><strong>{title}</strong><p>{text}</p></div>}
function Empty({title,description,action,onClick}:{title:string;description:string;action:string;onClick:()=>void}){return <div className="empty-state"><div className="empty-icon"><Clapperboard size={27}/></div><h3>{title}</h3><p>{description}</p><button className="primary-button" onClick={onClick}><Plus size={16}/>{action}</button></div>}
function ProjectCard({project,sceneCount,videoCount,onClick}:{project:Project;sceneCount:number;videoCount:number;onClick:()=>void}){return <button className="project-card" onClick={onClick}><div className="project-art"><Film size={27}/><span>{project.genre||'Produção cinematográfica'}</span><MoreHorizontal size={18}/></div><div className="project-card-body"><strong>{project.title}</strong><small>{sceneCount} cenas · {videoCount} vídeos</small></div></button>}
function SummaryPanel({title,detail,onClick}:{title:string;detail:string;onClick:()=>void}){return <button className="summary-panel" onClick={onClick}><strong>{title}</strong><span>{detail}</span><ChevronRight size={16}/></button>}
function Modal({kind,characters,scenes,onClose,onProject,onScene,onCharacter,onConversation,onVideo}:{kind:'project'|'scene'|'character'|'conversation'|'video';characters:Character[];scenes:Scene[];onClose:()=>void;onProject:(title:string,genre:string)=>void;onScene:(title:string,synopsis:string,characterIds:string[])=>void;onCharacter:(name:string,description:string,referenceImage?:string,identity?:{appearance:string;bodyDescription:string;wardrobe:string;personality:string;behavior:string;continuityNotes:string})=>void;onConversation:(title:string)=>void;onVideo:(title:string,sceneId:string,resolution:VideoResolution,quality:VideoQuality,durationSeconds:VideoDuration,variantsCount:VideoVariants,audioMode:'with-audio'|'no-audio',sourceImage?:string,characterIds?:string[],style?:VideoStyle,cameraStyle?:CameraStyle,lightingStyle?:LightingStyle,structuredPrompt?:string)=>void}){
 const [title,setTitle]=useState('');const [detail,setDetail]=useState('');const [appearance,setAppearance]=useState('');const [bodyDescription,setBodyDescription]=useState('');const [wardrobe,setWardrobe]=useState('');const [personality,setPersonality]=useState('');const [behavior,setBehavior]=useState('');const [continuityNotes,setContinuityNotes]=useState('');const [genre,setGenre]=useState('Drama');const [selected,setSelected]=useState<string[]>([]);const [sceneId,setSceneId]=useState('');const [resolution,setResolution]=useState<VideoResolution>('1080p');const [quality,setQuality]=useState<VideoQuality>('high');const [durationSeconds,setDurationSeconds]=useState<VideoDuration>(5);const [variantsCount,setVariantsCount]=useState<VideoVariants>(1);const [audioMode,setAudioMode]=useState<'with-audio'|'no-audio'>('with-audio');const [sourceImage,setSourceImage]=useState('');const [characterImage,setCharacterImage]=useState('');const [videoCharacters,setVideoCharacters]=useState<string[]>([]);const [videoStyle,setVideoStyle]=useState<VideoStyle>('cinematográfico');const [cameraStyle,setCameraStyle]=useState<CameraStyle>('');const [lightingStyle,setLightingStyle]=useState<LightingStyle>('');const [normalPrompt,setNormalPrompt]=useState('');const [structuredPrompt,setStructuredPrompt]=useState('');const [formError,setFormError]=useState('');
 const config={project:{heading:'Novo projeto de vídeo',label:'Nome do projeto',placeholder:'Ex.: A Última Guerra',submit:'Criar projeto'},scene:{heading:'Nova cena',label:'Nome da cena',placeholder:'Ex.: A chegada à cidade',submit:'Adicionar cena'},character:{heading:'Novo personagem',label:'Nome do personagem',placeholder:'Ex.: Maria — protagonista',submit:'Salvar personagem'},conversation:{heading:'Nova conversa do projeto',label:'Assunto da conversa',placeholder:'Ex.: Desenvolvimento do roteiro',submit:'Criar conversa'},video:{heading:'Configurar vídeo',label:'Nome desta versão',placeholder:'Ex.: Trailer cinematográfico — versão 1',submit:'Salvar configuração'}}[kind];
 const submit=()=>{setFormError('');if(!title.trim())return;if(kind==='video'&&structuredPrompt.trim()){try{const parsed=JSON.parse(structuredPrompt);if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw new Error('O prompt deve ser um objeto JSON.');}catch(e){setFormError('JSON inválido: '+String(e));return;}}if(kind==='project')onProject(title.trim(),genre);if(kind==='scene')onScene(title.trim(),detail.trim(),selected);if(kind==='character')onCharacter(title.trim(),detail.trim(),characterImage||undefined,{appearance:appearance.trim(),bodyDescription:bodyDescription.trim(),wardrobe:wardrobe.trim(),personality:personality.trim(),behavior:behavior.trim(),continuityNotes:continuityNotes.trim()});if(kind==='conversation')onConversation(title.trim());if(kind==='video')onVideo(title.trim(),sceneId,resolution,quality,durationSeconds,variantsCount,audioMode,sourceImage||undefined,videoCharacters,videoStyle,cameraStyle,lightingStyle,structuredPrompt||undefined);};
 return <div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}><div className="modal"><div className="modal-head"><h2>{config.heading}</h2><button className="icon-button" onClick={onClose}><X size={18}/></button></div><label>{config.label}<input autoFocus value={title} onChange={e=>setTitle(e.target.value)} placeholder={config.placeholder}/></label>
 {kind==='project'&&<label>Gênero<select value={genre} onChange={e=>setGenre(e.target.value)}>{['Drama','Ficção científica','Fantasia','Terror','Ação','Documentário','Comédia','Suspense'].map(x=><option key={x}>{x}</option>)}</select></label>}
 {kind==='character'&&<label>Imagem de referência do personagem<input type="file" accept="image/*" onChange={async e=>{const file=e.target.files?.[0];if(!file)return;if(!file.type.startsWith('image/')||file.size>8*1024*1024){e.target.value='';return;}try{setCharacterImage(await readImageFile(file));}catch{setCharacterImage('');}e.target.value='';}}/>{characterImage&&<img className="modal-image-preview" src={characterImage} alt="Prévia do personagem"/>}</label>}
 {kind==='video'&&<><section className="prompt-style-panel"><div className="prompt-style-heading"><strong>Direção visual do vídeo</strong><small>Essas opções serão incorporadas ao prompt estruturado salvo com o rascunho.</small></div><div className="prompt-style-grid"><label>Estilo visual<select value={videoStyle} onChange={e=>setVideoStyle(e.target.value as VideoStyle)}><option value="cinematográfico">Cinematográfico</option><option value="documentário">Documentário</option><option value="surrealista">Surrealista</option></select></label><label>Estilo de câmera (opcional)<select value={cameraStyle} onChange={e=>setCameraStyle(e.target.value as CameraStyle)}><option value="">Não especificado</option><option value="dolly">Dolly / travelling</option><option value="close-up">Close-up</option><option value="plano aberto">Plano aberto</option><option value="orbit">Orbit / órbita ao redor do sujeito</option></select></label><label>Atmosfera e iluminação (opcional)<select value={lightingStyle} onChange={e=>setLightingStyle(e.target.value as LightingStyle)}><option value="">Não especificada</option><option value="contraste">Alto contraste</option><option value="hora do dia">Luz natural conforme a hora do dia</option><option value="neon">Iluminação neon</option><option value="soft light">Soft light / luz difusa</option><option value="neon cyberpunk">Neon cyberpunk</option><option value="luz dourada baixa do amanhecer">Luz dourada baixa do amanhecer</option></select></label></div></section><label>Prompt em texto normal<textarea rows={4} value={normalPrompt} onChange={e=>setNormalPrompt(e.target.value)} placeholder="Descreva a cena em linguagem natural: local, personagem, ação, ambiente, câmera, sons..."/></label><div className="prompt-transform-actions"><button type="button" className="secondary-button" disabled={!normalPrompt.trim()} onClick={()=>setStructuredPrompt(JSON.stringify(transformFreeTextToStructuredPrompt(normalPrompt,{title,style:videoStyle,aspectRatio:'16:9',durationSeconds,cameraStyle,lightingStyle}),null,2))}>Transformar texto em JSON estruturado</button><button type="button" className="secondary-button" onClick={()=>setStructuredPrompt(JSON.stringify(buildStructuredVideoPrompt({title,style:videoStyle,aspectRatio:'16:9',durationSeconds,cameraStyle,lightingStyle,description:normalPrompt}),null,2))}>Gerar JSON pelas opções</button></div><label>Prompt estruturado (JSON)<textarea className="structured-prompt-editor" rows={12} value={structuredPrompt} onChange={e=>setStructuredPrompt(e.target.value)} placeholder="O JSON estruturado será exibido aqui. Você pode revisar antes de salvar."/></label><small className="prompt-json-help">O JSON é gerado localmente, sem chamar ou simular um modelo de IA. O conteúdo será validado antes de salvar.</small><PromptQualityPanel text={normalPrompt} json={structuredPrompt} characters={characters.filter(c=>videoCharacters.includes(c.id))} projectContext={JSON.stringify({projectTitle:title,visualStyle:videoStyle,cameraStyle,lightingStyle,durationSeconds,scene:scenes.find(s=>s.id===sceneId)?.synopsis||''})} onApplyText={setNormalPrompt} onApplyJson={setStructuredPrompt}/><label>Cena de origem (opcional)<select value={sceneId} onChange={e=>setSceneId(e.target.value)}><option value="">Vídeo independente do projeto</option>{scenes.map(s=><option key={s.id} value={s.id}>{s.title}</option>)}</select></label><label>Resolução<select value={resolution} onChange={e=>setResolution(e.target.value as typeof resolution)}><option value="240p">240p · Baixa resolução</option><option value="480p">480p · SD</option><option value="720p">720p · HD</option><option value="1080p">1080p · Full HD</option><option value="1440p">1440p · QHD / 2K</option><option value="4K">4K · Ultra HD</option></select></label><label>Qualidade<select value={quality} onChange={e=>setQuality(e.target.value as typeof quality)}><option value="low">Baixa</option><option value="standard">Padrão</option><option value="high">Alta</option><option value="ultra">Ultra</option></select></label><label>Duração do vídeo<select value={durationSeconds} onChange={e=>setDurationSeconds(Number(e.target.value) as VideoDuration)}><option value={5}>5 segundos</option><option value={10}>10 segundos</option><option value={15}>15 segundos</option><option value={30}>30 segundos</option></select></label><label>Áudio do vídeo<select value={audioMode} onChange={e=>setAudioMode(e.target.value as typeof audioMode)}><option value="with-audio">Gerar vídeo com áudio</option><option value="no-audio">Gerar vídeo sem áudio (mudo)</option></select><small>Esta preferência será enviada ao adaptador quando o provedor suportar controle de áudio.</small></label><label>Quantidade de vídeos simultâneos<select value={variantsCount} onChange={e=>setVariantsCount(Number(e.target.value) as VideoVariants)}><option value={1}>1 vídeo</option><option value={2}>2 vídeos</option><option value={3}>3 vídeos</option></select><small>O mesmo prompt e as mesmas referências serão usados em cada variante.</small></label><label className="video-source-upload">Imagem de origem (opcional · imagem para vídeo)<input type="file" accept="image/*" onChange={async e=>{const input=e.currentTarget;const file=input.files?.[0];input.value='';if(!file)return;if(!file.type.startsWith('image/')||file.size>8*1024*1024)return;try{setSourceImage(await readImageFile(file));}catch{setSourceImage('');}}}/>{sourceImage&&<><img className="modal-image-preview" src={sourceImage} alt="Imagem de origem para animar"/><button type="button" className="text-button" onClick={()=>setSourceImage('')}>Remover imagem</button></>}</label><div className="character-picker"><strong>Personagens que devem permanecer consistentes neste vídeo/episódio</strong>{characters.length?characters.map(c=><label key={c.id}><input type="checkbox" checked={videoCharacters.includes(c.id)} onChange={e=>setVideoCharacters(old=>e.target.checked?[...old,c.id]:old.filter(id=>id!==c.id))}/>{c.name}</label>):<small>Cadastre personagens no projeto para reutilizá-los em vários vídeos.</small>}</div><p className="chat-disclaimer">Configuração salva como rascunho. A animação da imagem e a geração simultânea das variantes só serão executadas após conectar um provedor que aceite imagem‑para‑vídeo, duração e múltiplas saídas.</p></>}
 {(kind==='scene'||kind==='character')&&<label>{kind==='scene'?'Resumo da cena':'Descrição geral do personagem'}<textarea value={detail} onChange={e=>setDetail(e.target.value)} placeholder="Descreva os detalhes..." rows={3}/></label>}
 {kind==='character'&&<section className="character-identity-editor"><strong>Memória permanente do personagem</strong><p>Separe os atributos para orientar a continuidade entre cenas, episódios e gerações.</p><label>Rosto e aparência física<textarea rows={2} value={appearance} onChange={e=>setAppearance(e.target.value)} placeholder="Traços faciais, cabelo, idade aparente, marcas e características imutáveis."/></label><label>Corpo e proporções<textarea rows={2} value={bodyDescription} onChange={e=>setBodyDescription(e.target.value)} placeholder="Altura relativa, silhueta, proporções, postura e características corporais."/></label><label>Figurino e acessórios<textarea rows={2} value={wardrobe} onChange={e=>setWardrobe(e.target.value)} placeholder="Peças, cores, materiais, acessórios e variações permitidas."/></label><label>Personalidade<textarea rows={2} value={personality} onChange={e=>setPersonality(e.target.value)} placeholder="Temperamento, motivações, valores, medos e objetivos."/></label><label>Comportamento e maneirismos<textarea rows={2} value={behavior} onChange={e=>setBehavior(e.target.value)} placeholder="Gestos, voz, expressões, ritmo de fala e modo de agir."/></label><label>Evolução e regras de continuidade<textarea rows={2} value={continuityNotes} onChange={e=>setContinuityNotes(e.target.value)} placeholder="O que pode mudar ao longo da história e o que deve permanecer invariável."/></label></section>}
 {kind==='scene'&&<div className="character-picker"><strong>Personagens desta cena</strong>{characters.length?characters.map(c=><label key={c.id}><input type="checkbox" checked={selected.includes(c.id)} onChange={e=>setSelected(old=>e.target.checked?[...old,c.id]:old.filter(id=>id!==c.id))}/>{c.name}</label>):<small>Cadastre personagens no projeto para associá-los às cenas.</small>}</div>}
 {formError&&<p className="error-text" role="alert">{formError}</p>}
 <div className="modal-actions"><button className="secondary-button" onClick={onClose}>Cancelar</button><button className="primary-button" disabled={!title.trim()} onClick={submit}>{config.submit}</button></div></div></div>;
}
