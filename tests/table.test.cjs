'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const P = require('../src/picker.js');
const { table } = require('../src/table.js');
require('../src/samples.js');
function snapshot(repo) {
  const data = globalThis.ArchSamples[repo];
  return P.makeRelease(repo, data.tag, data.assets, 'sample');
}
test('download links are pinned to the release, include no signed API URLs and flag sample snapshots', () => {
  const r = snapshot('localsend/localsend');
  for (const a of r.assets) a.href = 'https://wrong.invalid/';
  const text = table(r, [], true).markdown;
  assert.match(text, /Example snapshot/);
  assert.match(text, /github\.com\/localsend\/localsend\/releases\/download\/v1\.19\.1/);
  assert.doesNotMatch(text, /wrong\.invalid|LocalSend-CLI|\.dmg\]\(/);
  assert.throws(() => table(P.pasted('a-win-x64.exe')), /public-release-only/);
});
test('no direct links for tied Android editions, debug APKs and unsigned install paths', () => {
  for (const repo of ['Flow-Tube/Flow', 'termux/termux-app']) {
    const rows = table(snapshot(repo)).items;
    assert.ok(rows.length > 0);
    assert.ok(rows.every((r) => r.manual));
  }
  assert.equal(
    table(P.makeRelease('team/tool', 'v1', [{ name: 'app-arm64.ipa' }])).items[0].manual,
    true
  );
});
test('a known disagreement suppresses the direct link. A digest and header can be marked as checked', () => {
  const r = P.makeRelease('team/tool', 'v1', [
    { name: 'tool-windows-x64.exe', digest: 'sha256:' + 'a'.repeat(64) },
  ]);
  const bad = {
    name: r.assets[0].name,
    status: 'mismatch',
    digestCheck: 'match',
    sha256: 'a'.repeat(64),
  };
  assert.ok(table(r, [bad]).items[0].manual);
  const good = { ...bad, status: 'match' };
  assert.match(table(r, [good], true).markdown, /Header and SHA-256 checked/);
  assert.doesNotMatch(
    table(r, [{ ...good, sha256: 'b'.repeat(64) }], true).markdown,
    /Header and SHA-256 checked/
  );
});
test('Markdown delimiters are escaped in visible labels and URL components', () => {
  const r = P.makeRelease('owner/project', 'v1(2)', [{ name: '[abc](x)@me|<tag>-win-arm64.exe' }]);
  const output = table(r).markdown;
  assert.doesNotMatch(output, /\[abc\]\(x\)|<tag>|@me/);
  assert.match(output, /%28/);
});
