import assert from 'node:assert/strict';
import { test } from 'node:test';

import { normalizeCode, parseJoinPayload } from './join.ts';

test('normalizeCode keeps only the server alphabet', () => {
  assert.equal(normalizeCode(' ab2cd3 '), 'AB2CD3');
  // 0, 1, I and O are not in the alphabet: they are the ones people misread.
  assert.equal(normalizeCode('A0B1I-OC2D3'), 'ABC2D3');
  assert.equal(normalizeCode('AB2CD3EXTRA'), 'AB2CD3');
});

test('parseJoinPayload accepts a code, a deep link or an invite URL', () => {
  assert.equal(parseJoinPayload('AB2CD3'), 'AB2CD3');
  assert.equal(parseJoinPayload('rideros://join/AB2CD3'), 'AB2CD3');
  assert.equal(parseJoinPayload('https://rideros.com.tr/join/ab2cd3'), 'AB2CD3');
  assert.equal(parseJoinPayload('https://rideros.com.tr/join/AB2CD3?utm=qr'), 'AB2CD3');
});

test('parseJoinPayload rejects anything that is not a full code', () => {
  assert.equal(parseJoinPayload('AB2C'), null);
  assert.equal(parseJoinPayload('https://example.com/'), null);
  assert.equal(parseJoinPayload(''), null);
});
