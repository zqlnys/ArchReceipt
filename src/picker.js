/* Release metadata is untrusted. Never follow API-supplied URLs or render release HTML. */
(function (root, create) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = create(require('./labels.js'));
  else root.ArchPicker = create(root.ArchLabels);
})(globalThis, function (labels) {
  'use strict';
  const forbidden = /[\x00-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/;
  function validSegment(s) {
    return (
      typeof s === 'string' &&
      s.length > 0 &&
      s.length <= 255 &&
      !forbidden.test(s) &&
      !/[\\/]/.test(s) &&
      s !== '.' &&
      s !== '..'
    );
  }
  function validTag(tag) {
    return typeof tag === 'string' && tag.length <= 255 && tag.split('/').every(validSegment);
  }
  function parseRepo(value) {
    const raw = String(value).trim();
    if (raw.length > 700 || forbidden.test(raw) || raw.includes('\\')) throw new Error('address');
    const match = raw.match(
      /^(?:https:\/\/(?:www\.)?github\.com\/)?([a-z0-9][a-z0-9-]{0,38})\/([a-z0-9_.-]{1,100})(?:\/releases(?:\/(?:latest|tag\/([^?#]+)))?)?\/?(?:[?#].*)?$/i
    );
    if (!match || !validSegment(match[2])) throw new Error('address');
    let tag = '';
    try {
      tag = match[3] ? decodeURIComponent(match[3].replace(/\/$/, '')) : '';
    } catch {
      throw new Error('address');
    }
    if (tag && !validTag(tag)) throw new Error('address');
    return { repo: match[1] + '/' + match[2], tag };
  }
  function apiUrl(info) {
    return (
      'https://api.github.com/repos/' +
      info.repo +
      '/releases/' +
      (info.tag ? 'tags/' + encodeURIComponent(info.tag) : 'latest')
    );
  }
  function makeRelease(repo, tag, assets, origin = 'live') {
    if (parseRepo(repo).repo !== repo || !validTag(tag) || !Array.isArray(assets))
      throw new Error('metadata');
    const prefix = 'https://github.com/' + repo + '/releases/';
    const safeTag = encodeURIComponent(tag);
    const list = assets
      .slice(0, 1000)
      .filter((x) => x && validSegment(x.name) && (!x.state || x.state === 'uploaded'))
      .map((a) => ({
        name: a.name,
        size: Number.isSafeInteger(a.size) && a.size > 0 ? a.size : 0,
        digest:
          typeof a.digest === 'string' && /^sha256:[a-f0-9]{64}$/i.test(a.digest)
            ? a.digest.slice(7).toLowerCase()
            : '',
        href: prefix + 'download/' + safeTag + '/' + encodeURIComponent(a.name),
      }));
    return {
      repo,
      tag,
      origin,
      url: prefix + 'tag/' + safeTag,
      assets: list,
      omitted: assets.length - list.length,
    };
  }
  // Explicit tags, /latest and exact asset URLs must never drift to another release.
  function allowPreview(input, info) {
    return !info.tag && !info.name && !/\/releases\/latest\/?(?:[?#]|$)/i.test(String(input).trim());
  }
  async function readJSON(url, signal) {
    const res = await fetch(url, {
      method: 'GET',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      headers: { Accept: 'application/vnd.github+json' },
      signal,
    });
    if (!res.ok)
      throw new Error(
        res.status === 404 ? 'not-found' : [403, 429].includes(res.status) ? 'rate' : 'network'
      );
    if (Number(res.headers.get('content-length')) > 5 * 1024 * 1024) throw new Error('metadata');
    const body = await res.text();
    if (body.length > 5 * 1024 * 1024) throw new Error('metadata');
    try {
      return JSON.parse(body);
    } catch {
      throw new Error('metadata');
    }
  }
  async function fetchRelease(input, signal) {
    const info = parseRepo(input);
    let data;
    try {
      data = await readJSON(apiUrl(info), signal);
    } catch (err) {
      if (err.message !== 'not-found' || !allowPreview(input, info) || signal?.aborted) throw err;
      const list = await readJSON(
        'https://api.github.com/repos/' + info.repo + '/releases?per_page=1',
        signal
      );
      if (!Array.isArray(list) || list.length !== 1 || list[0]?.prerelease !== true || list[0].draft)
        throw err;
      data = list[0];
    }
    if (!data || data.draft || (info.tag && data.tag_name !== info.tag)) throw new Error('metadata');
    return { ...makeRelease(info.repo, data.tag_name, data.assets), prerelease: !!data.prerelease };
  }
  function pasted(text) {
    if (!text || text.length > 1000000) throw new Error('list');
    const files = new Map();
    let count = 0;
    for (const line of text.split(/\r?\n/)) {
      let name = line.trim();
      if (!name || name.startsWith('# ') || /^source code \((zip|tar\.gz)\)$/i.test(name)) continue;
      // sha256sum (text or binary) and BSD shasum. Local digests never grant download rights.
      const gnu = name.match(/^([a-f0-9]{64})[ \t]+\*?(.+)$/i);
      const bsd = name.match(/^SHA256\s*\((.+)\)\s*=\s*([a-f0-9]{64})$/i);
      const digest = (gnu?.[1] || bsd?.[2] || '').toLowerCase();
      if (digest) {
        name = (gnu?.[2] || bsd[1]).replace(/^\.\//, '');
        if (!validSegment(name) || name.trim() !== name) throw new Error('checksum-list');
      } else if (/^(?:[a-f0-9]{32,}(?:\s|$)|SHA256\s*\()/i.test(name)) {
        throw new Error('checksum-list');
      } else if (/^https:\/\//i.test(name)) {
        try {
          name = decodeURIComponent(new URL(name).pathname.split('/').pop());
        } catch {
          continue;
        }
      }
      if (!validSegment(name)) continue;
      if (++count > 1000) throw new Error('list');
      const previous = files.get(name);
      if (previous && digest && previous !== digest) throw new Error('checksum-conflict');
      files.set(name, digest || previous || '');
    }
    if (!files.size) throw new Error('list');
    return {
      repo: '',
      tag: '',
      origin: 'pasted',
      assets: Array.from(files, ([name, digest]) => ({ name, size: 0, digest, href: '' })),
    };
  }
  function classify(name) {
    const lower = name.toLowerCase(),
      norm = labels.normalize(name);
    const hint = labels.label(name);
    const suffix = lower.match(/\.(tar\.(gz|xz|bz2|zst)|[a-z0-9]+)$/i)?.[1] || '';
    const portable = /(^|-)(no-installer|portable|standalone|portableapps)(-|$)/.test(norm);
    const cli = /(^|-)(?:cli|terminal|headless|command-line)(-|$)|[a-z]cli-/i.test(norm);
    let kind = 'other';
    if (
      /^(?:exe|msi|msix|msixbundle|appx|dmg|pkg|apk|ipa|deb|rpm|appimage|flatpak|flatpakref)$/.test(
        suffix
      )
    )
      kind = suffix;
    else if (
      /^(?:zip|7z|tgz|tar|tar\.(?:gz|xz|bz2|zst))$/.test(suffix) ||
      (suffix === 'gz' && ['linux', 'macos', 'freebsd'].includes(hint.os) &&
        /-(?:x64|x86|arm64|arm|riscv64|linux|freebsd|darwin|macos|bin|elf)-gz$/.test(norm))
    ) kind = 'archive';
    else if (
      ['linux', 'macos', 'freebsd'].includes(hint.os) &&
      (!suffix || /^(?:bin|run|elf|x64|amd64|arm64|aarch64|linux|macos)$/.test(suffix))
    )
      kind = 'binary';
    let skip = '';
    if (
      /(?:\.|^)(?:sha\d+|b2|md5|zsync|sig|gpg|sign|asc|digests?|blockmap|yml|yaml|json|xml|spdx|txt|msixsym|map|pdb|pdf|md|pem|crt|slsa|intoto|sha\d+sum|patch|diff|delta|torr?ent|html?|ddeb|spdx\.json|minisig)$/.test(
        lower
      ) ||
      /(^|-)(?:checksums?|sha\d*(?:-\d+)?sums?|sbom|cosign|attestation|signatures?|provenance|hashes?)(-|$)/.test(
        norm
      )
    )
      skip = 'metadata';
    else if (
      /(^|-)(?:remote-server|sources?|src|sourcecode|debugsymbols|symbols?|pdbs?|dbgsym|dsym[s]?|debuginfo|dbgsym|docs?|sdk|dev|plugins?|updates?|updater|driver|extensions?|patch|delta|resources?|langpacks?|crashpad|locales?)(-|$)/.test(
        norm
      ) ||
      (/(^|-)debug(-|$)/.test(norm) && kind !== 'apk')
    )
      skip = 'extra';
    else if (hint.ambiguous) skip = 'ambiguous';
    else if (kind === 'other') skip = 'format';
    return { ...hint, kind, portable, cli, skip, norm, debug: /(^|-)debug(-|$)/.test(norm) };
  }
  const prefs = {
    windows: ['exe', 'msi', 'msix', 'msixbundle', 'appx', 'archive'],
    macos: ['dmg', 'pkg', 'archive', 'binary'],
    linux: ['appimage', 'flatpak', 'flatpakref', 'archive', 'binary', 'deb', 'rpm'],
    android: ['apk'],
    ios: ['ipa'],
    freebsd: ['archive', 'binary'],
  };
  function rank(asset, device) {
    const h = classify(asset.name);
    const { os, arch, mode = 'auto' } = device;
    const result = (reason, score = -100, notes = []) => ({ asset, ...h, reason, score, notes });
    if (h.skip) return result(h.skip);
    if (h.os && h.os !== os) return result('other-os');
    if (!h.os) return result('no-os');
    if (!prefs[os]?.includes(h.kind)) return result('format');
    const universal = h.arch === 'universal' && ['macos', 'android'].includes(os);
    if (arch && h.arch && !universal && h.arch !== arch) return result('other-cpu');
    if (mode === 'portable' && !h.portable && h.kind !== 'archive' && h.kind !== 'appimage')
      return result('preference');
    if (['deb', 'rpm', 'appimage', 'archive', 'msi', 'dmg', 'exe'].includes(mode) && mode !== h.kind)
      return result('preference');
    if (mode === 'cli' && !h.cli) return result('preference');
    const foss = /(^|-)foss(-|$)/.test(h.norm);
    if ((mode === 'foss' && !foss) || (mode === 'standard' && foss)) return result('preference');
    if (!arch && !universal) return result('choose-cpu', -10);
    const notes = [];
    if (h.debug) notes.push('debug');
    if (foss) notes.push('foss');
    if (h.cli) notes.push('cli');
    if (os === 'ios') notes.push('ios');
    if (h.kind === 'archive') notes.push('archive');
    if (/(-musl|^musl)/.test(h.norm)) notes.push('musl');
    if (!h.arch) notes.push('no-cpu');
    if (os === 'linux' && mode === 'auto' && ['deb', 'rpm'].includes(h.kind)) notes.push('distro');
    if (os === 'windows' && h.kind === 'exe' && !/(^|-)(?:install(?:er)?|setup)(-|$)/.test(h.norm))
      notes.push('exe');
    let score = 90 - prefs[os].indexOf(h.kind) * 4;
    if (universal) score -= 2;
    if (!h.arch) score -= 32;
    if (h.portable) score += mode === 'portable' ? 12 : -7;
    if (mode !== 'cli' && h.cli) score -= 38;
    if (h.debug) score -= 12;
    if (notes.includes('musl')) score -= 4;
    if (/(^|-)(?:legacy|minimalist|lite|qt5|suse|headless|deprecated|old)(-|$)/.test(h.norm)) score -= 8;
    if (/(^|-)(?:installer|setup)(-|$)/.test(h.norm) && !h.portable && mode === 'auto') score += 2;
    return result(!h.arch ? 'no-cpu' : universal ? 'universal' : 'candidate', Math.max(1, score), notes);
  }
  function recommend(release, device) {
    const rows = release.assets.map((a) => rank(a, device)).sort((a, b) => b.score - a.score);
    const candidates = rows.filter((r) => r.score > 0);
    const lead = candidates[0];
    const tie = candidates.length > 1 && candidates[1].score === lead.score;
    const state = !lead
      ? rows.some((x) => x.reason === 'choose-cpu')
        ? 'need-cpu'
        : 'none'
      : tie
        ? 'tie'
        : !lead.arch || lead.notes.some((n) => ['distro', 'debug'].includes(n))
          ? 'check'
          : 'pick';
    return { rows, candidates, state, lead, tie, excluded: rows.length - candidates.length };
  }
  return { parseRepo, validSegment, allowPreview, apiUrl, makeRelease, fetchRelease, pasted, classify, rank, recommend };
});
