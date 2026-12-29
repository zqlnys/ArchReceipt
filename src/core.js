(function (root, create) {
  'use strict';
  if (typeof module === 'object' && module.exports)
    module.exports = create(require('./native.js'), require('./archives.js'), require('./labels.js'));
  else root.ArchReceipt = create(root.ArchNative, root.ArchArchives, root.ArchLabels);
})(globalThis, function (native, archives, labels) {
  'use strict';
  const { label, parseTarget, target, uniq } = labels;
  const limits = archives.limits;
  const knownErrors = [
    'invalid-header',
    'bad-archive',
    'checksum',
    'path',
    'duplicate',
    'limit',
    'decoder',
    'zip64',
    'zip-method',
    'tar-special',
  ];
  const clean = (str) => String(str).replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '�');
  const bare = (path) => clean(path).split(/[\\/]/).pop();
  const abiNames = {
    'arm64-v8a': 'arm64',
    'armeabi-v7a': 'arm',
    armeabi: 'arm',
    x86_64: 'x64',
    x86: 'x86',
    riscv64: 'riscv64',
  };
  function compatible(actual, expected) {
    return (
      actual === expected ||
      (actual === 'elf' && ['linux', 'android'].includes(expected)) ||
      (actual === 'apple' && ['ios', 'macos'].includes(expected))
    );
  }
  function covers(arches, arch, os) {
    if (arch === 'universal' && os === 'macos')
      return arches.includes('arm64') && arches.includes('x64');
    return arches.includes(arch);
  }
  function failed(name, size, issue = 'read') {
    return {
      name: bare(name),
      size,
      format: '—',
      label: label(bare(name)),
      entries: 0,
      files: [],
      issues: [issue],
    };
  }
  async function inspect(name, bytes) {
    name = bare(name);
    const rec = {
      name,
      size: bytes.byteLength,
      format: '—',
      label: label(name),
      entries: 0,
      files: [],
      issues: [],
    };
    try {
      rec.format = await archives.inspect(bytes, name, (path, data) => {
        rec.entries++;
        if (/^__MACOSX\//.test(path)) return;
        if (archives.type(data)) {
          rec.issues.push('nested');
          return;
        }
        const file = native.identify(data);
        if (!file) return;
        if (rec.files.length >= limits.native) throw new Error('limit');
        const abi = path.match(/^lib\/([^/]+)\/[^/]+\.so$/);
        if (abi && /\.apk$/i.test(name)) {
          file.abi = abi[1];
          file.abiCpu = abiNames[file.abi] || '';
          if (!file.abiCpu || !file.format.startsWith('ELF')) file.warning = 'apk-abi';
          else if (compatible(file.os, 'android') || file.os === 'linux') file.os = 'android';
        }
        if (/^Payload\/[^/]+\.app\//.test(path) && file.os === 'apple') file.os = 'ios';
        rec.files.push({ path: clean(path), ...file });
        if (file.warning) rec.issues.push(file.warning);
      });
    } catch (e) {
      rec.issues.push(knownErrors.includes(e.message) ? e.message : 'bad-archive');
    }
    rec.issues = uniq(rec.issues);
    return rec;
  }
  function verdict(record, explicit = '') {
    const { label: hint, issues, files } = record;
    const forced = explicit ? parseTarget(explicit) : null;
    const goal = forced || hint;
    const reply = (status, reason) => ({
      ...record,
      explicit,
      status,
      reason,
      expected: target(goal),
      observed: uniq(files.map((f) => f.os + '-' + (f.arch.join('+') || '?'))),
      covered: status === 'match' ? covered(files, goal, record.format) : [],
    });
    if (issues.some((i) => knownErrors.includes(i) || ['read', 'not-file'].includes(i)))
      return reply('review', issues[0]);
    if (hint.ambiguous) return reply('review', 'ambiguous');
    if (
      forced &&
      ((hint.os && hint.os !== forced.os) ||
        (hint.arch && hint.arch !== forced.arch && hint.arch !== 'universal'))
    )
      return reply('mismatch', 'wrong-label');
    if (!files.length) return reply('review', issues[0] || 'no-native');
    if (files.some((f) => f.abiCpu && f.arch.length && !f.arch.includes(f.abiCpu)))
      return reply('mismatch', 'wrong-abi');
    if (goal.os) {
      const platforms = files.map((f) => compatible(f.os, goal.os));
      if (platforms.every((v) => !v) && !files.some((f) => f.warning === 'other-abi'))
        return reply('mismatch', 'wrong-os');
      if (platforms.some((v) => !v)) return reply('review', 'mixed-platform');
    }
    if (issues.length) return reply('review', issues[0]);
    if (record.format === 'APK' && files.every((f) => f.abiCpu)) {
      const arches = uniq(files.flatMap((f) => f.arch));
      if (goal.arch && goal.arch !== 'universal' && !arches.includes(goal.arch))
        return reply('mismatch', 'wrong-cpu');
      if (goal.arch === 'universal') return reply('review', 'universal-apk');
      return reply('match', 'abi-ok');
    }
    if (goal.arch) {
      const matches = files.map((f) => covers(f.arch, goal.arch, goal.os));
      if (matches.every((v) => !v)) return reply('mismatch', 'wrong-cpu');
      if (!matches.every(Boolean)) return reply('review', 'mixed-cpu');
    }
    if (!goal.arch || !goal.os) return reply('review', 'unlabelled');
    if (
      record.format === 'IPA' &&
      !files.some((f) => /^Payload\/[^/]+\.app\/[^/]+$/.test(f.path) && f.role === 'program')
    )
      return reply('review', 'no-main');
    if (record.format === 'APK' && !files.every((f) => f.abiCpu)) return reply('review', 'apk-abi');
    return reply('match', 'headers-ok');
  }
  function covered(files, goal, format) {
    if (format === 'APK') return uniq(files.flatMap((f) => f.arch.map((a) => 'android-' + a)));
    const result = [target(goal)];
    if (goal.os === 'macos' && files.every((f) => covers(f.arch, 'universal', 'macos'))) {
      result.push('macos-arm64', 'macos-x64', 'macos-universal');
    }
    return uniq(result.filter(Boolean));
  }
  function report(records, expected = []) {
    const required = uniq(expected.map((t) => target(parseTarget(t))));
    const coverage = uniq(records.flatMap((x) => x.covered));
    const missing = required.filter((t) => !coverage.includes(t));
    const count = { match: 0, review: 0, mismatch: 0 };
    for (const r of records) count[r.status]++;
    const ok = records.length > 0 && count.review === 0 && count.mismatch === 0 && !missing.length;
    return { schema: 'archreceipt/v1', ok, count, required, missing, records };
  }
  function markdown(report) {
    const cell = (s) => clean(s).replace(/[\\`_<>*\[\]()!|&~#]/g, (c) => '&#' + c.charCodeAt(0) + ';');
    const rows = report.records.map((r) =>
      [r.name, r.expected || '—', r.observed.join(', ') || '—', r.status, r.reason].map(cell).join(' | ')
    );
    return [
      '# ArchReceipt',
      '',
      report.ok ? 'Header checks passed' : 'Review required',
      '',
      '| Asset | Expected | Found | Status | Reason |',
      '|---|---|---|---|---|',
      ...rows.map((s) => '| ' + s + ' | '),
      '',
      'Missing targets  ' + (report.missing.join(', ') || '—'),
      '',
      'Checks CPU and executable format only. No execution, trust, signing or compatibility guarantee.',
      '',
    ].join('\n');
  }
  return { limits, inspect, failed, verdict, report, markdown, ...labels };
});
