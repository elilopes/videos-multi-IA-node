import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const serverDir=fileURLToPath(new URL('../server/',import.meta.url));
const files=(await readdir(serverDir))
 .filter(name=>name.endsWith('.test.mjs')&&!name.startsWith('comfyui-'))
 .map(name=>path.join(serverDir,name));
const result=spawnSync(process.execPath,['--test',...files],{stdio:'inherit',windowsHide:true});
if(result.error)throw result.error;
process.exit(result.status??1);
