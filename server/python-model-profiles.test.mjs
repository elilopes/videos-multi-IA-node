import test from 'node:test';
import assert from 'node:assert/strict';
import { resolvePythonModelProfile, listPythonModelProfiles } from './python-model-profiles.mjs';

test('every locally catalogued video model has an explicit Python family profile', () => {
  const ids = [
    'wan21','wan21-14b','wan22','wan22-14b','ltx096','ltx098','ltx2','ltx23',
    'minimax-h3','onlyflow','hunyuan13','hunyuan15','mochi','pyramid','pyramid-mini',
    'opensora','cog2','cog5','cog15','svd','skyv1','skyv2','skyv3','skya','skya1'
  ];
  for (const id of ids) {
    const profile = resolvePythonModelProfile(id);
    assert.ok(profile.family, id);
    assert.ok(profile.profileId.startsWith('video-'), id);
    assert.ok(profile.packages.includes('diffusers>=0.32'), id);
    assert.ok(profile.imports.includes('torch'), id);
    assert.ok(profile.imports.length >= 5, id);
  }
});

test('family profiles are deduplicated and stable', () => {
  const wan = resolvePythonModelProfile('wan21');
  const wan14 = resolvePythonModelProfile('wan21-14b');
  assert.equal(wan.profileId, wan14.profileId);
  assert.equal(new Set(wan.packages).size, wan.packages.length);
  assert.equal(new Set(wan.imports).size, wan.imports.length);
  assert.ok(listPythonModelProfiles().includes('wan'));
});

test('unknown models fail closed instead of receiving a generic dependency guess', () => {
  assert.throws(() => resolvePythonModelProfile('unknown-video-model'), error => error.code === 'PYTHON_MODEL_PROFILE_UNKNOWN');
});
