import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { normalizeGoogleImageUrl } = require('../lib/utils.ts');

const BASE = 'https://lh3.googleusercontent.com/a/ACg8ocJ_abc-123XYZ';

const cases = [
  ['no size param', BASE, `${BASE}=s96-c`],
  ['existing =s96-c', `${BASE}=s96-c`, `${BASE}=s96-c`],
  ['different size =s100-c', `${BASE}=s100-c`, `${BASE}=s96-c`],
  ['size without crop =s100', `${BASE}=s100`, `${BASE}=s96-c`],
  ['extra flags =s96-c-k-no', `${BASE}=s96-c-k-no`, `${BASE}=s96-c`],
  ['width/height =w200-h200', `${BASE}=w200-h200`, `${BASE}=s96-c`],
  ['legacy a- path', 'https://lh3.googleusercontent.com/a-/AOh14Gh=s50', 'https://lh3.googleusercontent.com/a-/AOh14Gh=s96-c'],
];

for (const [label, input, expected] of cases) {
  test(`Google URL: ${label}`, () => {
    assert.equal(normalizeGoogleImageUrl(input), expected);
  });
}

test('is idempotent', () => {
  const once = normalizeGoogleImageUrl(`${BASE}=s100`);
  assert.equal(normalizeGoogleImageUrl(once), once);
});

test('custom size', () => {
  assert.equal(normalizeGoogleImageUrl(BASE, 200), `${BASE}=s200-c`);
});

for (const [label, input] of [
  ['legacy file-style URL with query', 'https://lh3.googleusercontent.com/-x/AAAA/BBBB/photo.jpg?sz=50'],
  ['legacy file-style URL without query', 'https://lh3.googleusercontent.com/-x/AAAA/s96-c/photo.jpg'],
  ['non-Google URL', 'https://api.dicebear.com/7.x/avataaars/svg?seed=abc'],
  ['lookalike host', 'https://lh3.googleusercontent.com.evil.example/a/x'],
  ['not a URL', 'not a url'],
]) {
  test(`unchanged: ${label}`, () => {
    assert.equal(normalizeGoogleImageUrl(input), input);
  });
}

for (const input of [null, undefined, '']) {
  test(`empty input ${JSON.stringify(input)} returns null`, () => {
    assert.equal(normalizeGoogleImageUrl(input), null);
  });
}
