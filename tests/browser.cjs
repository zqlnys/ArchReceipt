'use strict';
// This suite opens only the locally built product in an isolated test profile.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const executablePath = process.env.CHROMIUM || undefined;
const root = path.resolve(__dirname, '..');
const url = pathToFileURL(path.join(root, 'dist/ArchReceipt.html')).href;
async function checkWidth(page, where) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(overflow <= 1, where + ' overflows by ' + overflow + ' px');
}
async function download(page, trigger) {
  const [file] = await Promise.all([page.waitForEvent('download'), page.click(trigger)]);
  return fs.readFileSync(await file.path(), 'utf8');
}
async function shot(page, file) {
  const dir = process.env.SHOTS;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, file + '.png'), fullPage: true });
}
(async () => {
  const browser = await chromium.launch({ executablePath });
  try {
    for (const width of [1360, 390, 320, 768]) {
      const page = await browser.newPage({
        offline: true,
        viewport: { width, height: width === 1360 ? 905 : 844 },
        isMobile: width < 600,
        hasTouch: width < 600,
        timezoneId: 'UTC',
      });
      const errors = [],
        external = [];
      page.setDefaultTimeout(5500);
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => {
        if (
          m.location().url === 'https://api.github.com/repos/demo/preview/releases/latest' &&
          m.text().includes('404')
        ) return; // Intentional missing stable release below.
        if (m.type() === 'error') errors.push(m.text().slice(0, 130));
      });
      page.on('request', (req) => {
        if (req.url().startsWith('http')) external.push(req.url());
      });
      await page.goto(url);
      assert.match(await page.textContent('#winningName'), /windows-x86-64\.exe/);
      const suffix = width === 1360 ? '' : '-' + width;
      await checkWidth(page, 'Home');
      await shot(page, 'archreceipt' + suffix);
      await page.click('#makeTable');
      await checkWidth(page, 'README table');
      assert.match(
        await download(page, '#saveTable'),
        /github\.com\/localsend\/localsend\/releases\/download\//
      );
      await page.click('#closeTable');
      await page.click('#exclusions');
      assert.equal(await page.locator('.asset').count(), 20);
      await page.fill('#filter', 'arm64');
      assert.ok((await page.locator('.asset').count()) > 0);
      await page.click('[data-sample="Flow-Tube/Flow"]');
      assert.match(await page.textContent('#result'), /FOSS/);
      await page.selectOption('#mode', 'foss');
      assert.equal(await page.textContent('#winningName'), 'flow-foss-arm64-v8a.apk');
      await page.click('#lang');
      await checkWidth(page, 'Flow in English');
      await page.click('[data-sample="obsproject/obs-studio"]');
      assert.match(await page.textContent('#winningName'), /Apple\.dmg/);
      await page.click('#sourceMode');
      await page.fill(
        '#paste',
        'tool-windows-x64.exe\ntool-windows-arm64.exe\nSource code (zip)\nabc.txt'
      );
      await page.selectOption('#os', 'windows');
      await page.selectOption('#arch', 'x64');
      await page.click('#useList');
      assert.equal(await page.textContent('#winningName'), 'tool-windows-x64.exe');
      await page.click('#result [data-audit]');
      assert.match(await page.textContent('#reference'), /windows-x64/);
      await page.setInputFiles('#files', {
        name: 'tool-windows-x64.exe',
        mimeType: 'application/octet-stream',
        buffer: Buffer.from('not a native program'),
      });
      await page.waitForSelector('.auditRow');
      assert.match(await page.textContent('.auditRow'), /No supported native header/);
      await page.click('#demoAudit');
      await page.waitForFunction(() => document.querySelectorAll('.auditRow').length === 4);
      assert.equal(await page.locator('.auditRow .mismatch').count(), 2);
      assert.equal(await page.locator('.auditRow .match').count(), 2);
      await checkWidth(page, 'Audit in English');
      await page.click('#lang');
      await shot(page, 'archreceipt-audit' + suffix);
      await page.click('#targets summary');
      await page.check('#matrix [value="windows-arm64"]');
      assert.match(await page.textContent('#missing'), /windows-arm64/);
      const report = JSON.parse(await download(page, '#json'));
      assert.equal(report.count.mismatch, 2);
      assert.equal(report.example, true);
      assert.deepEqual(report.missing, ['windows-arm64']);
      assert.match(await download(page, '#markdown'), /wrong-cpu/);
      await page.uncheck('#matrix [value="windows-arm64"]');
      await page.click('#clear');
      assert.equal(await page.isHidden('#output'), true);
      await page.click('#chooseTab');
      // A checksum file is a local reference, never a network source.
      const name = 'demo-linux-x64';
      const bytes = Buffer.from(require('../src/fixtures.js').elf());
      const sum = require('node:crypto').createHash('sha256').update(bytes).digest('hex');
      const list = (text) => page.setInputFiles('#listFile', {
        name: 'SHA256SUMS.txt', mimeType: 'text/plain', buffer: Buffer.from(text),
      });
      await page.selectOption('#os', 'linux');
      await page.selectOption('#arch', 'x64');
      await list(sum + '  ' + name + '\r\n');
      await page.waitForFunction((n) => document.querySelector('#winningName')?.textContent === n, name);
      await checkWidth(page, 'Checksum import');
      assert.equal(await page.locator('#result a').count(), 0);
      assert(await page.isHidden('#authorTools'));
      await page.click('#result [data-audit]');
      assert.match(await page.textContent('#reference'), /本地清单/);
      for (const changed of [false, true]) {
        const buffer = Buffer.from(bytes);
        if (changed) buffer[buffer.length - 1] ^= 1;
        await page.setInputFiles('#files', { name, mimeType: 'application/octet-stream', buffer });
        const verdict = changed ? 'mismatch' : 'match';
        await page.waitForSelector('.hash.' + verdict);
        const audit = JSON.parse(await download(page, '#json'));
        assert.equal(audit.ok, !changed, JSON.stringify(audit));
        assert.equal(audit.records[0].reference.source, 'pasted');
        assert.equal(audit.records[0].digestCheck, verdict);
        assert.equal(audit.records[0].status, verdict);
        if (changed) assert.deepEqual(audit.records[0].covered, []);
        await checkWidth(page, 'Local checksum comparison');
      }
      await page.click('#clear');
      await page.click('#chooseTab');
      await list(sum + '  ' + name + '\n' + 'b'.repeat(64) + ' *' + name);
      await page.waitForSelector('#status:visible:has-text("多个 SHA-256")');
      assert.match(await page.textContent('#status'), /多个 SHA-256/);
      assert.equal(await page.locator('#winningName').count(), 0);
      await list(Buffer.alloc(1000001));
      await page.waitForFunction(() => document.querySelector('#status').textContent.includes('1 MB'));
      await page.selectOption('#os', 'windows');
      await page.selectOption('#arch', 'x64');
      await page.fill('#paste', '<img src=x onerror=bad>-windows-x64.exe');
      await page.click('#useList');
      assert.equal(await page.locator('#result img').count(), 0);
      await page.goto(url + '#repo=demo%2Fexample');
      await page.reload();
      assert.equal(await page.inputValue('#repo'), 'demo/example');
      assert.equal(await page.locator('#winningName').count(), 0);
      await checkWidth(page, 'Repository prefill');
      if (width === 1360) {
        const hash = require('node:crypto').createHash('sha256').update('abc').digest('hex');
        // No live network request. Deliver a controlled release from the test harness.
        await page.route('https://api.github.com/repos/demo/example/releases/latest', (route) =>
          route.fulfill({
            status: 200,
            headers: { 'Access-Control-Allow-Origin': '*' },
            json: {
              tag_name: 'v1',
              assets: [{ name: 'tool-windows-x64.exe', digest: 'sha256:' + hash, size: 3 }],
            },
          })
        );
        await page.selectOption('#arch', 'x64');
        await page.click('#loadRepo');
        await page.waitForSelector('#winningName');
        assert.equal(
          await page.getAttribute('#result a', 'href'),
          'https://github.com/demo/example/releases/download/v1/tool-windows-x64.exe'
        );
        assert.deepEqual(external.splice(0), [
          'https://api.github.com/repos/demo/example/releases/latest',
        ]);
        await page.click('#result [data-audit]');
        for (const [text, state] of [
          ['abc', 'match'],
          ['abd', 'mismatch'],
        ]) {
          await page.setInputFiles('#files', {
            name: 'tool-windows-x64.exe',
            mimeType: 'application/octet-stream',
            buffer: Buffer.from(text),
          });
          await page.waitForSelector('.hash.' + state);
        }
        await page.click('#chooseTab');
        const base = 'https://api.github.com/repos/demo/preview/releases';
        const headers = { 'Access-Control-Allow-Origin': '*' };
        await page.route(base + '**', (route) => {
          if (route.request().url() === base + '/latest')
            return route.fulfill({ status: 404, headers, json: {} });
          return route.fulfill({ headers, json: [{
            tag_name: 'v1-beta', prerelease: true, assets: [{ name: 'test-win-x64.exe', size: 32 }],
          }] });
        });
        await page.fill('#repo', 'demo/preview');
        await page.click('#loadRepo');
        await page.waitForFunction(() => document.querySelector('#result').textContent.includes('v1-beta'));
        assert.match(await page.textContent('#result'), /预发布/);
        assert.equal(await page.locator('#result a[href*="/download/"]').count(), 0);
        assert.deepEqual(external.splice(0), [base + '/latest', base + '?per_page=1']);
        await page.fill('#repo', 'https://untrusted.example/user/project');
        await page.click('#loadRepo');
        await page.waitForSelector('#status');
        assert.match(await page.textContent('#status'), /owner\/repo/);
      }
      assert.deepEqual(errors, []);
      assert.deepEqual(external, []);
      console.log('Passed offline browser flow at ' + width + 'px');
      await page.close();
    }
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
