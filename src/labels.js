/* One vocabulary for the release picker and the independent binary audit. */
(function (root, create) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = create();
  else root.ArchLabels = create();
})(globalThis, function () {
  'use strict';
  const uniq = (values) => [...new Set(values)];
  const systems = ['windows', 'macos', 'linux', 'android', 'ios', 'freebsd'];
  const cpus = ['x64', 'arm64', 'x86', 'arm', 'riscv64', 'ppc64le', 'ppc64', 'universal'];
  const systemsRx = {
    android: /(?:^|-)(?:android|apk)(?:-|$)/,
    ios: /(?:^|-)(?:ios|ipa)(?:-|$)/,
    macos:
      /(?:^|-)(?:apple-darwin|darwin|mac(?:osx?|os)?|osx|macintosh|dmg|pkg(?!-tar)|macintel)(?:-|$)/,
    windows:
      /(?:^|-)(?:windows(?:32|64)?|win(?:32|64)?|winnt|mingw(?:32|64)?|w64|msvc|msi|msix|msixbundle|appx|exe)(?:-|$)/,
    linux: /(?:^|-)(?:linux(?:32|64)?|ubuntu\d*|debian\d*|fedora\d*|appimage|deb|rpm|flatpak(?:ref)?)(?:-|$)/,
    freebsd: /(?:^|-)freebsd(?:-|$)/,
  };
  function normalize(name) {
    return name
      .toLowerCase()
      .normalize('NFKC')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^|-)(x86-64|amd-?64|x-64|x86-64h|x86-64v[1-4]|x64v[1-4])(?=-|$)/g, '$1x64')
      .replace(/(^|-)(aarch-?64|arm-?64(?:v8a?|e)?|armv8a?)(?=-|$)/g, '$1arm64')
      .replace(/(^|-)(armeabi(?:-v7a)?|arm32v7|armhf|armv[5-7][a-z]*|arm-32|arm32)(?=-|$)/g, '$1arm')
      .replace(/(^|-)(i[3-6]86|386|x86-32|ia32)(?=-|$)/g, '$1x86')
      .replace(/(^|-)(universal2|universal64)(?=-|$)/g, '$1universal')
      .replace(/(^|-)(mac-os-x|mac-os)(?=-|$)/g, '$1macos');
  }
  function label(name) {
    const norm = normalize(name),
      tokens = norm.split('-');
    let os = systems.filter((k) => systemsRx[k].test(norm));
    if (os.includes('android') && os.includes('linux') && /linux-android/.test(norm))
      os = os.filter((x) => x !== 'linux');
    let arch = cpus.filter((k) => tokens.includes(k));
    if (!arch.length) {
      if (/(^|-)(?:win(?:dows)?64|mingw64|linux64|64bit|64-bit)(?:-|$)/.test(norm)) arch = ['x64'];
      else if (/(^|-)(?:win(?:dows)?32|mingw32|linux32|32bit|32-bit)(?:-|$)/.test(norm)) arch = ['x86'];
    }
    if (os[0] === 'macos' && arch.length === 2 && arch.includes('x64') && arch.includes('arm64'))
      arch = ['universal'];
    if (!arch.length && os[0] === 'macos') {
      if (tokens.includes('intel')) arch = ['x64'];
      if (
        tokens.includes('applesilicon') ||
        tokens.includes('silicon') ||
        (tokens.includes('apple') && tokens.includes('macos'))
      )
        arch = ['arm64'];
    }
    return {
      os: os.length === 1 ? os[0] : '',
      arch: arch.length === 1 ? arch[0] : '',
      ambiguous: os.length > 1 || arch.length > 1,
    };
  }
  function parseTarget(s) {
    const [os, arch, extra] = String(s).split('-');
    if (
      extra !== undefined ||
      !systems.includes(os) ||
      !cpus.includes(arch) ||
      (arch === 'universal' && os !== 'macos')
    )
      throw new Error('target');
    return { os, arch };
  }
  const target = (data) => (data.os && data.arch ? data.os + '-' + data.arch : '');
  return { uniq, systems, cpus, normalize, label, parseTarget, target };
});
