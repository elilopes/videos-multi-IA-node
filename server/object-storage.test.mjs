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
 await assert.rejects(storage.put(request,{projectId:'libras-central',objectId:'tooLarge',filename:'grande.mp4',mimeType:'video/mp4'}),error=>error.status===413&&/250 MiB/.test(error.message));
 await assert.rejects(storage.get('libras-central','tooLarge'),error=>error.status===404);
 assert.deepEqual(await readdir(path.join(root,'tmp')),[]);
});
