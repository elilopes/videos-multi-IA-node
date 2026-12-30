import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('semantic-search UI actions call real API routes and reflect success and failure', async () => {
  const [panel, server] = await Promise.all([
    read('../src/components/ProjectSemanticSearchPanel.tsx'),
    read('./index.mjs'),
  ]);
  for (const route of [
    '/api/project-data/vector-index?projectId=',
    '/api/project-data/vector-index/reindex',
    '/api/project-data/search?projectId=',
  ]) assert.ok(panel.includes(route), `semantic panel must call ${route}`);
  assert.match(panel, /method:\s*'POST'/);
  assert.match(panel, /method:\s*'DELETE'/);
  assert.match(panel, /setSearchData\(data as SearchResponse\)/);
  assert.match(panel, /setSearchError\(/);
  assert.match(panel, /setReindexIsError\(true\)/);
  assert.match(server, /url\.pathname === '\/api\/project-data\/search' && req\.method === 'GET'/);
  assert.match(server, /url\.pathname === '\/api\/project-data\/vector-index\/reindex' && req\.method === 'POST'/);
  assert.match(server, /url\.pathname === '\/api\/project-data\/vector-index' && req\.method === 'DELETE'/);
});

test('subtitle UI actions call upload, install, transcribe, poll and cancel backend routes', async () => {
  const [panel, server] = await Promise.all([
    read('../src/components/SubtitleStudioPanel.tsx'),
    read('./index.mjs'),
  ]);
  for (const route of [
    '/api/storage/objects/',
    '/api/subtitles/catalog',
    '/api/subtitles/status',
    '/api/subtitles/install',
    '/api/subtitles/jobs',
  ]) assert.ok(panel.includes(route), `subtitle panel must call ${route}`);
  assert.match(panel, /method:\s*'PUT'/);
  assert.match(panel, /method:\s*'POST'/);
  assert.match(panel, /method:\s*'DELETE'/);
  assert.match(panel, /setJob\(data\.job\)/);
  assert.match(panel, /onNotice\(e instanceof Error/);
  assert.match(server, /url\.pathname === '\/api\/subtitles\/catalog' && req\.method === 'GET'/);
  assert.match(server, /url\.pathname === '\/api\/subtitles\/status' && req\.method === 'GET'/);
  assert.match(server, /url\.pathname === '\/api\/subtitles\/install' && req\.method === 'POST'/);
  assert.match(server, /url\.pathname === '\/api\/subtitles\/jobs' && req\.method === 'POST'/);
  assert.match(server, /subtitleJobMatch/);
});

test('project navigation mounts semantic search and subtitle studio in reachable project sections', async () => {
  const app = await read('../src/App.tsx');
  assert.match(app, /id:'semantic-search',label:'Pesquisa semântica'/);
  assert.match(app, /section==='semantic-search'&&<ProjectSemanticSearchPanel/);
  assert.match(app, /section==='videos'&&<>\s*<SubtitleStudioPanel/);
});

test('project integration test suites cover vector persistence, semantic retrieval and subtitle runtime errors', async () => {
  const packageJson = JSON.parse(await read('../package.json'));
  const workflow = packageJson.scripts['test:workflow'];
  for (const file of [
    'server/vector-index.test.mjs',
    'server/semantic-context.test.mjs',
    'server/subtitle-runtime.test.mjs',
    'server/ui-action-integration.test.mjs',
  ]) assert.ok(workflow.includes(file), `test:workflow must execute ${file}`);
});

test('interactive JSX buttons do not contain empty placeholder click handlers', async () => {
  const app = await read('../src/App.tsx');
  const componentPaths = [
    'AIWorkbenchPanel.tsx','AgentAdministrationPanel.tsx','AvatarLipSyncPanel.tsx',
    'CharacterMemoryPanel.tsx','CharacterReplacementPanel.tsx','ContextManagerPanel.tsx',
    'CreativeEditingAgentPanel.tsx','LibrasTrainingCenter.tsx','MediaLibraryPanel.tsx',
    'NativeWorkflowEditor.tsx','NativeWorkflowLaunchPanel.tsx','OfflineVideoModelsPanel.tsx',
    'ProductionEditorPanel.tsx','ProductionPlanner.tsx','ProjectAssetLibrary.tsx',
    'ProjectSemanticSearchPanel.tsx','ProjectTimelinePanel.tsx','ScriptStudioPanel.tsx',
    'SubtitleStudioPanel.tsx','SubtitleTimelineEditor.tsx','VideoJobsPanel.tsx',
    'VideoMaskTrackingReviewPanel.tsx','VideoObjectInsertionPanel.tsx',
    'VideoObjectRemovalPanel.tsx','VideoRestorationManager.tsx',
  ];
  const sources = [app, ...await Promise.all(componentPaths.map(name => read('../src/components/' + name)))];
  const emptyHandlers = /onClick\s*=\s*\{\s*(?:\(\s*\)\s*=>\s*)?\{\s*\}\s*\}/g;
  for (const [index, source] of sources.entries()) {
    assert.equal([...source.matchAll(emptyHandlers)].length, 0, `empty placeholder onClick handler found in source #${index}`);
  }
});
