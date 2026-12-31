'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseLink } = require('../src/download.js');
const picker = require('../src/picker.js');
test('desktop extracts repository, tag and filename without forwarding query or fragment', () => {
  assert.deepEqual(
    parseLink(
      'https://github.com/acme/demo/releases/download/tag%2F2/windows%20x64.zip?token=not-sent#fragment',
      picker
    ),
    { repo: 'acme/demo', tag: 'tag/2', name: 'windows x64.zip' }
  );
  assert.deepEqual(parseLink('https://github.com/acme/demo/releases/latest', picker), {
    repo: 'acme/demo',
    tag: '',
    name: '',
  });
});
test('desktop refuses external links and path traversal', () => {
  for (const s of [
    'https://github.com.fake/acme/demo/releases/download/v1/app',
    'https://github.com/a/b/releases/download/x/%2e%2e',
    'https://github.com/a/b/releases/download/../x',
    'https://github.com/a/b/releases/download/x/a%2Fb',
    'https://github.com/a/b/releases/download/nightly/../v1/app.zip',
    'https://github.com/a/b/releases/latest/download/%2Fapp.zip',
    'https://github.com/a/b/releases/download/v1/bad%E2%80%AE.zip',
  ])
    assert.throws(() => parseLink(s, picker));
});
test('desktop accepts floating asset links and nested tag paths', () => {
  assert.deepEqual(parseLink('https://github.com/a/b/releases/latest/download/app.zip?q=1#x', picker),
    { repo: 'a/b', tag: '', name: 'app.zip' });
  assert.deepEqual(parseLink('https://github.com/a/b/releases/download/nightly/v2/app%20x64.zip', picker),
    { repo: 'a/b', tag: 'nightly/v2', name: 'app x64.zip' });
});
