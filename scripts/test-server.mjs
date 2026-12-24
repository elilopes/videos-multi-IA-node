import { readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
const files=(await readdir(new URL('../server/',import.meta.url)))
 .filter(name=>name.endsWith('.test.mjs')&&!name.startsWith('comfyui-'))
 .map(name=>new URL('../server/'+name,import.meta.url).pathname);
const result=spawnSync(process.execPath,['--test',...files],{stdio:'inherit',windowsHide:true});
if(result.error)throw result.error;
process.exit(result.status??1);
