import Dexie, { type Table } from 'dexie';
import type { Character, Project, Scene, Conversation, ChatMessage, GeneratedVideo, ProjectProductionSettings } from './types';
type GeneratedAssetRecord={id:string;projectId:string;runId:string;sourceUrl:string;filename:string;mimeType:string;size?:number;blob?:Blob;videoId?:string;sceneId?:string;parentRunId?:string;assetKind?:'video'|'video-continuation'|'video-extension'|'audio'|'image';durationSeconds?:number;providerId?:'kling'|'veo'|'runway'|'replicate'|'fal'|'local'|'external'|'ai-upscale'|'ai-enhancement';model?:string;localRuntime?:string;status?:'available'|'remote-only';googleDriveFileId?:string;createdAt:string;updatedAt?:string};
type ContextMemoryRecord={id:string;projectId:string;title:string;content:string;category:'personagem'|'cenário'|'continuidade'|'decisão'|'estilo'|'geral';priority:'high'|'normal';updatedAt:string};
type ComfyRunRecord={id:string;projectId?:string;sceneId?:string;characterId?:string;continuitySourceSceneId?:string;captureLastFrame?:boolean;lastFrameCaptured?:boolean;promptId:string;workflowName:string;status:'queued'|'running'|'completed'|'failed'|'cancelled';createdAt:string;updatedAt:string;outputs:string[];error?:string;workflowSnapshot?:string;promptText?:string;retryOf?:string;executionJobId?:string;sourceModule?:'project'|'conversation'|'agent'|'script'|'storyboard'|'production'|'timeline'|'characters'|'editor'|'media';timelineSequenceId?:string};
type ComfySettingsRecord={id:'default';characterReplacementWorkflowJson?:string;characterReplacementMapping?:{videoNodeId:string;videoInput:string;imageNodeId:string;imageInput:string;promptNodeId:string;promptInput:string;negativeNodeId:string;negativeInput:string;trackingNodeId?:string;trackingTrackIdInput?:string};baseUrl:string;workflowName:string;workflowJson:string;promptNodeId:string;promptInput:string;negativeNodeId:string;negativeInput:string;widthNodeId:string;widthInput:string;heightNodeId:string;heightInput:string;framesNodeId:string;framesInput:string;seedNodeId:string;seedInput:string;imageNodeId:string;imageInput:string;characterImageNodeId:string;characterImageInput:string;continuityImageNodeId:string;continuityImageInput:string;inpaintVideoNodeId?:string;inpaintVideoInput?:string;inpaintMaskNodeId?:string;inpaintMaskInput?:string;inpaintPromptNodeId?:string;inpaintPromptInput?:string;inpaintMaskSequenceNodeId?:string;inpaintMaskSequenceInput?:string;inpaintMaskSequence?:{projectId:string;sourceKey:string;baseUrl?:string;width:number;height:number;frames:{index:number;filename:string;subfolder:string;type:string}[];createdAt:string};trackingWorkflowJson?:string;trackingVideoNodeId?:string;trackingVideoInput?:string;trackingMaskNodeId?:string;trackingMaskInput?:string;insertWorkflowJson?:string;insertVideoNodeId?:string;insertVideoInput?:string;insertImageNodeId?:string;insertImageInput?:string;insertPromptNodeId?:string;insertPromptInput?:string;insertStartNodeId?:string;insertStartInput?:string;insertEndNodeId?:string;insertEndInput?:string;insertPositionXNodeId?:string;insertPositionXInput?:string;insertPositionYNodeId?:string;insertPositionYInput?:string;insertScaleNodeId?:string;insertScaleInput?:string};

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
  comfyWorkflows!:Table<{id:string;projectId:string;name:string;format:'api'|'visual';workflowJson:string;workflowSourceJson:string;createdAt:string;updatedAt:string;revision:number},string>;
  contextMemories!:Table<ContextMemoryRecord,string>;
  generatedAssets!:Table<GeneratedAssetRecord,string>;
  projectEvents!:Table<{id:string;projectId:string;type:string;title:string;description?:string;entityId?:string;entityType?:string;createdAt:string;metadata?:Record<string,unknown>},string>;
  narrativeSuggestions!:Table<{id:string;projectId:string;conversationId:string;characterId:string;characterName:string;status:'pending'|'approved'|'rejected';narrativeStatus?:'pending'|'approved'|'rejected'|'not-applicable';visualStatus?:'pending'|'approved'|'rejected'|'not-applicable';summary:string;narrativeEvents:string[];temporaryVisualChanges:string[];permanentIdentityChanges:string[];proposedIdentity:Record<string,string>;confidence:number;evidenceMessageIds:string[];evidence:{messageId:string;role:string;excerpt:string}[];createdAt:string;updatedAt:string},string>;
  characterVersions!:Table<{id:string;projectId:string;characterId:string;version:number;changeType:'narrative'|'visual-identity'|'reference-image'|'revert';title:string;before:Record<string,any>;after:Record<string,any>;evidenceMessageIds:string[];evidence:{messageId:string;role:string;excerpt:string}[];sourceSuggestionId?:string;revertsVersionId?:string;createdAt:string},string>;
  productionSequences!:Table<{id:string;projectId:string;title:string;clips:any[];videoTracks?:{id:string;name:string;muted?:boolean}[];audioTracks?:any[];visualEdits?:any[];createdAt:string;updatedAt:string},string>;
  timelineVersions!:Table<{id:string;projectId:string;sequenceId:string;version:number;title:string;clips:any[];videoTracks?:{id:string;name:string;muted?:boolean}[];audioTracks?:any[];visualEdits?:any[];reason:string;source:'user'|'agent'|'restore';agentPersonaId?:string;restoresVersionId?:string;createdAt:string},string>;
  scriptDocuments!:Table<{id:string;projectId:string;task:'generate'|'analyze';title:string;sourceText:string;result:any;providerId:string;model:string;createdAt:string;updatedAt:string},string>;
  projectAssets!:Table<{id:string;projectId:string;category:'location'|'prop'|'wardrobe'|'vehicle'|'creature'|'visualEffect'|'soundEffect'|'music'|'specialRequirement';name:string;description:string;sourceScriptId?:string;sourceKey?:string;sceneNames?:string[];metadata?:Record<string,unknown>;createdAt:string;updatedAt:string},string>;
  personas!:Table<any,string>;
  crews!:Table<any,string>;
  splitComparisons!:Table<any,string>;
  agentRuns!:Table<any,string>;
  librasVideos!:Table<any,string>;
  librasSigns!:Table<any,string>;
  librasRigs!:Table<any,string>;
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
    this.version(12).stores({projects:'id, updatedAt', scenes:'id, projectId, status, createdAt', characters:'id, projectId, name', conversations:'id, projectId, updatedAt, createdAt', messages:'id, projectId, conversationId, role, createdAt', videos:'id, projectId, sceneId, status, createdAt', productionSettings:'projectId, mode, updatedAt', comfyRuns:'id, projectId, promptId, status, createdAt', comfySettings:'id', contextMemories:'id, projectId, category, priority, updatedAt', generatedAssets:'id, projectId, runId, videoId, createdAt', projectEvents:'id, projectId, type, createdAt, entityId', productionSequences:'id, projectId, updatedAt', narrativeSuggestions:'id, projectId, conversationId, characterId, status, createdAt', characterVersions:'id, projectId, characterId, version, changeType, createdAt'});
    this.version(13).stores({projects:'id, updatedAt', scenes:'id, projectId, status, createdAt', characters:'id, projectId, name', conversations:'id, projectId, updatedAt, createdAt', messages:'id, projectId, conversationId, role, createdAt', videos:'id, projectId, sceneId, status, createdAt', productionSettings:'projectId, mode, updatedAt', comfyRuns:'id, projectId, promptId, status, createdAt', comfySettings:'id', contextMemories:'id, projectId, category, priority, updatedAt', generatedAssets:'id, projectId, runId, videoId, createdAt', projectEvents:'id, projectId, type, createdAt, entityId', productionSequences:'id, projectId, updatedAt', narrativeSuggestions:'id, projectId, conversationId, characterId, status, createdAt', characterVersions:'id, projectId, characterId, version, changeType, createdAt', scriptDocuments:'id, projectId, task, createdAt'});
    this.version(14).stores({projects:'id, updatedAt', scenes:'id, projectId, status, createdAt, scriptDocumentId', characters:'id, projectId, name', conversations:'id, projectId, updatedAt, createdAt', messages:'id, projectId, conversationId, role, createdAt', videos:'id, projectId, sceneId, status, createdAt', productionSettings:'projectId, mode, updatedAt', comfyRuns:'id, projectId, promptId, status, createdAt', comfySettings:'id', contextMemories:'id, projectId, category, priority, updatedAt', generatedAssets:'id, projectId, runId, videoId, createdAt', projectEvents:'id, projectId, type, createdAt, entityId', productionSequences:'id, projectId, updatedAt', narrativeSuggestions:'id, projectId, conversationId, characterId, status, createdAt', characterVersions:'id, projectId, characterId, version, changeType, createdAt', scriptDocuments:'id, projectId, task, createdAt', projectAssets:'id, projectId, category, name, sourceScriptId, sourceKey, createdAt'});
    this.version(15).stores({
      projects:'id, updatedAt', scenes:'id, projectId, status, createdAt, scriptDocumentId', characters:'id, projectId, name',
      conversations:'id, projectId, updatedAt, createdAt', messages:'id, projectId, conversationId, role, createdAt',
      videos:'id, projectId, sceneId, status, createdAt', productionSettings:'projectId, mode, updatedAt',
      comfyRuns:'id, projectId, promptId, status, createdAt', comfySettings:'id',
      contextMemories:'id, projectId, category, priority, updatedAt', generatedAssets:'id, projectId, runId, videoId, createdAt',
      projectEvents:'id, projectId, type, createdAt, entityId', productionSequences:'id, projectId, updatedAt',
      narrativeSuggestions:'id, projectId, conversationId, characterId, status, createdAt',
      characterVersions:'id, projectId, characterId, version, changeType, createdAt',
      scriptDocuments:'id, projectId, task, createdAt', projectAssets:'id, projectId, category, name, sourceScriptId, sourceKey, createdAt',
      personas:'id, projectId, role, enabled, updatedAt', crews:'id, projectId, enabled, updatedAt',
      splitComparisons:'id, projectId, createdAt', agentRuns:'id, projectId, status, createdAt'
    })
    this.version(16).stores({
      projects:'id, updatedAt', scenes:'id, projectId, status, createdAt, scriptDocumentId', characters:'id, projectId, name',
      conversations:'id, projectId, updatedAt, createdAt', messages:'id, projectId, conversationId, role, createdAt',
      videos:'id, projectId, sceneId, status, createdAt', productionSettings:'projectId, mode, updatedAt',
      comfyRuns:'id, projectId, promptId, status, createdAt', comfySettings:'id',
      contextMemories:'id, projectId, category, priority, updatedAt', generatedAssets:'id, projectId, runId, videoId, createdAt',
      projectEvents:'id, projectId, type, createdAt, entityId', productionSequences:'id, projectId, updatedAt',
      narrativeSuggestions:'id, projectId, conversationId, characterId, status, createdAt',
      characterVersions:'id, projectId, characterId, version, changeType, createdAt',
      scriptDocuments:'id, projectId, task, createdAt', projectAssets:'id, projectId, category, name, sourceScriptId, sourceKey, createdAt',
      personas:'id, projectId, role, enabled, updatedAt', crews:'id, projectId, enabled, updatedAt',
      splitComparisons:'id, projectId, createdAt', agentRuns:'id, projectId, status, createdAt', timelineVersions:'id, projectId, sequenceId, version, createdAt'
    });
    this.version(17).stores({
      projects:'id, updatedAt', scenes:'id, projectId, status, createdAt, scriptDocumentId', characters:'id, projectId, name',
      conversations:'id, projectId, updatedAt, createdAt', messages:'id, projectId, conversationId, role, createdAt',
      videos:'id, projectId, sceneId, status, createdAt', productionSettings:'projectId, mode, updatedAt',
      comfyRuns:'id, projectId, promptId, status, createdAt', comfySettings:'id',
      contextMemories:'id, projectId, category, priority, updatedAt', generatedAssets:'id, projectId, runId, videoId, createdAt',
      projectEvents:'id, projectId, type, createdAt, entityId', productionSequences:'id, projectId, updatedAt',
      narrativeSuggestions:'id, projectId, conversationId, characterId, status, createdAt',
      characterVersions:'id, projectId, characterId, version, changeType, createdAt',
      scriptDocuments:'id, projectId, task, createdAt', projectAssets:'id, projectId, category, name, sourceScriptId, sourceKey, createdAt',
      personas:'id, projectId, role, enabled, updatedAt', crews:'id, projectId, enabled, updatedAt',
      splitComparisons:'id, projectId, createdAt', agentRuns:'id, projectId, status, createdAt',
      timelineVersions:'id, projectId, sequenceId, version, createdAt',
      librasVideos:'id, projectId, createdAt', librasSigns:'id, projectId, videoId, word, gloss, category, reviewerStatus, createdAt',
      librasRigs:'id, projectId, updatedAt'
    });
    this.version(18).stores({
      projects:'id, updatedAt', scenes:'id, projectId, status, createdAt, scriptDocumentId', characters:'id, projectId, name',
      conversations:'id, projectId, updatedAt, createdAt', messages:'id, projectId, conversationId, role, createdAt',
      videos:'id, projectId, sceneId, status, createdAt', productionSettings:'projectId, mode, updatedAt',
      comfyRuns:'id, projectId, promptId, status, createdAt', comfySettings:'id', comfyWorkflows:'id, projectId, name, updatedAt',
      contextMemories:'id, projectId, category, priority, updatedAt', generatedAssets:'id, projectId, runId, videoId, createdAt',
      projectEvents:'id, projectId, type, createdAt, entityId', productionSequences:'id, projectId, updatedAt',
      narrativeSuggestions:'id, projectId, conversationId, characterId, status, createdAt', characterVersions:'id, projectId, characterId, version, changeType, createdAt',
      scriptDocuments:'id, projectId, task, createdAt', projectAssets:'id, projectId, category, name, sourceScriptId, sourceKey, createdAt',
      personas:'id, projectId, role, enabled, updatedAt', crews:'id, projectId, enabled, updatedAt', splitComparisons:'id, projectId, createdAt', agentRuns:'id, projectId, status, createdAt',
      timelineVersions:'id, projectId, sequenceId, version, createdAt', librasVideos:'id, projectId, createdAt', librasSigns:'id, projectId, videoId, word, gloss, category, reviewerStatus, createdAt', librasRigs:'id, projectId, updatedAt'
    });


  }
}
export const db=new FilmStudioDatabase();
export const estimateTokenCount=(text:string)=>Math.max(1,Math.ceil(new TextEncoder().encode(text).length/4));
export const makeId=()=>crypto.randomUUID();
export const now=()=>new Date().toISOString();
