'use strict';
// Run after npm run build with a browser that supports loading unpacked MV3 extensions.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const dir = path.resolve(__dirname, '../dist/extension');
(async () => {
  const context = await chromium.launchPersistentContext('', {
    headless: true,
    channel: 'chromium',
    ignoreDefaultArgs: ['--disable-extensions'],
    executablePath: process.env.CHROMIUM || undefined,
    args: ['--disable-extensions-except=' + dir, '--load-extension=' + dir],
  });
  try {
    const worker =
      context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker', { timeout: 10000 }));
    const prefix =
      new URL(worker.url()).origin === 'null'
        ? worker.url().split('/').slice(0, 3).join('/')
        : new URL(worker.url()).origin;
    const page = await context.newPage(),
      errors = [],
      network = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (r) => {
      if (r.url().startsWith('http')) network.push(r.url());
    });
    await page.goto(prefix + '/index.html#repo=project%2Fdemo');
    assert.equal(await page.inputValue('#repo'), 'project/demo');
    await page.click('[data-sample="localsend/localsend"]');
    assert.match(await page.textContent('#winningName'), /windows-x86-64.exe/);
    await page.click('#auditTab');
    await page.click('#demoAudit');
    await page.waitForSelector('.auditRow', { timeout: 5000 });
    assert.equal(await page.locator('.auditRow .mismatch').count(), 2);
    assert.deepEqual(errors, []);
    assert.deepEqual(network, []);
    console.log('Unpacked MV3 loaded. Prefill, offline picker and audit passed.');
  } finally {
    await context.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
