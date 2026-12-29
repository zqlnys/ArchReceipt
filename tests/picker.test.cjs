'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const P = require('../src/picker.js');
const { label } = require('../src/labels.js');
const fs = require('node:fs');
const path = require('node:path');
require('../src/samples.js');
test('only a project or a tagged official GitHub URL is accepted', () => {
  assert.deepEqual(P.parseRepo('foo/bar'), { repo: 'foo/bar', tag: '' });
  assert.equal(
    P.apiUrl(P.parseRepo('https://github.com/foo/bar/releases/latest')),
    'https://api.github.com/repos/foo/bar/releases/latest'
  );
  assert.equal(
    P.apiUrl(P.parseRepo('https://github.com/a/b/releases/tag/channel/1.0?x=1')),
    'https://api.github.com/repos/a/b/releases/tags/channel%2F1.0'
  );
  for (const input of [
    'http://github.com/o/r',
    'https://github.com.example/a/b',
    'https://user@github.com/a/b',
    'https://gitlab.com/a/b',
    'owner/..',
    'a/b/releases/tag/../v',
    'a/b/releases/tag/%00',
    'a/b/issues/2',
    '/a/b',
    'file:///tmp/a',
    'https://example/abc/def',
  ])
    assert.throws(() => P.parseRepo(input));
});
test('a trusted URL is reconstructed. The metadata never supplies the destination', () => {
  const release = P.makeRelease('test/project', '1.2+3', [
    { name: 'app#1?.exe', size: 1, browser_download_url: 'https://other.invalid/' },
    { name: '../x' },
    { name: 'a\u202ez' },
    { name: 'b', state: 'new' },
  ]);
  assert.equal(release.assets.length, 1);
  assert.equal(
    release.assets[0].href,
    'https://github.com/test/project/releases/download/1.2%2B3/app%231%3F.exe'
  );
  assert.equal(release.omitted, 3);
  assert.throws(() => P.makeRelease('a/b', '..', []));
});
test('release fetch omits credentials and rejects server redirects', async (t) => {
  const native = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = native;
  });
  globalThis.fetch = async (url, options) => {
    assert.equal(url, 'https://api.github.com/repos/a/b/releases/latest');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    return new Response(
      JSON.stringify({
        tag_name: 'v1',
        assets: [{ name: 'ok.exe', digest: 'sha256:' + 'a'.repeat(64) }],
      })
    );
  };
  const got = await P.fetchRelease('a/b');
  assert.equal(got.assets[0].digest, 'a'.repeat(64));
  globalThis.fetch = async () => new Response('', { status: 403 });
  await assert.rejects(P.fetchRelease('a/b'), /rate/);
  globalThis.fetch = async () => new Response('', { status: 404 });
  await assert.rejects(P.fetchRelease('a/b'), /not-found/);
});
test('common architecture aliases do not confuse x86 and x86_64', () => {
  for (const name of ['tool_x86_64.apk', 'app-win-x86-64.exe', 'x-amd64.zip', 'app-x64.msi'])
    assert.equal(label(name).arch, 'x64');
  for (const name of ['foo-arm64-v8a.apk', 'tool-apple-aarch64.dmg', 'app-ARM-64.deb'])
    assert.equal(label(name).arch, 'arm64');
  assert.equal(label('product-win32-x64.zip').arch, 'x64');
  assert.equal(label('app-darwin-x64.zip').os, 'macos');
  assert.equal(label('app-arm64-x86.zip').ambiguous, true);
});
test('pasted URLs are reduced to inert filenames and sources are ignored', () => {
  const x = P.pasted(
    'https://mirror.example/app-win-x64.exe\nSource code (zip)\napp-win-x64.exe\nfile.sha256'
  );
  assert.equal(x.assets.length, 2);
  assert.ok(x.assets.every((a) => !a.href));
  assert.throws(() => P.pasted(''));
});
test('reject unrelated helpers, metadata and source bundles', () => {
  for (const file of [
    'app-x64-windows-symbols.zip',
    'app-macos-arm64.dmg.sha256',
    'app-sources-linux-x64.tar.gz',
    'app-linux-x64.blockmap',
    'app-arm64-android.apk.asc',
    'app-windows-x86_64-PDBs.zip',
    'app-windows-x64.exe.sig',
    'app-linux-x64.png',
    'app-linux-arm64.deb.zsync',
  ])
    assert.ok(P.classify(file).skip, file);
});
test('the six-APK Flow release needs both ABI and edition', () => {
  const sample = globalThis.ArchSamples['Flow-Tube/Flow'];
  const read = (mode) => P.recommend(sample, { os: 'android', arch: 'arm64', mode });
  assert.equal(read('auto').state, 'tie');
  assert.equal(read('standard').lead.asset.name, 'flow-arm64-v8a.apk');
  assert.equal(read('foss').lead.asset.name, 'flow-foss-arm64-v8a.apk');
});
test('an undecidable name, unsupported CPU or unknown OS cannot become a pick', () => {
  for (const [names, expected] of [
    ['app.exe', 'check'],
    ['app-arm64.exe', 'none'],
    ['app-foo.zip', 'none'],
    ['app-win-x64.exe\napp2-win-x64.exe', 'tie'],
  ])
    assert.equal(P.recommend(P.pasted(names), { os: 'windows', arch: 'x64' }).state, expected);
});
test('extension receives just the project and tag upon a toolbar click', () => {
  const vm = require('node:vm');
  let activate, opened;
  const env = {
    URL,
    ArchPicker: P,
    importScripts: () => {},
    chrome: {
      action: { onClicked: { addListener: (f) => (activate = f) } },
      runtime: { getURL: (p) => 'chrome-extension://test/' + p },
      tabs: { create: (r) => (opened = r.url) },
    },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../extension/extension.js'), 'utf8'), env);
  activate({ url: 'https://github.com/demo/proj/releases/tag/v1?private=1#issue' });
  assert.equal(opened, 'chrome-extension://test/index.html#repo=demo%2Fproj%2Freleases%2Ftag%2Fv1');
  activate({ url: 'https://github.com/demo/proj/issues/58?token=omit' });
  assert.equal(opened, 'chrome-extension://test/index.html#repo=demo%2Fproj');
  activate({ url: 'https://github.com.other.invalid/a/b' });
  assert.equal(opened, 'chrome-extension://test/index.html');
});
