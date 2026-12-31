'use strict';
// Offline check of a complete ArchReceipt release. Never run the artifacts.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const picker = require('../src/picker.js');
const core = require('../src/core.js');

const dir = path.resolve(process.argv[2] || 'beta');
const read = (name) => fs.readFileSync(path.join(dir, name));
const targets = new Map();
for (const system of ['Windows', 'Linux', 'macOS']) {
  for (const arch of ['x64', 'arm64']) {
    const prefix = 'ArchReceipt-' + system + '-' + arch;
    const target = { os: system.toLowerCase(), arch };
    targets.set(prefix + '.zip', target);
    if (system === 'Windows') targets.set(prefix + '.exe', target);
  }
}

async function check() {
  const list = picker.pasted(read('SHA256SUMS.txt').toString('utf8'));
  const expected = [
    ...targets.keys(), 'ArchReceipt-extension.zip', 'ArchReceipt-source.zip', 'ArchReceipt.html',
  ];
  assert.deepEqual(list.assets.map((a) => a.name).sort(), expected.sort());
  const records = [];
  for (const { name, digest, href } of list.assets) {
    assert.equal(href, '');
    const bytes = read(name);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), digest, name);
    const device = targets.get(name);
    if (!device) continue;
    const mode = name.endsWith('.zip') ? 'archive' : 'auto';
    const pick = picker.recommend(list, { ...device, mode });
    assert.equal(pick.state, 'pick', name);
    assert.equal(pick.lead.asset.name, name);
    const result = core.verdict(await core.inspect(name, bytes), core.target(device));
    assert.equal(result.status, 'match', name + ' ' + result.reason);
    records.push(result);
  }
  const required = [...new Set(Array.from(targets.values(), core.target))];
  const report = core.report(records, required);
  assert.ok(report.ok);
  console.log('SHA-256 checked for %d files. %d packages match %d targets.',
    list.assets.length, records.length, required.length);
}

check().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
