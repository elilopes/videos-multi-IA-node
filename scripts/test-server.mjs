import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const roots=[fileURLToPath(new URL('../server/',import.meta.url)),fileURLToPath(new URL('../src/lib/',import.meta.url))];
const files=[];
for(const root of roots){
 const names=await readdir(root);
 files.push(...names.filter(name=>name.endsWith('.test.mjs')&&!name.startsWith('comfyui-')).map(name=>path.join(root,name)));
}
const result=spawnSync(process.execPath,['--test',...files],{stdio:'inherit',windowsHide:true});
if(result.error)throw result.error;
process.exit(result.status??1);
