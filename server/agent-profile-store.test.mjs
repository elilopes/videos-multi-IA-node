import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createAgentProfileStore,restrictAgentToolAllowlist} from './agent-profile-store.mjs';
const tools=[{id:'project.inspect',permission:'project:read'},{id:'video.submit',permission:'video:generate'}];
async function fixture(){const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-agent-profiles-'));const store=createAgentProfileStore({filePath:path.join(dir,'profiles.json'),tools,projectIds:()=>['p1','p2']});await store.initialize();return {dir,store};}
test('enforces individual tool permissions, actor access and per-project ACLs',async()=>{
 const {dir,store}=await fixture();try{
  assert.deepEqual(store.allowedToolIds({actorId:'admin-session',agentId:'default',projectId:'p1'}),['project.inspect','video.submit']);
  await store.upsert({id:'reviewer',name:'Reviewer',toolIds:['project.inspect','video.submit'],permissions:['project:read'],actorIds:['admin-session'],projectAccess:{p1:true,p2:false}});
  assert.deepEqual(store.allowedToolIds({actorId:'admin-session',agentId:'reviewer',projectId:'p1'}),['project.inspect']);
  assert.throws(()=>store.allowedToolIds({actorId:'admin-session',agentId:'reviewer',projectId:'p2'}),/no access/i);
  assert.throws(()=>store.allowedToolIds({actorId:'other',agentId:'reviewer',projectId:'p1'}),/not authorized/i);
  assert.equal(store.authorize({actorId:'admin-session',agentId:'reviewer',projectId:'p1',toolId:'project.inspect',permission:'project:read'}),true);
  assert.throws(()=>store.authorize({actorId:'admin-session',agentId:'reviewer',projectId:'p1',toolId:'video.submit',permission:'video:generate'}),/permission denied/i);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('persists profiles, rejects unknown project IDs and protects the default profile',async()=>{
 const {dir,store}=await fixture();try{
  await store.upsert({id:'writer',name:'Writer',toolIds:['project.inspect'],permissions:['project:read'],actorIds:['admin-session'],projectAccess:{p1:true}});
  const reopened=createAgentProfileStore({filePath:path.join(dir,'profiles.json'),tools,projectIds:()=>['p1','p2']});await reopened.initialize();
  assert.equal(reopened.get('writer').name,'Writer');
  await assert.rejects(reopened.upsert({id:'bad',name:'Bad',toolIds:['project.inspect'],permissions:['project:read'],actorIds:['admin-session'],projectAccess:{missing:true}}),/unknown project/i);
  await assert.rejects(reopened.remove('default'),/cannot be deleted/i);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('requested execution tool subset can only narrow the server profile allowlist',()=>{
 assert.deepEqual(restrictAgentToolAllowlist(['project.inspect','video.submit'],['project.inspect']),['project.inspect']);
 assert.deepEqual(restrictAgentToolAllowlist(['project.inspect','video.submit']),['project.inspect','video.submit']);
 assert.throws(()=>restrictAgentToolAllowlist(['project.inspect'],['video.submit']),{status:403});
 assert.throws(()=>restrictAgentToolAllowlist(['project.inspect'],[]),{status:403});
 assert.throws(()=>restrictAgentToolAllowlist(['project.inspect'],'project.inspect'),{status:400});
});
