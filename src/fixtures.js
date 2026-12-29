/* Inert header fixtures. They have no code sections and cannot run. */
(function (root, create) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = create(require('./archives.js'));
  else root.ArchFixtures = create(root.ArchArchives);
})(globalThis, function (archive) {
  'use strict';
  const encode = (s) => new TextEncoder().encode(s);
  function elf(machine = 62, kind = 2, little = true) {
    const bytes = new Uint8Array(64),
      d = new DataView(bytes.buffer);
    bytes.set([0x7f, 69, 76, 70, [3, 40].includes(machine) ? 1 : 2, little ? 1 : 2, 1, 0]);
    d.setUint16(16, kind, little);
    d.setUint16(18, machine, little);
    d.setUint32(20, 1, little);
    return bytes;
  }
  function mach(machine = 0x100000c, platform = 1) {
    const bytes = new Uint8Array(56),
      d = new DataView(bytes.buffer);
    d.setUint32(0, 0xfeedfacf, true);
    d.setUint32(4, machine, true);
    d.setUint32(12, 2, true);
    d.setUint32(16, 1, true);
    d.setUint32(20, 24, true);
    d.setUint32(32, 0x32, true);
    d.setUint32(36, 24, true);
    d.setUint32(40, platform, true);
    return bytes;
  }
  function zip(entries) {
    const names = entries.map((e) => encode(e[0]));
    const payload = entries.reduce((n, entry, i) => n + entry[1].length + 30 + names[i].length, 0);
    const end = payload + names.reduce((n, name) => n + 46 + name.length, 0);
    const bytes = new Uint8Array(end + 22),
      view = new DataView(bytes.buffer);
    const w = (p, v) => view.setUint16(p, v, true),
      l = (p, v) => view.setUint32(p, v, true);
    let p = 0,
      q = payload;
    entries.forEach((entry, i) => {
      const name = names[i],
        data = entry[1],
        crc = archive.crc32(data);
      l(p, 0x04034b50);
      w(p + 4, 20);
      w(p + 6, 2048);
      l(p + 14, crc);
      l(p + 18, data.length);
      l(p + 22, data.length);
      w(p + 26, name.length);
      bytes.set(name, p + 30);
      bytes.set(data, p + 30 + name.length);
      l(q, 0x02014b50);
      w(q + 4, 20);
      w(q + 6, 20);
      w(q + 8, 2048);
      l(q + 16, crc);
      l(q + 20, data.length);
      l(q + 24, data.length);
      w(q + 28, name.length);
      l(q + 42, p);
      bytes.set(name, q + 46);
      p += 30 + name.length + data.length;
      q += 46 + name.length;
    });
    l(end, 0x06054b50);
    w(end + 8, entries.length);
    w(end + 10, entries.length);
    l(end + 12, end - payload);
    l(end + 16, payload);
    return bytes;
  }
  function demo() {
    return [
      ['relay-darwin-x86_64.zip', mach()],
      ['relay-linux-arm64.zip', elf()],
      ['relay-darwin-arm64.zip', mach()],
      ['relay-linux-x86_64.zip', elf()],
    ].map(([name, data]) => ({
      name,
      bytes: zip([
        ['bin/relay', data],
        ['README.txt', encode('Synthetic fixture')],
      ]),
    }));
  }
  return { elf, mach, zip, demo };
});
