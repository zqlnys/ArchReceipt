/* Read a bounded view of a native header. No toolchains or host-OS assumptions. */
(function (root, create) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = create();
  else root.ArchNative = create();
})(globalThis, function () {
  'use strict';
  const machinePE = {
    0x14c: 'x86',
    0x8664: 'x64',
    0x1c4: 'arm',
    0xaa64: 'arm64',
    0xa641: 'arm64',
    0xa64e: 'arm64',
  };
  const machineMach = { 7: 'x86', 0x1000007: 'x64', 12: 'arm', 0x100000c: 'arm64' };
  const thinMagic = [0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe];
  const fatMagic = [0xcafebabe, 0xbebafeca, 0xcafebabf, 0xbfbafeca];
  function invalid() {
    throw new Error('invalid-header');
  }
  function identify(bytes) {
    if (bytes.length < 4) return null;
    const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const magic = d.getUint32(0);
    function header(format, os, cpu, role, detail, warning) {
      return {
        format,
        os,
        arch: cpu ? [cpu] : [],
        role,
        detail,
        warning: warning || (cpu ? '' : 'unknown-cpu'),
      };
    }
    if (d.getUint16(0) === 0x4d5a) {
      if (d.byteLength < 64) invalid();
      const off = d.getUint32(60, true);
      if (off < 64 || off + 24 > bytes.length || d.getUint32(off) !== 0x50450000) invalid();
      const machine = d.getUint16(off + 4, true),
        flags = d.getUint16(off + 22, true);
      const optionalSize = d.getUint16(off + 20, true);
      const op = off + 24;
      if (optionalSize < 2 || op + optionalSize > bytes.length || !(flags & 2)) invalid();
      const width = d.getUint16(op, true);
      if (![0x10b, 0x20b].includes(width)) invalid();
      const cpu = machinePE[machine];
      const bits64 = width === 0x20b;
      if (cpu && bits64 !== cpu.endsWith('64')) invalid();
      const sizeAt = bits64 ? 108 : 92;
      if (optionalSize < sizeAt + 4) invalid();
      const managed =
        optionalSize >= sizeAt + 4 + 15 * 8 &&
        d.getUint32(op + sizeAt, true) > 14 &&
        d.getUint32(op + sizeAt + 4 + 14 * 8, true) !== 0;
      return header(
        bits64 ? 'PE32+' : 'PE32',
        'windows',
        cpu,
        flags & 0x2000 ? 'library' : 'program',
        'Machine 0x' + machine.toString(16),
        managed ? 'managed-pe' : ''
      );
    }
    if (magic === 0x7f454c46) {
      if (![1, 2].includes(bytes[4]) || ![1, 2].includes(bytes[5]) || bytes[6] !== 1) invalid();
      const little = bytes[5] === 1,
        bits64 = bytes[4] === 2;
      if (bytes.length < (bits64 ? 64 : 52)) invalid();
      const kind = d.getUint16(16, little),
        machine = d.getUint16(18, little);
      if (![2, 3].includes(kind)) return null; // Object files are not release programs.
      const cpu = {
        3: 'x86',
        40: 'arm',
        62: 'x64',
        183: 'arm64',
        243: bits64 ? 'riscv64' : '',
        21: little ? 'ppc64le' : 'ppc64',
      }[machine];
      if (cpu && bits64 !== cpu.includes('64')) invalid();
      const os = { 0: 'elf', 3: 'linux', 9: 'freebsd' }[bytes[7]] || 'other-elf';
      return header(
        'ELF' + (bits64 ? '64' : '32'),
        os,
        cpu,
        kind === 2 ? 'program' : 'dynamic',
        'e_machine ' + machine + ' · OSABI ' + bytes[7],
        os === 'other-elf' ? 'other-abi' : ''
      );
    }
    if (thinMagic.includes(magic)) {
      const le = magic === 0xcefaedfe || magic === 0xcffaedfe;
      const bits64 = magic === 0xfeedfacf || magic === 0xcffaedfe;
      const fixed = bits64 ? 32 : 28;
      if (bytes.length < fixed) invalid();
      const machine = d.getUint32(4, le),
        cpu = machineMach[machine];
      const kind = d.getUint32(12, le);
      if (![2, 6, 8].includes(kind)) return null;
      if (cpu && bits64 !== cpu.endsWith('64')) invalid();
      const count = d.getUint32(16, le),
        end = fixed + d.getUint32(20, le);
      if (end > bytes.length || count > 8192) invalid();
      let pos = fixed,
        os = 'apple';
      for (let i = 0; i < count; i++) {
        if (pos + 8 > end) invalid();
        const cmd = d.getUint32(pos, le),
          len = d.getUint32(pos + 4, le);
        if (len < 8 || pos + len > end) invalid();
        if (cmd === 0x32) {
          if (len < 24) invalid();
          const platform = d.getUint32(pos + 8, le);
          os = { 1: 'macos', 2: 'ios', 6: 'macos', 7: 'ios-simulator' }[platform] || 'other-apple';
        } else if (cmd === 0x24) os = 'macos';
        else if (cmd === 0x25) os = 'ios';
        pos += len;
      }
      return header(
        'Mach-O',
        os,
        cpu,
        kind === 2 ? 'program' : 'library',
        'cputype 0x' + machine.toString(16),
        os === 'other-apple' ? 'other-abi' : ''
      );
    }
    if (fatMagic.includes(magic)) {
      if (bytes.length < 8) invalid();
      const le = magic === 0xbebafeca || magic === 0xbfbafeca;
      const wide = magic === 0xcafebabf || magic === 0xbfbafeca;
      const count = d.getUint32(4, le),
        stride = wide ? 32 : 20;
      if (magic === 0xcafebabe && count >= 45 && count <= 200) return null; // Java .class
      if (!count || count > 32 || 8 + stride * count > bytes.length) invalid();
      const slices = [],
        regions = [];
      for (let n = 0; n < count; n++) {
        const pos = 8 + n * stride;
        const read = (i) => (wide ? Number(d.getBigUint64(i, le)) : d.getUint32(i, le));
        const offset = read(pos + 8),
          len = read(pos + (wide ? 16 : 12));
        if (
          len < 28 ||
          offset < 8 + count * stride ||
          offset + len > bytes.length ||
          !thinMagic.includes(d.getUint32(offset)) ||
          regions.some(([a, b]) => offset < b && offset + len > a)
        )
          invalid();
        regions.push([offset, offset + len]);
        const thin = identify(bytes.subarray(offset, offset + len));
        if (!thin || thin.arch[0] !== machineMach[d.getUint32(pos, le)]) invalid();
        slices.push(thin);
      }
      if (slices.some((s) => s.os !== slices[0].os || s.role !== slices[0].role)) invalid();
      return {
        ...slices[0],
        format: 'Mach-O fat',
        arch: [...new Set(slices.flatMap((s) => s.arch))],
        detail: slices.map((s) => s.detail).join(' + '),
        warning: slices.find((s) => s.warning)?.warning || '',
      };
    }
    return null;
  }
  return { identify };
});
