import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,access} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createNativeWorkflowStorage} from './native-workflow-storage.mjs';

test('native workflow storage persists project JSON in configured folder',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-workflow-library-'));
 try{
  const storage=createNativeWorkflowStorage({configPath:path.join(dir,'settings.json')});
  await storage.setDirectory(path.join(dir,'library'));
  const workflow={id:'workflow-1',projectId:'project-1',name:'Native test',format:'multiai.workflow',version:1,nodes:[],edges:[],outputs:[]};
  await storage.save(workflow);
  const rows=await storage.list('project-1');
  assert.equal(rows.length,1);assert.equal(rows[0].format,'multiai.workflow');
  assert.equal((await storage.remove('project-1','workflow-1')).deleted,true);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('native workflow storage migrates existing ComfyUI folder setting without deleting source',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-workflow-migration-'));
 try{
  const legacy=path.join(dir,'legacy.json');
  const {writeFile}=await import('node:fs/promises');
  await writeFile(legacy,JSON.stringify({directory:path.join(dir,'legacy-library')}));
  const storage=createNativeWorkflowStorage({configPath:path.join(dir,'native.json'),legacyConfigPath:legacy});
  const settings=await storage.getSettings();
  assert.equal(settings.configured,true);assert.equal(settings.directory,path.join(dir,'legacy-library'));await access(legacy);await access(path.join(dir,'native.json'));
 }finally{await rm(dir,{recursive:true,force:true});}
});
