'use strict';
// Opt-in black-box check. Never open or execute the downloaded asset.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createInterface } = require('node:readline');
const { setTimeout: delay } = require('node:timers/promises');

const args = new Set(process.argv.slice(2));
for (const v of args) assert(['--mirrors', '--env-proxy'].includes(v), 'Unknown argument ' + v);
const mirrors = args.has('--mirrors');
const settings = { proxy: args.has('--env-proxy') ? 'env' : '' };
const executable = path.resolve(
  process.env.ARCH_BINARY ||
    path.join(__dirname, '..', 'dist', process.platform === 'win32' ? 'ArchReceipt.exe' : 'ArchReceipt')
);
const target = {
  repo: 'sharkdp/bat',
  tag: 'v0.27.0',
  name: 'bat-musl_0.27.0_musl-linux-amd64.deb',
  size: 3394690,
  digest: 'sha256:732cea56a5ba0d3532b6ef654da0af6b682c13c3ee32676e70b5ef34443bfa27',
};
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archreceipt-live-'));
let child, api;

async function open() {
  child = spawn(executable, ['--no-open', '--dir', dir], { stdio: ['ignore', 'pipe', 'inherit'] });
  const lineReader = createInterface({ input: child.stdout });
  const started = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', () => reject(new Error('Desktop program exited before startup')));
    lineReader.on('line', (line) => {
      const match = line.match(/^(http:\/\/127\.0\.0\.1:\d+)\/#session=([a-zA-Z0-9_-]+)$/);
      if (match) resolve(match.slice(1));
    });
  });
  const [origin, secret] = await Promise.race([
    started,
    delay(10000, null, { ref: false }).then(() => {
      throw new Error('Desktop startup timed out');
    }),
  ]);
  api = async (action, body = {}) => {
    const response = await fetch(origin + '/api/' + action, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(60000),
      headers: { Origin: origin, 'Content-Type': 'application/json', 'X-ArchReceipt': secret },
      body: JSON.stringify(body),
    });
    const value = await response.json();
    assert(response.ok, action + ' failed (' + value.error + ')');
    return value;
  };
}
async function close() {
  if (child?.pid && child.exitCode === null && child.signalCode === null) {
    const stopped = once(child, 'exit');
    child.kill();
    await stopped;
  }
  child = null;
}
const request = (route, workers = 4) => ({ target, settings, route, workers, mirrors });
function savedParts() {
  return fs
    .readdirSync(dir)
    .filter((n) => n.startsWith('.parts-'))
    .flatMap((n) => {
      const base = path.join(dir, n);
      return fs
        .readdirSync(base)
        .filter((f) => f.endsWith('.part'))
        .map((f) => path.join(base, f));
    });
}
async function transfer(q, interrupt = false) {
  const initial = await api('start', q);
  let sent = false;
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    const status = await api('status');
    assert.equal(status.id, initial.id);
    if (['done', 'failed', 'paused'].includes(status.state)) return status;
    if (
      interrupt &&
      !sent &&
      status.state === 'downloading' &&
      status.received > 0 &&
      savedParts().length > 0
    ) {
      await api('pause', { id: status.id });
      sent = true;
    }
    await delay(interrupt ? 12 : 100);
  }
  await api('pause', { id: initial.id });
  throw new Error('Transfer timeout');
}
const saved = new Set();
function verify(s, requested) {
  assert.equal(s.state, 'done', s.error || s.state);
  assert(s.verified);
  assert.equal(s.received, target.size);
  assert.equal(s.digest, target.digest);
  assert.equal(fs.realpathSync(path.dirname(s.path)), fs.realpathSync(dir));
  assert(!saved.has(s.path), 'A previous download was overwritten');
  const bytes = fs.readFileSync(s.path);
  assert.equal(bytes.length, target.size);
  assert.equal('sha256:' + createHash('sha256').update(bytes).digest('hex'), target.digest);
  assert.equal(savedParts().length, 0);
  saved.add(s.path);
  console.log(
    JSON.stringify({
      requested,
      actual: s.route,
      viaAPI: !!s.viaAPI,
      workers: s.workers,
      received: s.received,
      reused: s.reused,
      fallback: s.fallback || null,
      file: path.basename(s.path),
      verified: true,
    })
  );
  if (requested !== 'auto') assert.equal(s.route, requested, 'Fell back to another route');
  assert(!s.fallback, 'Unexpected download fallback');
  assert(mirrors || s.route === 'direct', 'Third-party mirror used without opt-in');
  if (!s.reused) assert.equal(s.workers, 4);
}
async function check() {
  await open();
  const info = await api('read', request('direct'));
  const asset = info.assets.find((a) => a.name === target.name);
  assert.equal(info.tag_name, target.tag);
  assert.equal(asset?.size, target.size);
  assert.equal(asset?.digest, target.digest);
  console.log('Pinned release matches the GitHub API', target.digest);
  console.log('HTTPS and ping', JSON.stringify(await api('diagnose', { settings, mirrors })));
  console.log('Route samples', JSON.stringify(await api('probe', request('direct'))));
  const changed = await transfer({ ...request('direct'), target: { ...target, size: target.size + 1 } });
  assert.equal(changed.state, 'failed');
  assert.equal(changed.error, 'changed');
  assert.deepEqual(fs.readdirSync(dir), []);
  console.log('Rejected stale metadata before publication');
  const paused = await transfer(request('direct', 2), true);
  assert.equal(paused.state, 'paused', 'Could not interrupt an active range transfer');
  assert(!fs.existsSync(path.join(dir, target.name)));
  await close();
  const kept = savedParts().reduce((sum, file) => sum + fs.statSync(file).size, 0);
  assert(kept > 0 && kept < target.size, 'A partially completed download was expected');
  console.log('Restarting with', kept, 'bytes of complete ranges');
  await open();
  const resumeRoute = mirrors ? 'ghproxy' : 'direct';
  const resumed = await transfer(request(resumeRoute));
  verify(resumed, resumeRoute);
  assert.equal(resumed.reused, kept);
  // A completed part can still be damaged on disk. Preserve its size so that
  // only the final, independently pinned hash distinguishes it from a good one.
  const again = await transfer(request('direct', 2), true);
  assert.equal(again.state, 'paused');
  const [part] = savedParts();
  assert(part);
  const bytes = fs.readFileSync(part);
  bytes[0] ^= 1;
  fs.writeFileSync(part, bytes);
  const bad = await transfer(request('direct'));
  assert.equal(bad.state, 'failed');
  assert.equal(bad.error, 'checksum');
  assert(bad.reused >= bytes.length);
  assert.equal(savedParts().length, 0);
  assert.deepEqual(fs.readdirSync(dir), [target.name]);
  console.log('Damaged range rejected and discarded. Previous download retained.');
  const routes = mirrors ? ['direct', 'ghproxy', 'net', 'auto'] : ['direct', 'auto'];
  for (const route of routes) verify(await transfer(request(route)), route);
  for (const file of saved)
    assert.equal(
      'sha256:' + createHash('sha256').update(fs.readFileSync(file)).digest('hex'),
      target.digest
    );
  assert.equal(fs.readdirSync(dir).length, saved.size);
  console.log('OK', saved.size, 'separate files, all byte-identical to the pinned release');
}
check()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
