'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const picker = require('../src/picker.js');
const fixtures = require('./release-names.json');
const cases = require('./decisions.json');
for (const [i, os, arch, mode, state, wanted] of cases) {
  const { project, names } = fixtures[i];
  test([project, os, arch || 'unknown', mode, '→', state].join(' '), () => {
    const result = picker.recommend({ assets: names.map((name) => ({ name })) }, { os, arch, mode });
    assert.equal(
      result.state,
      state,
      'Expected ' + state + ' but got ' + result.state + ' for ' + (result.lead?.asset.name || '—')
    );
    if (wanted) assert.equal(result.lead.asset.name, wanted);
  });
}
