#!/usr/bin/env node
'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const api = require('../src/core.js');
const help = `ArchReceipt ${require('../package.json').version}
  archreceipt [--expect linux-arm64,macos-x64] [--json|--markdown] FILE...
  archreceipt --target windows-x64 App.exe

Supported native headers include PE, ELF and Mach-O.
Supported containers include ZIP, IPA, APK, TAR, TGZ and GZIP.
Use --target once for a single file. It cannot override a conflicting name.
Exit 0 = checks passed, 1 = mismatch or inconclusive, 2 = usage or file error.
`;
function usage(message) {
  const err = new Error(message);
  err.usage = true;
  throw err;
}
function parse(argv) {
  const paths = [],
    expected = [];
  let mode = 'text',
    target = '',
    end = false;
  for (let i = 0; i < argv.length; i++) {
    let arg = argv[i];
    if (!end && arg === '--') {
      end = true;
      continue;
    }
    if (!end && arg.startsWith('-')) {
      if (arg === '-h' || arg === '--help') return { help: true };
      if (arg === '--json' || arg === '--markdown') {
        if (mode !== 'text') usage('Choose one output format.');
        mode = arg.slice(2);
      } else if (arg === '--expect' || arg === '--target') {
        const value = argv[++i];
        if (!value) usage('Missing value for ' + arg);
        if (arg === '--expect') expected.push(...value.split(','));
        else if (target) usage('Only one --target is allowed.');
        else target = value;
      } else usage('Unknown option.');
    } else paths.push(arg);
  }
  if (!paths.length || (target && paths.length !== 1)) usage('Check the file count.');
  try {
    [...expected, ...(target ? [target] : [])].forEach(api.parseTarget);
  } catch {
    usage('Use canonical targets such as macos-arm64, windows-x64, linux-arm64.');
  }
  return { paths, expected, mode, target };
}
async function read(file) {
  const name = path.basename(file);
  try {
    const info = await fs.stat(file);
    if (!info.isFile()) return api.failed(name, 0, 'not-file');
    if (info.size > api.limits.file) return api.failed(name, info.size, 'limit');
    return await api.inspect(name, await fs.readFile(file));
  } catch {
    return api.failed(name, 0);
  }
}
async function main() {
  const { paths, expected, mode, target, help: wantHelp } = parse(process.argv.slice(2));
  if (wantHelp) {
    process.stdout.write(help);
    return;
  }
  const results = [];
  for (const file of paths) results.push(api.verdict(await read(file), target));
  const report = api.report(results, expected);
  if (mode === 'json') console.log(JSON.stringify(report, null, 2));
  else if (mode === 'markdown') process.stdout.write(api.markdown(report));
  else {
    for (const r of results) {
      console.log(
        '[' +
          r.status.toUpperCase() +
          '] ' +
          r.name +
          '  ' +
          (r.expected || '—') +
          ' → ' +
          (r.observed.join(', ') || '—') +
          '  ' +
          r.reason
      );
      for (const f of r.files)
        console.log('   ' + f.path + '  ' + f.format + '  ' + f.arch.join('+') + '  ' + f.detail);
    }
    if (report.missing.length) console.log('Missing  ' + report.missing.join(', '));
  }
  process.exitCode = results.some((r) => ['read', 'not-file'].includes(r.reason))
    ? 2
    : report.ok
      ? 0
      : 1;
}
main().catch((err) => {
  process.stderr.write(err.usage ? err.message + '\n' + help : 'Unable to inspect these files.\n');
  process.exitCode = 2;
});
