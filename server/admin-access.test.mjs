import test from 'node:test';
import assert from 'node:assert/strict';
import { isAuthorizedAdminEmail, normalizeAdminEmails } from './admin-access.mjs';

test('normalizes and deduplicates administrator email allowlist entries', () => {
  assert.deepEqual(
    normalizeAdminEmails(' LICLOPES@gmail.com ; admin@example.com,liclopes@gmail.com invalid '),
    ['liclopes@gmail.com', 'admin@example.com']
  );
});

test('authorizes only verified Google accounts explicitly listed as administrators', () => {
  const options = { verified: true, adminEmails: 'liclopes@gmail.com,second@example.com' };
  assert.equal(isAuthorizedAdminEmail('LICLOPES@gmail.com', options), true);
  assert.equal(isAuthorizedAdminEmail('second@example.com', options), true);
  assert.equal(isAuthorizedAdminEmail('other@example.com', options), false);
  assert.equal(isAuthorizedAdminEmail('liclopes@gmail.com', { ...options, verified: false }), false);
  assert.equal(isAuthorizedAdminEmail('not-an-email', options), false);
});

test('keeps the previously configured single Google email compatible', () => {
  assert.equal(isAuthorizedAdminEmail('old-admin@example.com', {
    verified: true,
    adminEmails: ['liclopes@gmail.com'],
    legacyEmail: 'OLD-ADMIN@example.com',
  }), true);
});
