import test from 'node:test';
import assert from 'node:assert/strict';
import {validateLibrasAnimationManifest,createLibrasMmsCsv} from './libras-mms.mjs';

const manifest={
 schemaVersion:1,language:'pt-BR-LIBRAS',rigProfile:'multiai-upper-body-v1',
 license:{name:'CC BY-SA 4.0',sourceUrl:'https://example.org/license',attribution:'Autor do dicionário',useAllowed:true,adaptationAllowed:true,commercialUse:false,redistribution:false,rightsConfirmed:true},
 clips:[{gloss:'BOM',mmsGloss:'BOM'},{gloss:'DIA',mmsGloss:'DIA'}]
};

test('validates animation manifest rights and mapping metadata without assuming commercial redistribution',()=>{
 const result=validateLibrasAnimationManifest(manifest);
 assert.equal(result.clips.length,2);
 assert.throws(()=>validateLibrasAnimationManifest({...manifest,license:{...manifest.license,rightsConfirmed:false}}),/Confirme os direitos/);
 assert.throws(()=>validateLibrasAnimationManifest({...manifest,clips:[...manifest.clips,{gloss:'bom',mmsGloss:'DUP'}]}),/Glosa duplicada/);
});

test('creates MMS Player CSV only for explicitly mapped glosses',()=>{
 const csv=createLibrasMmsCsv([{gloss:'BOM DIA'}],manifest);
 assert.match(csv,/^maingloss,framestart,frameend,duration,transition,domarm,ndomarm/m);
 assert.match(csv,/^BOM,0,0,0.380,0.15,,/m);
 assert.match(csv,/^DIA,0,0,0.380,0.15,,/m);
 assert.throws(()=>createLibrasMmsCsv([{gloss:'BOM NOITE'}],manifest),/não está mapeada/);
});

test('does not accept malformed gloss segments or missing mappings',()=>{
 assert.throws(()=>createLibrasMmsCsv([{gloss:''}],manifest),/não possui glosa revisada/);
 assert.throws(()=>createLibrasMmsCsv([],manifest),/1 a 5.000 segmentos/);
});
