'use strict';
// Local-only browser contract tests. All GitHub, proxy and system edit calls are intercepted.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arch-desktop-'));
const executable =
  process.env.ARCH_BINARY ||
  (process.platform === 'win32' ? './dist/ArchReceipt.exe' : './dist/ArchReceipt');
const proc = spawn(executable, ['--no-open', '--dir', dir]);
const name = 'sample-windows-x64.exe',
  digest = 'sha256:' + 'a'.repeat(64);
const main = async () => {
  const rl = createInterface({ input: proc.stdout });
  let url;
  for await (const line of rl)
    if (line.startsWith('http://127.0.0.1:')) {
      url = line;
      break;
    }
  assert(url);
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
  try {
    for (const width of [1360, 390, 320, 768]) {
      const page = await browser.newPage({ viewport: { width, height: 940 }, isMobile: width < 600 });
      page.setDefaultTimeout(5200);
      const errors = [],
        reqs = [];
      page.on('pageerror', (e) => errors.push(e.message));
      let s = { id: 0 },
        calls = 0;
      await page.route('**/api/**', async (route) => {
        const req = route.request();
        const action = new URL(req.url()).pathname.split('/').pop();
        const body = req.postDataJSON();
        reqs.push(action);
        assert(req.headers()['x-archreceipt']);
        assert(!JSON.stringify(body).includes('do-not-forward'));
        let json = {};
        if (action === 'status' && s.id === 0) return route.continue();
        if (action === 'diagnose') {
          assert(!body.mirrors);
          json = [
            { host: 'github.com', ping: 18.6, https: 60, http: 200 },
            { host: 'api.github.com', ping: -1, https: 125, http: 200 },
          ];
        } else if (action === 'read') {
          assert.equal(body.settings.proxy, 'socks5://127.0.0.1:7890');
          const preview = body.target.repo === 'acme/preview';
          assert.equal(body.allowPreview, preview);
          json = {
            tag_name: preview ? 'v2-beta' : 'v1',
            prerelease: preview,
            assets: [
              { name, size: 10101010, digest },
              { name: 'sample-windows-arm64.exe', size: 10101010, digest },
              { name: 'unsigned.zip', size: 80000 },
            ],
          };
        } else if (action === 'probe') {
          assert(body.mirrors);
          assert.equal(body.target.name, name);
          json = [
            {
              route: 'net',
              host: 'ghproxy.net',
              latency: 54,
              elapsed: 89,
              ping: -1,
              speed: 2900000,
              range: true,
            },
            {
              route: 'direct',
              host: 'github.com',
              latency: 140,
              elapsed: 215,
              ping: -1,
              speed: 1200000,
              range: true,
            },
            {
              route: 'ghproxy',
              host: 'gh-proxy.com',
              latency: 121,
              ping: -1,
              speed: 0,
              error: 'response',
            },
          ];
        } else if (action === 'start') {
          assert.equal(body.route, calls ? 'direct' : 'net');
          s = {
            id: ++calls,
            name,
            size: 10101010,
            received: 5050505,
            reused: calls > 1 ? 5050505 : 0,
            repo: 'acme/test',
            tag: 'v1',
            route: body.route,
            workers: 4,
            state: 'downloading',
          };
          json = s;
        } else if (action === 'pause') {
          s.state = 'paused';
          json = s;
        } else if (action === 'status') {
          if (calls === 2)
            s = {
              ...s,
              received: s.size,
              state: 'done',
              viaAPI: true,
              digest,
              verified: true,
              path: 'Downloads/ArchReceipt/' + name,
            };
          json = s;
        } else if (action === 'hosts') {
          json = {
            path: 'hosts',
            before: '',
            after: '140.82.112.4 github.com',
            revision: 'preview-only',
            changed: true,
          };
        } else if (action === 'apply') {
          assert.equal(body.hosts.revision, 'preview-only');
          json = { backup: 'mock.bak' };
        } else assert.fail('Unexpected action ' + action);
        return route.fulfill({ json });
      });
      await page.goto(url);
      await page.waitForSelector('#startDownload:enabled');
      assert.deepEqual(reqs, ['status']);
      await page.click('#quickPing');
      await page.waitForSelector('#connectivity .netRow');
      assert.match(await page.textContent('#connectivity'), /18.6 ms/);

      await page.click('#networkJump');
      await page.selectOption('#connection', 'manual');
      await page.fill('#proxy', 'socks5://127.0.0.1:7890');
      await page.selectOption('#os', 'windows');
      await page.selectOption('#arch', 'x64');
      await page.fill(
        '#repo',
        'https://github.com/acme/test/releases/download/v1/' + name + '?token=do-not-forward'
      );
      await page.click('#loadRepo');
      await page.waitForFunction((n) => document.querySelector('#selectedAsset').value === n, name);
      assert.equal(await page.inputValue('#selectedAsset'), name);
      assert(await page.isDisabled('#mirror'));
      await page.check('#allowMirrors');
      await page.click('#testRoutes');
      await page.click('[data-route="net"]');
      await page.click('#networkOptions summary');
      await page.click('#startDownload');
      await page.waitForSelector('#pauseDownload:visible');
      await page.click('#pauseDownload');
      await page.waitForSelector('#mirror:enabled');
      await page.selectOption('#mirror', 'direct');
      await page.click('#startDownload');
      await page.waitForSelector('#openDownload:visible');
      assert.match(await page.textContent('#jobStats'), /复用/);
      assert.match(await page.textContent('#jobStats'), /GitHub API/);
      assert.equal(await page.textContent('#jobHash'), digest);
      if (process.env.SHOTS)
        await page.screenshot({
          path: path.join(process.env.SHOTS, 'desktop-' + width + '.png'),
          fullPage: true,
        });
      await page.selectOption('#selectedAsset', 'unsigned.zip');
      assert(await page.isDisabled('#allowMirrors'));
      assert.equal(await page.inputValue('#workers'), '1');
      await page.click('#toTransfer');
      assert.equal(await page.inputValue('#selectedAsset'), name);
      await page.selectOption('#arch', 'arm64');
      assert.equal(await page.inputValue('#selectedAsset'), 'sample-windows-arm64.exe');
      await page.fill('#repo', 'https://github.com/acme/test/releases/latest/download/' + name);
      await page.click('#loadRepo');
      await page.waitForFunction((n) => document.querySelector('#selectedAsset').value === n, name);
      await page.fill('#repo', 'acme/preview');
      await page.click('#loadRepo');
      await page.waitForFunction(() => document.querySelector('#result').textContent.includes('v2-beta'));
      assert.equal(await page.inputValue('#selectedAsset'), '');
      assert(await page.isDisabled('#startDownload'));
      assert.match(await page.textContent('#selectionNote'), /预发布/);
      await page.selectOption('#selectedAsset', 'sample-windows-arm64.exe');
      assert(await page.isEnabled('#startDownload'));
      await page.click('#networkJump');
      await page.fill('#hostIP', '140.82.112.4');
      await page.click('#previewWrite');
      await page.waitForSelector('#hostApply:visible');
      await page.fill('#hostIP', '140.82.112.5');
      assert(await page.isHidden('#hostApply'));
      await page.click('#previewWrite');
      await page.click('#hostApply');
      await page.waitForFunction(() =>
        document.querySelector('#hostPlan').textContent.includes('mock.bak')
      );
      await page.click('#lang');
      assert.equal(await page.textContent('#transferTitle'), 'Accelerated download');
      assert(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        'overflow ' + width
      );
      assert.deepEqual(errors, []);
      await page.close();
      console.log('Passed desktop controls at ' + width + 'px');
    }
  } finally {
    await browser.close();
  }
};
main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => {
    proc.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  });
