'use strict';
// This is a coverage count over a second snapshot. It is not an accuracy test.
const picker = require('../src/picker.js');
const data = require('../tests/second-sample.json');
const matrix = [
  ['windows', 'x64'],
  ['macos', 'arm64'],
  ['linux', 'x64'],
];
const output = [];
for (const item of data)
  for (const [os, arch] of matrix) {
    const result = picker.recommend({ assets: item.names.map((name) => ({ name })) }, { os, arch });
    output.push({
      repo: item.project,
      tag: item.tag,
      os,
      arch,
      state: result.state,
      first: result.lead?.asset.name || null,
    });
  }
const counts = {};
for (const r of output) counts[r.state] = (counts[r.state] || 0) + 1;
console.log(
  JSON.stringify(
    {
      projects: data.length,
      files: data.reduce((n, r) => n + r.names.length, 0),
      cases: output.length,
      counts,
      results: output,
    },
    null,
    2
  )
);
