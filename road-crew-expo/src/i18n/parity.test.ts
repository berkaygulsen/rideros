import assert from 'node:assert/strict';
import test from 'node:test';

import { en } from './en.ts';
import { tr } from './tr.ts';

/**
 * Two dictionaries, one set of keys.
 *
 * i18next falls back to English for a key Turkish is missing, which means a
 * missing Turkish string does not crash -- it ships, and a rider in Kadıköy
 * reads an English sentence in the middle of a Turkish screen. That is a bug
 * nobody reports and nobody notices in review, which is exactly the kind
 * worth a test.
 */
function keysOf(value: unknown, prefix = ''): string[] {
  if (value === null || typeof value !== 'object') {
    return [prefix];
  }
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
    keysOf(child, prefix ? `${prefix}.${key}` : key),
  );
}

test('Turkish and English carry exactly the same keys', () => {
  const trKeys = new Set(keysOf(tr));
  const enKeys = new Set(keysOf(en));

  const missingInTr = [...enKeys].filter((key) => !trKeys.has(key)).sort();
  const missingInEn = [...trKeys].filter((key) => !enKeys.has(key)).sort();

  assert.deepEqual(missingInTr, [], 'keys missing from tr.ts');
  assert.deepEqual(missingInEn, [], 'keys missing from en.ts');
});

test('no string is left empty', () => {
  // An empty string renders as nothing at all, which on a button is a button
  // a rider in gloves cannot identify.
  for (const [name, dict] of [
    ['tr', tr],
    ['en', en],
  ] as const) {
    for (const key of keysOf(dict)) {
      const value = key
        .split('.')
        .reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], dict);
      assert.equal(typeof value, 'string', `${name}.${key} is not a string`);
      assert.notEqual((value as string).trim(), '', `${name}.${key} is empty`);
    }
  }
});
