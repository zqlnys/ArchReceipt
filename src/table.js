/* Prepare a reviewable, pinned download table. Never publish automatically. */
(function (root, create) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = create(require('./picker.js'));
  else root.ArchTable = create(root.ArchPicker);
})(globalThis, function (picker) {
  'use strict';
  const profiles = [
    ['windows', 'x64', 'auto', 'Windows x64'],
    ['windows', 'arm64', 'auto', 'Windows ARM64'],
    ['windows', 'x86', 'auto', 'Windows x86'],
    ['macos', 'arm64', 'auto', 'macOS · Apple Silicon'],
    ['macos', 'x64', 'auto', 'macOS · Intel'],
    ['linux', 'x64', 'auto', 'Linux x64'],
    ['linux', 'arm64', 'auto', 'Linux ARM64'],
    ['linux', 'x64', 'deb', 'Debian / Ubuntu x64'],
    ['linux', 'arm64', 'deb', 'Debian / Ubuntu ARM64'],
    ['linux', 'x64', 'rpm', 'Fedora / RHEL x64'],
    ['linux', 'arm64', 'rpm', 'Fedora / RHEL ARM64'],
    ['android', 'arm64', 'auto', 'Android arm64-v8a'],
    ['android', 'arm', 'auto', 'Android armeabi-v7a'],
    ['android', 'x64', 'auto', 'Android x86_64'],
    ['ios', 'arm64', 'auto', 'iOS ARM64'],
  ];
  const cell = (s) => String(s).replace(/[\\`_<>*\[\]()!|&~#@]/g, (c) => '&#' + c.charCodeAt(0) + ';');
  const link = (s) => s.replace(/[()'!*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  function table(release, records = [], en = false) {
    const tr = (zh, english) => (en ? english : zh);
    if (!release?.repo) throw new Error('public-release-only');
    const safe = picker.makeRelease(release.repo, release.tag, release.assets);
    const project = release.repo + ' ' + release.tag;
    const items = [];
    for (const [os, arch, mode, title] of profiles) {
      const { state, lead } = picker.recommend(release, { os, arch, mode });
      if (!lead) continue;
      // Do not turn one unlabelled EXE into three apparent CPU recommendations.
      if (!lead.arch || state !== 'pick') {
        const group = title.split(' ')[0];
        if (!items.some((r) => r.platform === group && r.manual))
          items.push({
            platform: group,
            manual: true,
            note:
              state === 'tie'
                ? tr('同级变体，请查看说明', 'Choose an edition in release notes')
                : tr('请核对架构和版本说明', 'Check CPU and release notes'),
          });
        continue;
      }
      const asset = lead.asset;
      const target = safe.assets.find((a) => a.name === asset.name);
      if (!target) continue;
      const checks = records.filter(
        (r) =>
          (r.reference?.project === project && r.reference.name === asset.name) ||
          (!r.reference && r.name === asset.name)
      );
      const problem = checks.some((r) => r.status !== 'match' || r.digestCheck === 'mismatch');
      const verified = checks.some(
        (r) => r.status === 'match' && r.digestCheck === 'match' && r.sha256 === asset.digest
      );
      const special = release.prerelease || lead.notes.some((n) => ['ios', 'musl', 'cli'].includes(n));
      if (problem || special) {
        items.push({
          platform: title,
          manual: true,
          note: problem
            ? tr('本地检查未通过，请复核', 'Local check inconclusive or failed')
            : tr('有额外运行条件，需复核', 'Review additional requirements'),
        });
        continue;
      }
      items.push({
        platform: title,
        manual: false,
        asset: asset.name,
        url: target.href,
        note: verified
          ? tr('已核对程序头和 SHA-256', 'Header and SHA-256 checked')
          : tr('按文件名筛选', 'Filename match'),
      });
    }
    const lines = [
      '## ' + tr('下载', 'Downloads') + ' · ' + cell(release.tag),
      '',
      '[' +
        cell(release.repo) +
        ' · ' +
        tr('查看完整发布说明', 'Full release notes') +
        '](' +
        link(safe.url) +
        ')',
      '',
    ];
    if (release.origin === 'sample')
      lines.push('> ' + tr('示例快照，仅用于演示。', 'Example snapshot for demonstration.'), '');
    if (release.prerelease) lines.push('> ' + tr('预发布版本。', 'Pre-release build.'), '');
    if (items.length) {
      lines.push(tr('| 平台 | 下载 | 核对状态 |', '| Platform | Download | Check |'), '|---|---|---|');
      for (const item of items) {
        const file = item.manual ? '—' : '[' + cell(item.asset) + '](' + link(item.url) + ')';
        lines.push('| ' + item.platform + ' | ' + file + ' | ' + item.note + ' |');
      }
    } else
      lines.push(
        tr('没有明确候选，请参考完整发布说明。', 'No supported matches. See the full release notes.')
      );
    lines.push(
      '',
      tr(
        '请在安装前确认系统要求。文件名无法证明包内架构。',
        'Check system requirements before installing. Filenames cannot prove native architecture.'
      ),
      ''
    );
    return { items, markdown: lines.join('\n') };
  }
  return { table };
});
