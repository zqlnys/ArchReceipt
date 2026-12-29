'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const zlib = require('node:zlib');
const A = require('../src/core.js');
const { mach, elf, zip, demo } = require('../src/fixtures.js');
const { identify } = require('../src/native.js');
const { crc32 } = require('../src/archives.js');
const audit = async (name, data, target = '') => A.verdict(await A.inspect(name, data), target);
function pe(machine = 0x8664, managed = false) {
  const b = Buffer.alloc(512);
  b.write('MZ');
  b.writeUInt32LE(128, 60);
  b.write('PE', 128);
  b.writeUInt16LE(machine, 132);
  const x86 = machine === 0x14c;
  b.writeUInt16LE(x86 ? 224 : 240, 148);
  b.writeUInt16LE(2, 150);
  b.writeUInt16LE(x86 ? 0x10b : 0x20b, 152);
  if (managed) {
    const p = 152 + (x86 ? 92 : 108);
    b.writeUInt32LE(16, p);
    b.writeUInt32LE(4096, p + 4 + 14 * 8);
  }
  return b;
}
function fat() {
  const b = Buffer.alloc(240);
  b.writeUInt32BE(0xcafebabe);
  b.writeUInt32BE(2, 4);
  for (const [i, machine] of [0x1000007, 0x100000c].entries()) {
    const p = 8 + i * 20,
      n = 64 + 80 * i,
      piece = mach(machine);
    b.writeUInt32BE(machine, p);
    b.writeUInt32BE(n, p + 8);
    b.writeUInt32BE(piece.length, p + 12);
    b.set(piece, n);
  }
  return b;
}
function tar(name, data) {
  const b = Buffer.alloc(512 + Math.ceil(data.length / 512) * 512 + 1024);
  b.write(name);
  b.write('0000755\0', 100);
  b.write(data.length.toString(8).padStart(11, '0') + '\0', 124);
  b.fill(32, 148, 156);
  b[156] = 48;
  b.write('ustar\0', 257);
  const sum = b.subarray(0, 512).reduce((a, v) => a + v, 0);
  b.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
  b.set(data, 512);
  return b;
}
function deflated(name, data) {
  const compressed = zlib.deflateRawSync(data),
    b = Buffer.from(zip([[name, compressed]]));
  const cd = b.readUInt32LE(b.length - 6);
  b.writeUInt16LE(8, 8);
  b.writeUInt16LE(8, cd + 10);
  b.writeUInt32LE(data.length, 22);
  b.writeUInt32LE(data.length, cd + 24);
  b.writeUInt32LE(crc32(data), 14);
  b.writeUInt32LE(crc32(data), cd + 16);
  return b;
}
test('ZIP CRC-32 known check', () => assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926));
test('ELF identifies x86, ARM, RISC-V and big endian PPC', () => {
  for (const [machine, expected] of [
    [62, 'x64'],
    [183, 'arm64'],
    [3, 'x86'],
    [40, 'arm'],
    [243, 'riscv64'],
  ])
    assert.deepEqual(identify(elf(machine)).arch, [expected]);
  assert.deepEqual(identify(elf(21, 2, false)).arch, ['ppc64']);
});
test('PE reads a bounded subarray, not a parent buffer', async () => {
  const b = Buffer.concat([Buffer.alloc(7), pe()]).subarray(7);
  assert.equal((await audit('my-windows-x64.exe', b)).status, 'match');
  assert.equal((await audit('my-arm64.exe', b)).reason, 'wrong-cpu');
  assert.equal((await audit('app.exe', pe(0xaa64), 'windows-arm64')).status, 'match');
  assert.equal((await audit('app-x86.exe', pe(0x14c, true))).reason, 'managed-pe');
});
test('missing labels require confirmation and conflicting manual targets cannot turn green', async () => {
  const r = await A.inspect('tool.exe', pe());
  assert.equal(A.verdict(r).reason, 'unlabelled');
  assert.equal(A.verdict(r, 'windows-x64').status, 'match');
  assert.equal((await audit('tool-linux-x64', elf(), 'windows-x64')).reason, 'wrong-label');
  assert.throws(() => A.parseTarget('windows-x64-extra'));
  assert.equal((await audit('tool-arm64-amd64.zip', zip([['tool', elf()]]))).reason, 'ambiguous');
});
test('universal Mach-O requires real non-overlapping slices', async () => {
  const b = fat(),
    x = await audit('Thing-macos-universal2', b);
  assert.equal(x.status, 'match');
  assert.deepEqual(x.observed, ['macos-x64+arm64']);
  assert.equal(A.report([x], ['macos-x64', 'macos-arm64']).ok, true);
  b.writeUInt32BE(64, 36);
  assert.equal((await audit('Thing-macos-universal', b)).reason, 'invalid-header');
  assert.equal(identify(Buffer.from('cafebabe0000003d', 'hex')), null);
});
test('iOS device is distinct from the simulator', async () => {
  const bundle = (m) => zip([['Payload/Test.app/Test', mach(0x100000c, m)]]);
  assert.equal((await audit('Example-arm64.ipa', bundle(2))).status, 'match');
  assert.equal((await audit('Example-arm64.ipa', bundle(7))).reason, 'wrong-os');
  assert.equal((await audit('app-arm64.ipa', zip([['test', mach(0x100000c, 2)]]))).reason, 'no-main');
});
test('APK ABI folders checked independently, label mismatch blocks coverage', async () => {
  const data = zip([
    ['lib/arm64-v8a/libtool.so', elf(183, 3)],
    ['lib/x86_64/libtool.so', elf(62, 3)],
  ]);
  const r = await audit('demo.apk', data);
  assert.equal(r.reason, 'abi-ok');
  assert.deepEqual(r.covered, ['android-arm64', 'android-x64']);
  assert.equal(
    (await audit('demo.apk', zip([['lib/arm64-v8a/libtool.so', elf()]]))).reason,
    'wrong-abi'
  );
  assert.equal((await audit('demo.apk', zip([['classes.dex', Buffer.from('dex')]]))).status, 'review');
});
test('classic ZIP and deflated data preserve inner names', async () => {
  const r = await audit('tool_linux_amd64.zip', deflated('build/应用', elf()));
  assert.equal(r.status, 'match');
  assert.equal(r.files[0].path, 'build/应用');
});
test('mixed payloads and nested archives never pass silently', async () => {
  const mixed = zip([
    ['a', elf()],
    ['b', elf(183)],
  ]);
  assert.equal((await audit('tool-linux-x64.zip', mixed)).reason, 'mixed-cpu');
  const outer = zip([
    ['a', elf()],
    ['b', mixed],
  ]);
  assert.equal((await audit('tool-linux-x64.zip', outer)).reason, 'nested');
});
test('damaged ZIPs and untrusted paths are blocked without extracting', async () => {
  const d = zip([['x', elf()]]);
  d[35] ^= 1;
  assert.equal((await audit('tool.zip', d)).reason, 'checksum');
  assert.equal((await audit('tool.zip', d.slice(0, -30))).reason, 'bad-archive');
  for (const path of ['../x', '/absolute', 'D:\\x', 'a/../../x', 'x\u202e.apk'])
    assert.equal((await audit('tool.zip', zip([[path, elf()]]))).reason, 'path');
  assert.equal(
    (
      await audit(
        'tool.zip',
        zip([
          ['x', elf()],
          ['x', elf()],
        ])
      )
    ).reason,
    'duplicate'
  );
  const oversized = Buffer.from(zip([['x', elf()]])),
    cd = oversized.readUInt32LE(oversized.length - 6);
  oversized.writeUInt32LE(A.limits.expanded + 1, cd + 24);
  assert.equal((await audit('tool.zip', oversized)).reason, 'limit');
});
test('gzip, tar.gz and tar validate checksums', async () => {
  const t = tar('bin/tool', elf(183));
  for (const [name, data] of [
    ['tool-linux-arm64.tgz', zlib.gzipSync(t)],
    ['tool-linux-arm64.tar', t],
    ['tool-linux-arm64.gz', zlib.gzipSync(elf(183))],
  ])
    assert.equal((await audit(name, data)).status, 'match');
  t[30] ^= 1;
  assert.equal((await audit('tool.tar', t)).reason, 'checksum');
});
test('truncated headers, objects and random text are inconclusive', async () => {
  for (const buf of [
    elf().slice(0, 15),
    mach().slice(0, 20),
    pe().slice(0, 160),
    elf(62, 1),
    Buffer.from('hello'),
  ])
    assert.equal((await audit('tool-linux-x64', buf)).status, 'review');
  assert.equal((await audit('tool-macos-x64', elf())).reason, 'wrong-os');
});
test('cross-platform release fixture catches the two wrong builds', async () => {
  const rows = await Promise.all(demo().map((x) => audit(x.name, x.bytes)));
  const r = A.report(rows, ['linux-arm64', 'linux-x64', 'macos-arm64', 'macos-x64']);
  assert.deepEqual(r.count, { match: 2, mismatch: 2, review: 0 });
  assert.deepEqual(r.missing, ['linux-arm64', 'macos-x64']);
  assert.equal(r.ok, false);
  assert.equal(A.report([]).ok, false);
  assert.equal(A.report(rows.slice(2), ['windows-x64']).ok, false);
});
test('Markdown report carries no active user markup', async () => {
  const r = await audit('x|![a](test)<b>_linux-x64', elf());
  const md = A.markdown(A.report([r]));
  assert.equal(md.includes('<b>'), false);
  assert.equal(md.includes('![a]'), false);
});
test('CLI exit codes and machine-readable reports', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archreceipt-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const exe = path.resolve(__dirname, '../bin/archreceipt.cjs');
  const run = (...args) => spawnSync(process.execPath, [exe, ...args], { cwd: tmp, encoding: 'utf8' });
  fs.writeFileSync(path.join(tmp, 'app.exe'), pe());
  const success = run('--json', '--target', 'windows-x64', 'app.exe');
  assert.equal(success.status, 0);
  assert.equal(JSON.parse(success.stdout).ok, true);
  assert.equal(run('--target', 'windows-arm64', 'app.exe').status, 1);
  assert.equal(run('--target', 'wrong', 'app.exe').status, 2);
  assert.equal(run('missing.exe').status, 2);
  assert.equal(run('--json', '--markdown', 'app.exe').status, 2);
  assert.equal(run('--markdown', 'app.exe').status, 1);
});
