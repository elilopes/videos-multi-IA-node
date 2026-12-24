import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGitHubRepository, normalizeGitRef, compareComfyVersions, evaluateCustomNodeCompatibility } from './comfyui-custom-node-manager.mjs';

test('aceita somente repositórios GitHub HTTPS no formato esperado',()=>{
 assert.deepEqual(parseGitHubRepository('https://github.com/example/ComfyUI-CustomNode.git'),{owner:'example',repository:'ComfyUI-CustomNode',slug:'ComfyUI-CustomNode'});
 assert.throws(()=>parseGitHubRepository('https://evil.example/user/repo'),{code:'INVALID_GITHUB_REPOSITORY'});
 assert.throws(()=>parseGitHubRepository('https://github.com/user/repo/tree/main'),{code:'INVALID_GITHUB_REPOSITORY'});
});
test('valida refs sem traversal ou caracteres de URL',()=>{
 assert.equal(normalizeGitRef('release/v1.2'),'release/v1.2');
 assert.throws(()=>normalizeGitRef('../main'),{code:'INVALID_GIT_REF'});
 assert.throws(()=>normalizeGitRef('main?download=1'),{code:'INVALID_GIT_REF'});
});
test('compara versões numéricas do ComfyUI/Python',()=>{
 assert.equal(compareComfyVersions('3.13.2','3.13.1'),1);
 assert.equal(compareComfyVersions('0.3.20','0.3.9'),1);
 assert.equal(compareComfyVersions('unknown','1.0'),null);
});
test('bloqueia incompatibilidade declarada de Python e ComfyUI',()=>{
 const python=evaluateCustomNodeCompatibility({pythonVersion:'3.12.1',requiresPython:'>=3.13,<3.14'});
 assert.equal(python.compatible,false);
 assert.ok(python.issues.some(issue=>issue.code==='PYTHON_VERSION_INCOMPATIBLE'));
 const comfy=evaluateCustomNodeCompatibility({pythonVersion:'3.13.1',comfyVersion:'0.3.10',minComfyUIVersion:'0.4.0'});
 assert.equal(comfy.compatible,false);
 assert.ok(comfy.issues.some(issue=>issue.code==='COMFYUI_VERSION_INCOMPATIBLE'));
});
test('bloqueia requisito de ComfyUI quando a versão não é identificável',()=>{
 const result=evaluateCustomNodeCompatibility({pythonVersion:'3.13.1',minComfyUIVersion:'0.3.0'});
 assert.equal(result.compatible,false);
 assert.ok(result.issues.some(issue=>issue.code==='COMFYUI_VERSION_UNKNOWN'));
});
