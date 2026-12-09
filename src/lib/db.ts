import Dexie, { type Table } from 'dexie';
import type { Character, Project, Scene, Conversation, ChatMessage, GeneratedVideo, ProjectProductionSettings } from './types';
type GeneratedAssetRecord={id:string;projectId:string;runId:string;sourceUrl:string;filename:string;mimeType:string;size?:number;blob?:Blob;videoId?:string;providerId?:'kling'|'veo';status?:'available'|'remote-only';googleDriveFileId?:string;createdAt:string;updatedAt?:string};
type ContextMemoryRecord={id:string;projectId:string;title:string;content:string;category:'personagem'|'cenário'|'continuidade'|'decisão'|'estilo'|'geral';priority:'high'|'normal';updatedAt:string};
type ComfyRunRecord={id:string;projectId?:string;sceneId?:string;characterId?:string;continuitySourceSceneId?:string;captureLastFrame?:boolean;lastFrameCaptured?:boolean;promptId:string;workflowName:string;status:'queued'|'running'|'completed'|'failed'|'cancelled';createdAt:string;updatedAt:string;outputs:string[];error?:string;workflowSnapshot?:string;promptText?:string;retryOf?:string};
type ComfySettingsRecord={id:'default';baseUrl:string;workflowName:string;workflowJson:string;promptNodeId:string;promptInput:string;negativeNodeId:string;negativeInput:string;widthNodeId:string;widthInput:string;heightNodeId:string;heightInput:string;framesNodeId:string;framesInput:string;seedNodeId:string;seedInput:string;imageNodeId:string;imageInput:string;characterImageNodeId:string;characterImageInput:string;continuityImageNodeId:string;continuityImageInput:string};

class FilmStudioDatabase extends Dexie {
  projects!:Table<Project,string>;
  scenes!:Table<Scene,string>;
  characters!:Table<Character,string>;
  conversations!:Table<Conversation,string>;
  messages!:Table<ChatMessage,string>;
  videos!:Table<GeneratedVideo,string>;
  productionSettings!:Table<ProjectProductionSettings,string>;
  comfyRuns!:Table<ComfyRunRecord,string>;
  comfySettings!:Table<ComfySettingsRecord,string>;
  contextMemories!:Table<ContextMemoryRecord,string>;
  generatedAssets!:Table<GeneratedAssetRecord,string>;
  projectEvents!:Table<{id:string;projectId:string;type:string;title:string;description?:string;entityId?:string;entityType?:string;createdAt:string;metadata?:Record<string,unknown>},string>;
  productionSequences!:Table<{id:string;projectId:string;title:string;clips:any[];createdAt:string;updatedAt:string},string>;
  constructor(){
    super('multiai-film-studio');
    this.version(1).stores({
      projects:'id, updatedAt',
      scenes:'id, projectId, status, createdAt',
      characters:'id, projectId, name'
    });
    this.version(2).stores({
      projects:'id, updatedAt',
      scenes:'id, projectId, status, createdAt',
      characters:'id, projectId, name',
      conversations:'id, projectId, updatedAt, createdAt',
      messages:'id, projectId, conversationId, role, createdAt',
      videos:'id, projectId, sceneId, status, createdAt'
    });
    this.version(3).stores({
      projects:'id, updatedAt',
      scenes:'id, projectId, status, createdAt',
      characters:'id, projectId, name',
      conversations:'id, projectId, updatedAt, createdAt',
      messages:'id, projectId, conversationId, role, createdAt',
      videos:'id, projectId, sceneId, status, createdAt',
      productionSettings:'projectId, mode, updatedAt'
    });
    this.version(4).stores({
      projects:'id, updatedAt', scenes:'id, projectId, status, createdAt', characters:'id, projectId, name',
      conversations:'id, projectId, updatedAt, createdAt', messages:'id, projectId, conversationId, role, createdAt',
      videos:'id, projectId, sceneId, status, createdAt', productionSettings:'projectId, mode, updatedAt'
    });
    this.version(5).stores({
      projects:'id, updatedAt', scenes:'id, projectId, status, createdAt', characters:'id, projectId, name',
      conversations:'id, projectId, updatedAt, createdAt', messages:'id, projectId, conversationId, role, createdAt',
      videos:'id, projectId, sceneId, status, createdAt', productionSettings:'projectId, mode, updatedAt',
      comfyRuns:'id, projectId, promptId, status, createdAt', comfySettings:'id'
    });
    this.version(6).stores({
      projects:'id, updatedAt', scenes:'id, projectId, status, createdAt', characters:'id, projectId, name',
      conversations:'id, projectId, updatedAt, createdAt', messages:'id, projectId, conversationId, role, createdAt',
      videos:'id, projectId, sceneId, status, createdAt', productionSettings:'projectId, mode, updatedAt',
      comfyRuns:'id, projectId, promptId, status, createdAt', comfySettings:'id', contextMemories:'id, projectId, category, priority, updatedAt'
    });
    this.version(7).stores({
      projects:'id, updatedAt', scenes:'id, projectId, status, createdAt', characters:'id, projectId, name',
      conversations:'id, projectId, updatedAt, createdAt', messages:'id, projectId, conversationId, role, createdAt',
      videos:'id, projectId, sceneId, status, createdAt', productionSettings:'projectId, mode, updatedAt',
      comfyRuns:'id, projectId, promptId, status, createdAt', comfySettings:'id', contextMemories:'id, projectId, category, priority, updatedAt',
      generatedAssets:'id, projectId, runId, createdAt'
    });
    this.version(8).stores({
      projects:'id, updatedAt', scenes:'id, projectId, status, createdAt', characters:'id, projectId, name',
      conversations:'id, projectId, updatedAt, createdAt', messages:'id, projectId, conversationId, role, createdAt',
      videos:'id, projectId, sceneId, status, createdAt', productionSettings:'projectId, mode, updatedAt',
      comfyRuns:'id, projectId, promptId, status, createdAt', comfySettings:'id',
      contextMemories:'id, projectId, category, priority, updatedAt', generatedAssets:'id, projectId, runId, createdAt'
    }).upgrade(async tx=>{
      await tx.table('messages').toCollection().modify((message:ChatMessage)=>{
        if(typeof message.tokenCount!=='number'||!Number.isFinite(message.tokenCount)){
          message.tokenCount=estimateTokenCount(message.content||'');
        }
      });
    });
    this.version(9).stores({
      projects:'id, updatedAt', scenes:'id, projectId, status, createdAt', characters:'id, projectId, name',
      conversations:'id, projectId, updatedAt, createdAt', messages:'id, projectId, conversationId, role, createdAt',
      videos:'id, projectId, sceneId, status, createdAt', productionSettings:'projectId, mode, updatedAt',
      comfyRuns:'id, projectId, promptId, status, createdAt', comfySettings:'id',
      contextMemories:'id, projectId, category, priority, updatedAt', generatedAssets:'id, projectId, runId, videoId, createdAt'
    });

    this.version(10).stores({
      projects:'id, updatedAt', scenes:'id, projectId, status, createdAt', characters:'id, projectId, name',
      conversations:'id, projectId, updatedAt, createdAt', messages:'id, projectId, conversationId, role, createdAt',
      videos:'id, projectId, sceneId, status, createdAt', productionSettings:'projectId, mode, updatedAt',
      comfyRuns:'id, projectId, promptId, status, createdAt', comfySettings:'id',
      contextMemories:'id, projectId, category, priority, updatedAt', generatedAssets:'id, projectId, runId, videoId, createdAt',
      projectEvents:'id, projectId, type, createdAt, entityId'
    });

    this.version(11).stores({projects:'id, updatedAt', scenes:'id, projectId, status, createdAt', characters:'id, projectId, name', conversations:'id, projectId, updatedAt, createdAt', messages:'id, projectId, conversationId, role, createdAt', videos:'id, projectId, sceneId, status, createdAt', productionSettings:'projectId, mode, updatedAt', comfyRuns:'id, projectId, promptId, status, createdAt', comfySettings:'id', contextMemories:'id, projectId, category, priority, updatedAt', generatedAssets:'id, projectId, runId, videoId, createdAt', projectEvents:'id, projectId, type, createdAt, entityId', productionSequences:'id, projectId, updatedAt'});

  }
}
export const db=new FilmStudioDatabase();
export const estimateTokenCount=(text:string)=>Math.max(1,Math.ceil(new TextEncoder().encode(text).length/4));
export const makeId=()=>crypto.randomUUID();
export const now=()=>new Date().toISOString();
