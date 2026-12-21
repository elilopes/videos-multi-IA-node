import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createObjectStorageService } from './object-storage.mjs';

test('object storage accepts streamed uploads and verifies stored metadata', async t => {
 const root=await mkdtemp(path.join(os.tmpdir(),'multiai-object-storage-'));t.after(()=>import('node:fs/promises').then(fs=>fs.rm(root,{recursive:true,force:true})));
 const storage=createObjectStorageService({root,maxBytes:16});
 const data=Buffer.from('video-content');
 const saved=await storage.put(Readable.from([data.subarray(0,4),data.subarray(4)]),{projectId:'libras-central',objectId:'video123',filename:'teste.mp4',mimeType:'video/mp4'});
 assert.equal(saved.size,data.length);
 assert.equal(saved.mimeType,'video/mp4');
 const stored=await storage.get('libras-central','video123');
 assert.deepEqual(await readFile(stored.path),data);
});

test('object storage drains oversized uploads and returns a clean 413 error', async t => {
 const root=await mkdtemp(path.join(os.tmpdir(),'multiai-object-storage-limit-'));t.after(()=>import('node:fs/promises').then(fs=>fs.rm(root,{recursive:true,force:true})));
 const storage=createObjectStorageService({root,maxBytes:4});
 const request=Readable.from([Buffer.from('123'),Buffer.from('456'),Buffer.from('789')]);
 await assert.rejects(storage.put(request,{projectId:'libras-central',objectId:'tooLarge',filename:'grande.mp4',mimeType:'video/mp4'}),error=>error.status===413&&/4 bytes/.test(error.message));
 await assert.rejects(storage.get('libras-central','tooLarge'),error=>error.status===404);
 assert.deepEqual(await readdir(path.join(root,'tmp')),[]);
});

test('object metadata is isolated by project even when object IDs match',async t=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'multiai-object-storage-isolation-'));t.after(()=>import('node:fs/promises').then(fs=>fs.rm(root,{recursive:true,force:true})));
 const storage=createObjectStorageService({root,maxBytes:32});
 const a=await storage.put(Readable.from([Buffer.from('project-a')]),{projectId:'project_a',objectId:'shared_id',filename:'a.mp4',mimeType:'video/mp4'});
 const b=await storage.put(Readable.from([Buffer.from('project-b')]),{projectId:'project_b',objectId:'shared_id',filename:'b.mp4',mimeType:'video/mp4'});
 assert.notEqual(a.sha256,b.sha256);
 assert.equal((await storage.get('project_a','shared_id')).metadata.filename,'a.mp4');
 assert.equal((await storage.get('project_b','shared_id')).metadata.filename,'b.mp4');
 assert.equal((await storage.list('project_a')).page.total,1);
 await storage.remove('project_a','shared_id');
 assert.equal((await storage.get('project_b','shared_id')).metadata.filename,'b.mp4');
});
