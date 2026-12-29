/* Read-only, one-level archive reader. Archive names are labels, never filesystem paths. */
(function (root, create) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = create();
  else root.ArchArchives = create();
})(globalThis, function () {
  'use strict';
  const limits = Object.freeze({
    file: 128 * 1024 * 1024,
    expanded: 192 * 1024 * 1024,
    entries: 4096,
    path: 1024,
    native: 512,
  });
  const decode = (bytes) => new TextDecoder().decode(bytes);
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i;
    for (let j = 0; j < 8; j++) r = (r >>> 1) ^ (r & 1 ? 0xedb88320 : 0);
    table[i] = r;
  }
  function crc32(bytes) {
    let crc = -1;
    for (let i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ table[(crc ^ bytes[i]) & 255];
    return (crc ^ -1) >>> 0;
  }
  function fail(code = 'bad-archive') {
    throw new Error(code);
  }
  async function inflate(data, format, bound) {
    if (typeof DecompressionStream !== 'function') fail('decoder');
    let stream;
    try {
      stream = new DecompressionStream(format);
    } catch {
      fail('decoder');
    }
    const reader = new Blob([data]).stream().pipeThrough(stream).getReader();
    const chunks = [];
    let count = 0;
    try {
      for (;;) {
        const item = await reader.read();
        if (item.done) break;
        count += item.value.length;
        if (count > bound) {
          await reader.cancel().catch(() => {});
          fail('limit');
        }
        chunks.push(item.value);
      }
    } catch (err) {
      if (err.message === 'limit') throw err;
      fail();
    }
    const result = new Uint8Array(count);
    let offset = 0;
    for (const c of chunks) {
      result.set(c, offset);
      offset += c.length;
    }
    return result;
  }
  function pathTracker() {
    const names = new Set();
    return function (path) {
      if (!path || path.length > limits.path || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(path))
        fail('path');
      path = path.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
      if (!path || /^(?:\/|[a-z]:)/i.test(path) || path.split('/').includes('..')) fail('path');
      if (names.has(path)) fail('duplicate');
      names.add(path);
      return path;
    };
  }
  async function zip(bytes, visit) {
    if (bytes.length < 22) fail();
    const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const u16 = (i) => d.getUint16(i, true),
      u32 = (i) => d.getUint32(i, true);
    let e = bytes.length - 22;
    const min = Math.max(0, e - 65535);
    for (; e >= min; e--) {
      if (u32(e) === 0x06054b50 && e + 22 + u16(e + 20) === bytes.length) break;
    }
    if (e < min || u16(e + 4) || u16(e + 6) || u16(e + 8) !== u16(e + 10)) fail();
    const count = u16(e + 10);
    if (count === 65535 || u32(e + 16) === 0xffffffff || u32(e + 12) === 0xffffffff) fail('zip64');
    if (count > limits.entries) fail('limit');
    let p = u32(e + 16),
      total = 0;
    const cd = p,
      end = p + u32(e + 12),
      track = pathTracker();
    if (end > e) fail();
    const list = [];
    for (let i = 0; i < count; i++) {
      if (p + 46 > end || u32(p) !== 0x02014b50) fail();
      const flags = u16(p + 8),
        method = u16(p + 10),
        crc = u32(p + 16);
      const size = u32(p + 20),
        raw = u32(p + 24),
        len = u16(p + 28),
        extra = u16(p + 30),
        comment = u16(p + 32);
      const local = u32(p + 42);
      if (flags & 1 || ![0, 8].includes(method)) fail('zip-method');
      if (raw === 0xffffffff || size === 0xffffffff || local === 0xffffffff) fail('zip64');
      if ((total += raw) > limits.expanded || len > limits.path) fail('limit');
      if (p + 46 + len + extra + comment > end || local + 30 > cd || u32(local) !== 0x04034b50) fail();
      const filename = bytes.subarray(p + 46, p + 46 + len);
      if (
        u16(local + 26) !== len ||
        u16(local + 8) !== method ||
        u16(local + 6) & 1 ||
        !filename.every((b, j) => b === bytes[local + 30 + j])
      )
        fail();
      const offset = local + 30 + len + u16(local + 28);
      if (offset + size > cd || (method === 0 && size !== raw)) fail();
      const name = decode(filename);
      if (!name.endsWith('/')) list.push({ path: track(name), method, raw, crc, offset, size });
      p += 46 + len + extra + comment;
    }
    if (p !== end) fail();
    for (const entry of list) {
      let content = bytes.subarray(entry.offset, entry.offset + entry.size);
      if (entry.method === 8) content = await inflate(content, 'deflate-raw', entry.raw);
      if (content.length !== entry.raw || crc32(content) !== entry.crc) fail('checksum');
      visit(entry.path, content);
    }
  }
  function tar(bytes, visit) {
    let p = 0,
      count = 0,
      nextName = '';
    const track = pathTracker();
    while (p + 512 <= bytes.length) {
      const block = bytes.subarray(p, p + 512);
      if (block.every((x) => x === 0)) {
        if (nextName || bytes.subarray(p).some((x) => x !== 0)) fail();
        return;
      }
      if (++count > limits.entries) fail('limit');
      const field = (from, len) => decode(block.subarray(from, from + len)).split('\0')[0];
      const octal = (from, len) => {
        const s = field(from, len).trim();
        if (!/^[0-7]+$/.test(s)) fail();
        return parseInt(s, 8);
      };
      const sum = block.reduce((s, x, i) => s + (i >= 148 && i < 156 ? 32 : x), 0);
      if (sum !== octal(148, 8)) fail('checksum');
      const size = octal(124, 12),
        flag = field(156, 1);
      const prefix = field(345, 155),
        name = field(0, 100);
      p += 512;
      if (p + size > bytes.length) fail();
      const content = bytes.subarray(p, p + size);
      if (flag === 'L' || flag === 'x') {
        if (size > 65536) fail('limit');
        const meta = decode(content);
        if (flag === 'L') nextName = meta.split('\0')[0];
        else {
          const match = meta.match(/(?:^|\n)\d+ path=([^\n]+)\n/);
          if (match) nextName = match[1];
          if (/(?:^|\n)\d+ (size|GNU\.sparse\..*)=/.test(meta)) fail('tar-special');
        }
      } else {
        if (!flag || flag === '0')
          visit(track(nextName || (prefix ? prefix + '/' : '') + name), content);
        else if (!['1', '2', '5', 'g', 'K'].includes(flag)) fail('tar-special');
        nextName = '';
      }
      p += Math.ceil(size / 512) * 512;
    }
    fail();
  }
  function type(bytes, name = '') {
    if (bytes[0] === 80 && bytes[1] === 75 && [3, 5, 7].includes(bytes[2])) return 'ZIP';
    if (bytes[0] === 31 && bytes[1] === 139) return 'GZIP';
    if (decode(bytes.subarray(257, 262)) === 'ustar' || /\.tar$/i.test(name)) return 'TAR';
    return '';
  }
  async function inspect(bytes, name, visit) {
    const format = type(bytes, name);
    if (bytes.length > limits.file) fail('limit');
    if (format === 'ZIP') {
      await zip(bytes, visit);
      return /\.ipa$/i.test(name) ? 'IPA' : /\.apk$/i.test(name) ? 'APK' : 'ZIP';
    }
    if (format === 'TAR') {
      tar(bytes, visit);
      return 'TAR';
    }
    if (format === 'GZIP') {
      const unpacked = await inflate(bytes, 'gzip', limits.expanded);
      if (type(unpacked) === 'TAR' || /\.(?:tgz|tar\.gz)$/i.test(name)) {
        tar(unpacked, visit);
        return 'TAR.GZ';
      }
      visit(name.replace(/\.gz$/i, ''), unpacked);
      return 'GZIP';
    }
    if (/\.(?:zip|apk|ipa|tar|tgz|gz)$/i.test(name)) fail();
    visit(name, bytes);
    return 'binary';
  }
  return { limits, inspect, crc32, type };
});
