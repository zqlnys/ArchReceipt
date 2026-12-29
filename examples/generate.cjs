'use strict';
const { mkdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const demo = require('../src/fixtures.js').demo();
const dest = join(__dirname, '../dist/examples');
mkdirSync(dest, { recursive: true });
for (const sample of demo) writeFileSync(join(dest, sample.name), sample.bytes);
console.log('Wrote ' + demo.length + ' inert archives to dist/examples');
