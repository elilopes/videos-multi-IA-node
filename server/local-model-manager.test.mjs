import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, access, rm } from 'node:fs/promises';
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

