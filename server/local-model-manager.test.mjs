import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, access, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createLocalModelManager, downloadFile } from './local-model-manager.mjs';

const sha256Hex = data => createHash('sha256').update(data).digest('hex');

test('automatic model manager only allows reviewed official model IDs', async () => {
  const manager = createLocalModelManager();
  await assert.rejects(() => manager.download({ modelId: '../outside' }), /ID de modelo inválido/);
  await assert.rejects(() => manager.download({ modelId: 'unmapped-model' }), /não possui um repositório oficial único validado/);
  await assert.rejects(() => manager.download({ modelId: 'wan21', revision: '../main' }), /Revisão inválida/);
  await assert.rejects(() => manager.download({ modelId: 'wan21-14b', variant: 'unknown' }), /Variante não mapeada/);
});

test('resumes partial download with Content-Range and verifies SHA-256 before promoting file', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-dl-resume-'));
  try {
    const content = Buffer.from('0123456789ABCDEF');
    const hash = sha256Hex(content);
    const dest = path.join(dir, 'model.safetensors');
    await writeFile(dest + '.partial', content.subarray(0, 6));
    await writeFile(dest + '.partial.meta.json', JSON.stringify({
      url: 'https://example.test/model.safetensors',
      revision: 'rev-1',
      expectedSize: content.length,
      expectedSha256: hash,
      etag: '"etag-1"'
    }));
    const seenHeaders = [];
    const fetchImpl = async (_url, init) => {
      seenHeaders.push(init.headers);
      return new Response(content.subarray(6), {
        status: 206,
        headers: { 'content-range': `bytes 6-${content.length - 1}/${content.length}`, etag: '"etag-1"' }
      });
    };
    const size = await downloadFile('https://example.test/model.safetensors', dest, content.length, { expectedSha256: hash, revision: 'rev-1', fetchImpl });
    assert.equal(size, content.length);
    assert.equal(seenHeaders[0].Range, 'bytes=6-');
    assert.equal(seenHeaders[0]['If-Range'], '"etag-1"');
    assert.deepEqual(await readFile(dest), content);
    await assert.rejects(() => access(dest + '.partial'));
    await assert.rejects(() => access(dest + '.partial.meta.json'));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('resets corrupt partial when Content-Range mismatches and rejects tampered SHA-256', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-dl-bad-'));
  try {
    const content = Buffer.from('good-payload-bytes');
    const goodHash = sha256Hex(content);
    const dest = path.join(dir, 'weights.bin');
    await writeFile(dest + '.partial', Buffer.from('stale'));
    let calls = 0;
    const mismatchFetch = async () => {
      calls++;
      if (calls === 1) {
        return new Response('wrong-range', {
          status: 206,
          headers: { 'content-range': `bytes 0-10/${content.length}` }
        });
      }
      return new Response(content, { status: 200 });
    };
    const size = await downloadFile('https://example.test/weights.bin', dest, content.length, { expectedSha256: goodHash, fetchImpl: mismatchFetch });
    assert.equal(calls, 2);
    assert.equal(size, content.length);
    assert.deepEqual(await readFile(dest), content);

    const badDest = path.join(dir, 'corrupt.bin');
    await assert.rejects(
      () => downloadFile('https://example.test/corrupt.bin', badDest, content.length, {
        expectedSha256: '0'.repeat(64),
        fetchImpl: async () => new Response(content, { status: 200 })
      }),
      error => error.code === 'SHA256_MISMATCH'
    );
    await assert.rejects(() => access(badDest));
    await assert.rejects(() => access(badDest + '.partial'));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('downloadFile infers expectedBytes from Content-Length and Content-Range when size is omitted', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-dl-headers-'));
  try {
    const payload = Buffer.from('abcdefghij');
    const dest200 = path.join(dir, 'from-cl.safetensors');
    const events200 = [];
    const size200 = await downloadFile('https://example.test/from-cl.safetensors', dest200, undefined, {
      onProgress: ev => events200.push(ev),
      fetchImpl: async () => new Response(payload, {
        status: 200,
        headers: { 'content-length': String(payload.length) }
      })
    });
    assert.equal(size200, payload.length);
    assert.equal(events200[0].expectedBytes, payload.length);
    assert.equal(events200[0].resumedBytes, 0);
    assert.equal(events200.at(-1).receivedBytes, payload.length);

    const dest206 = path.join(dir, 'from-cr.safetensors');
    await writeFile(dest206 + '.partial', payload.subarray(0, 4));
    const events206 = [];
    const size206 = await downloadFile('https://example.test/from-cr.safetensors', dest206, undefined, {
      onProgress: ev => events206.push(ev),
      fetchImpl: async () => new Response(payload.subarray(4), {
        status: 206,
        headers: { 'content-range': `bytes 4-${payload.length - 1}/${payload.length}` }
      })
    });
    assert.equal(size206, payload.length);
    assert.equal(events206[0].expectedBytes, payload.length);
    assert.equal(events206[0].resumedBytes, 4);
    assert.equal(events206[0].downloadedBytes, 4);
    assert.equal(events206.at(-1).receivedBytes, 6);
    assert.equal(events206.at(-1).downloadedBytes, payload.length);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('estimateRepoSize, estimateSize and listPartials report real weights breakdown and disk partials', async () => {
  const modelsRoot = await mkdtemp(path.join(os.tmpdir(), 'multiai-models-est-'));
  try {
    const modelDir = path.join(modelsRoot, 'wan21');
    await mkdir(path.join(modelDir, 'transformer'), { recursive: true });
    await writeFile(path.join(modelDir, 'config.json'), Buffer.alloc(100, 'c'));
    await writeFile(path.join(modelDir, 'transformer', 'model.safetensors.partial'), Buffer.alloc(250, 'w'));

    const fakeRev = 'a'.repeat(40);
    const fetchImpl = async () => new Response(JSON.stringify({
      sha: fakeRev,
      siblings: [
        { rfilename: 'README.md', size: 999 },
        { rfilename: 'config.json', size: 100 },
        { rfilename: 'transformer/model.safetensors', size: 500 },
        { rfilename: 'vae/diffusion_pytorch_model.bin', lfs: { size: 400 } },
      ]
    }), { status: 200, headers: { 'content-type': 'application/json' } });

    const manager = createLocalModelManager({ modelsRoot, fetchImpl });

    const repoSize = await manager.estimateRepoSize({ repository: 'Wan-AI/Wan2.1-T2V-1.3B' });
    assert.equal(repoSize.totalBytes, 1000);
    assert.equal(repoSize.weightsBytes, 900);
    assert.equal(repoSize.otherBytes, 100);
    assert.equal(repoSize.files, 3);
    assert.equal(repoSize.weightsFiles, 2);
    assert.equal(repoSize.available, true);

    const size = await manager.estimateSize({ modelId: 'wan21' });
    assert.equal(size.totalBytes, 1000);
    assert.equal(size.weightsBytes, 900);
    assert.equal(size.otherBytes, 100);
    assert.equal(size.installedBytes, 100);
    assert.equal(size.partialBytes, 250);
    assert.equal(size.downloadedBytes, 350);
    assert.equal(size.remainingBytes, 650);
    assert.equal(size.resumable, true);
    assert.equal(size.localPercent, 35);

    const partials = await manager.listPartials();
    assert.ok(partials.wan21);
    assert.equal(partials.wan21.partialBytes, 250);
    assert.equal(partials.wan21.partialCount, 1);
    assert.equal(partials.wan21.partialFiles[0].path, 'transformer/model.safetensors.partial');
  } finally { await rm(modelsRoot, { recursive: true, force: true }); }
});

test('download pre-scans existing complete and partial files, tracks sessionBytes, and caps percent at 99.9 until complete', async () => {
  const modelsRoot = await mkdtemp(path.join(os.tmpdir(), 'multiai-models-dl-'));
  try {
    const configBytes = Buffer.from('{"model_type":"wan"}');
    const weightBytes = Buffer.from('0123456789abcdefghij');
    const configHash = sha256Hex(configBytes);
    const weightHash = sha256Hex(weightBytes);
    const rev = 'b'.repeat(40);

    const modelDir = path.join(modelsRoot, 'wan21');
    await mkdir(modelDir, { recursive: true });
    await writeFile(path.join(modelDir, 'config.json'), configBytes);
    await writeFile(path.join(modelDir, 'weights.safetensors.partial'), weightBytes.subarray(0, 10));
    await writeFile(path.join(modelDir, 'weights.safetensors.partial.meta.json'), JSON.stringify({
      url: `https://huggingface.co/Wan-AI/Wan2.1-T2V-1.3B/resolve/${rev}/weights.safetensors?download=true`,
      revision: rev,
      expectedSize: weightBytes.length,
      expectedSha256: weightHash,
      etag: '"w-etag"'
    }));

    const fetchImpl = async url => {
      const target = String(url);
      if (target.includes('/api/models/')) {
        return new Response(JSON.stringify({
          sha: rev,
          siblings: [
            { rfilename: 'config.json', size: configBytes.length, lfs: { oid: configHash, size: configBytes.length } },
            { rfilename: 'weights.safetensors', size: weightBytes.length, lfs: { oid: weightHash, size: weightBytes.length } },
          ]
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (target.includes('weights.safetensors')) {
        return new Response(weightBytes.subarray(10), {
          status: 206,
          headers: {
            'content-range': `bytes 10-${weightBytes.length - 1}/${weightBytes.length}`,
            etag: '"w-etag"'
          }
        });
      }
      throw new Error('Unexpected fetch: ' + target);
    };

    const progressEvents = [];
    const manager = createLocalModelManager({ modelsRoot, fetchImpl });
    const result = await manager.download({
      modelId: 'wan21',
      onProgress: ev => progressEvents.push(ev),
    });

    const total = configBytes.length + weightBytes.length;
    const expectedResumed = configBytes.length + 10;
    assert.equal(progressEvents[0].resumedBytes, expectedResumed);
    assert.equal(progressEvents[0].completedBytes, expectedResumed);
    assert.equal(progressEvents[0].sessionBytes, 0);
    assert.equal(progressEvents[0].weightsBytes, weightBytes.length);
    assert.equal(progressEvents[0].weightsFiles, 1);
    assert.ok(progressEvents[0].percent > 0 && progressEvents[0].percent < 99.9);

    assert.ok(progressEvents.every(ev => ev.percent <= 99.9));
    const verifying = progressEvents.at(-1);
    assert.equal(verifying.phase, 'verifying');
    assert.equal(verifying.percent, 99.9);
    assert.equal(verifying.sessionBytes, 10);

    assert.equal(result.totalBytes, total);
    assert.equal(result.weightsBytes, weightBytes.length);
    assert.equal(result.weightsFiles, 1);
    assert.equal(result.integrity, 'verified');
    const savedManifest = JSON.parse(await readFile(result.manifestPath, 'utf8'));
    assert.equal(savedManifest.weightsBytes, weightBytes.length);
  } finally { await rm(modelsRoot, { recursive: true, force: true }); }
});
