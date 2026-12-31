/* All repository fields and local labels are treated as text. */
(function () {
  'use strict';
  const A = globalThis.ArchReceipt,
    P = globalThis.ArchPicker;
  const $ = (id) => document.getElementById(id);
  const icon = (id) => '<svg class="i" aria-hidden="true"><use href="#' + id + '"/></svg>';
  const esc = (value) =>
    String(value).replace(
      /[&<>"']/g,
      (k) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[k]
    );
  const choices = (list, sel) =>
    list
      .map(
        ([v, n]) =>
          '<option value="' + esc(v) + '"' + (sel === v ? ' selected' : '') + '>' + esc(n) + '</option>'
      )
      .join('');
  const size = (n) =>
    n >= 1048576
      ? (n / 1048576).toFixed(1) + ' MiB'
      : n > 1024
        ? Math.round(n / 1024) + ' KiB'
        : n + ' B';
  let en = false,
    pasteMode = false,
    release,
    selection,
    reference,
    errorCode = '',
    active = null,
    sequence = 0,
    manualDevice = false;
  let rows = [],
    currentReport,
    timer;
  const zhNodes = Array.from(document.querySelectorAll('[data-en]')).map((el) => [el, el.textContent]);
  const tr = (zh, english) => (en ? english : zh);
  const langs = {
    windows: 'Windows',
    macos: 'macOS',
    linux: 'Linux',
    ios: 'iOS',
    android: 'Android',
    freebsd: 'FreeBSD',
    apple: 'Apple',
    elf: 'ELF',
    'ios-simulator': 'iOS Simulator',
  };
  const pref = () => ({ os: $('os').value, arch: $('arch').value, mode: $('mode').value });
  const link = (url, content, css = '') =>
    '<a target="_blank" rel="noopener noreferrer" href="' +
    esc(url) +
    '" class="' +
    css +
    '">' +
    content +
    '</a>';
  const downloader = globalThis.ArchDownload?.({ $, tr, esc, size, P });
  function toast(message) {
    clearTimeout(timer);
    $('toast').hidden = false;
    $('toast').textContent = message;
    timer = setTimeout(() => ($('toast').hidden = true), 2700);
  }
  function tab(audit) {
    $('choose').hidden = audit;
    $('audit').hidden = !audit;
    $('chooseTab').setAttribute('aria-pressed', String(!audit));
    $('auditTab').setAttribute('aria-pressed', String(audit));
    window.scrollTo({ top: 0, behavior: 'instant' });
    if (audit) renderAudit();
  }
  function configure(os, arch, mode) {
    $('os').value = os;
    const types = {
      windows: [
        ['x64', 'Intel / AMD · x64'],
        ['arm64', 'ARM64'],
        ['x86', '32-bit · x86'],
      ],
      macos: [
        ['arm64', 'Apple M · ARM64'],
        ['x64', 'Intel · x64'],
      ],
      linux: [
        ['x64', 'Intel / AMD · x64'],
        ['arm64', 'ARM64'],
        ['arm', 'ARM 32-bit'],
        ['x86', 'x86'],
        ['riscv64', 'RISC-V 64'],
      ],
      android: [
        ['arm64', 'ARM64 · v8a'],
        ['arm', 'ARM · v7a'],
        ['x64', 'x86_64'],
        ['x86', 'x86'],
      ],
      ios: [['arm64', 'ARM64']],
    };
    const extras = {
      windows: [
        ['portable', tr('免安装 / 便携', 'Portable / archive')],
        ['msi', 'MSI'],
        ['exe', 'EXE'],
        ['cli', tr('仅带 CLI 标记的包', 'CLI-labelled assets')],
      ],
      macos: [
        ['dmg', 'DMG'],
        ['archive', tr('压缩包', 'Archive')],
        ['cli', tr('仅带 CLI 标记的包', 'CLI-labelled assets')],
      ],
      linux: [
        ['deb', 'Debian / Ubuntu · DEB'],
        ['rpm', 'Fedora / RHEL · RPM'],
        ['appimage', 'AppImage'],
        ['archive', tr('压缩包', 'Archive')],
        ['cli', tr('仅带 CLI 标记的包', 'CLI-labelled assets')],
      ],
      android: [
        ['standard', tr('排除 FOSS 变体', 'Exclude FOSS variants')],
        ['foss', tr('仅带 FOSS 标记', 'FOSS-labelled only')],
      ],
      ios: [],
    };
    const auto = {
      windows: tr('优先图形界面和安装包', 'Prefer desktop installers'),
      macos: tr('优先磁盘镜像或安装包', 'Prefer DMG or PKG'),
      linux: tr('优先 AppImage', 'Prefer AppImage'),
      android: tr('安卓安装包 · APK', 'Android package · APK'),
      ios: tr('需自行签名或安装授权 · IPA', 'IPA · signing or authorization required'),
    };
    const how = {
      windows: tr(
        '打开设置 → 系统 → 系统信息，查看“系统类型”。x64 对应 AMD64，基于 ARM 的处理器通常选 ARM64。',
        'Open Settings → System → About and check System type. x64 is also called AMD64.'
      ),
      macos: tr(
        '苹果菜单 → 关于本机。M 系列芯片选 Apple M，Intel 处理器选 x64。',
        'Apple menu → About This Mac. M-series chips use ARM64. Intel Macs use x64.'
      ),
      linux: tr(
        '在终端运行 uname -m。x86_64 对应 x64，aarch64 对应 ARM64。还需确认发行版和 libc。',
        'Run uname -m. x86_64 means x64 and aarch64 means ARM64. Check your distribution and libc as well.'
      ),
      android: tr(
        '在设备规格里查看支持的 ABI。arm64-v8a 选 ARM64。不确定时优先找 universal 包。',
        'Check your device ABI. arm64-v8a means ARM64. If uncertain, look for a universal build.'
      ),
      ios: tr(
        '较新的 iPhone 和 iPad 使用 ARM64。IPA 文件不能像 App Store 应用一样直接安装。',
        'Recent iPhones and iPads use ARM64. An IPA needs valid installation authorization.'
      ),
    };
    $('arch').innerHTML = choices([['', tr('不确定', 'Not sure')], ...types[os]], arch);
    $('mode').innerHTML = choices([['auto', auto[os]], ...extras[os]], mode);
    $('mode').disabled = !extras[os].length;
    $('howCpu').textContent = how[os];
  }
  async function detect(silent) {
    const nav = navigator,
      ua = nav.userAgent,
      platform = nav.userAgentData?.platform || nav.platform || ua;
    const os = /android/i.test(ua)
      ? 'android'
      : /iPad|iPhone|iPod/.test(ua) || (/Mac/.test(platform) && nav.maxTouchPoints > 1)
        ? 'ios'
        : /win/i.test(platform)
          ? 'windows'
          : /mac/i.test(platform)
            ? 'macos'
            : /linux/i.test(platform)
              ? 'linux'
              : '';
    let arch = os === 'ios' ? 'arm64' : '';
    try {
      if (nav.userAgentData?.getHighEntropyValues) {
        const hint = await nav.userAgentData.getHighEntropyValues(['architecture', 'bitness']);
        if (['arm', 'x86'].includes(hint.architecture) && ['32', '64'].includes(hint.bitness))
          arch =
            hint.architecture === 'arm'
              ? hint.bitness === '64'
                ? 'arm64'
                : 'arm'
              : hint.bitness === '64'
                ? 'x64'
                : 'x86';
      }
    } catch {
      /* Permissions vary. Leave CPU unset when the hint is absent. */
    }
    if (os) configure(os, arch, 'auto');
    $('detectStatus').hidden = false;
    $('detectStatus').textContent = !os
      ? tr('无法识别设备，请手动选择。', 'Device unavailable. Choose your target manually.')
      : !arch
        ? tr(
            '浏览器没提供可靠的芯片信息，请手动选择。',
            'The browser did not report a CPU. Select one manually.'
          )
        : tr('已按浏览器提示填写，请核对。', 'Based on browser hints. Check the selection.');
    manualDevice = true;
    if (!silent) render();
  }
  function modeView() {
    $('pasteWrap').hidden = !pasteMode;
    $('repo').parentNode.hidden = pasteMode;
    $('sourceMode').textContent = pasteMode
      ? tr('输入仓库', 'Use repository')
      : tr('使用本地清单', 'Use local list');
    $('sourceHeading').textContent = pasteMode
      ? tr('本地文件清单', 'Local file list')
      : tr('GitHub 仓库', 'GitHub repository');
  }
  function status(code = '') {
    errorCode = code;
    const messages = {
      loading: pasteMode
        ? tr('正在读取本地清单…', 'Reading local list…')
        : tr('正在读取 GitHub 公开发布页…', 'Reading public release data…'),
      address: tr(
        '请输入 owner/repo 或 github.com 的仓库、发布页链接。',
        'Enter owner/repo or a github.com repository or release URL.'
      ),
      'not-found': tr(
        '未找到公开版本。请检查仓库名和版本号。私有仓库可改用本地清单。',
        'No public release found. Check the repository and tag. For private projects, use a local list.'
      ),
      rate: tr(
        'GitHub 暂时限制请求，可改为粘贴文件名。',
        'GitHub rate limit reached. Paste filenames instead.'
      ),
      list: tr(
        '请每行提供一个有效文件名，最多 1,000 行。',
        'Use one valid filename per line, up to 1,000.'
      ),
      'checksum-list': tr(
        '请检查 SHA-256 清单格式。每行填写 64 位十六进制摘要和一个不含目录的文件名。',
        'Check the SHA-256 list. Use a 64-digit hex digest and a filename without directories.'
      ),
      'checksum-conflict': tr(
        '同一个文件名对应多个 SHA-256。请核对清单后重试。',
        'The same filename has conflicting SHA-256 values. Check the list and retry.'
      ),
      'list-file': tr(
        '请导入不超过 1 MB 的 UTF-8 文本清单。',
        'Choose a UTF-8 text list up to 1 MB.'
      ),
      timeout: tr('读取超时，请稍后重试。', 'Release lookup timed out. Try again later.'),
      metadata: tr(
        '发布页数据不完整或太大，请粘贴文件清单。',
        'Release data is incomplete or too large. Paste filenames.'
      ),
      network: tr(
        '无法连接 GitHub。可在离线模式下粘贴文件名或试用示例。',
        'Cannot reach GitHub. Paste filenames or try a local example.'
      ),
    };
    $('status').hidden = !code;
    $('status').textContent = messages[code] || downloader?.message(code) || messages.network;
    $('loadRepo').disabled = $('makeTable').disabled = $('useList').disabled =
      $('importList').disabled = code === 'loading';
    $('result').inert = $('all').inert = code === 'loading';
    if (downloader) $('transfer').inert = code === 'loading';
  }
  function resetList() {
    $('all').open = false;
    $('filter').value = '';
    $('scope').value = 'all';
  }
  function useSample(repo) {
    active?.abort();
    sequence++;
    status();
    const sample = globalThis.ArchSamples[repo];
    release = P.makeRelease(repo, sample.tag, sample.assets, 'sample');
    const [os, arch] =
      repo === 'termux/termux-app' || repo === 'Flow-Tube/Flow'
        ? ['android', 'arm64']
        : repo === 'obsproject/obs-studio'
          ? ['macos', 'arm64']
          : repo === 'cli/cli'
            ? ['linux', 'x64']
            : ['windows', 'x64'];
    manualDevice = false;
    configure(os, arch, 'auto');
    $('detectStatus').hidden = true;
    $('repo').value = repo;
    pasteMode = false;
    modeView();
    resetList();
    render();
  }
  async function load(event, listFile) {
    event?.preventDefault();
    active?.abort();
    const seq = ++sequence;
    const controller = new AbortController();
    active = controller;
    const timeout = setTimeout(() => controller.abort(), 17000);
    try {
      status('loading');
      if (listFile) {
        if (!pasteMode || listFile.size > 1000000) throw new Error('list-file');
        let contents;
        try {
          contents = new TextDecoder('utf-8', { fatal: true }).decode(await listFile.arrayBuffer());
        } catch {
          throw new Error('list-file');
        }
        if (seq !== sequence) return;
        if (contents.includes('\0')) throw new Error('list-file');
        $('paste').value = contents;
      }
      const next = pasteMode
        ? P.pasted($('paste').value)
        : await (downloader?.read || P.fetchRelease)($('repo').value, controller.signal);
      if (!manualDevice) await detect(true);
      if (seq !== sequence) return;
      release = next;
      status();
      resetList();
      render();
      if (innerWidth <= 740) $('result').scrollIntoView({ block: 'start' });
    } catch (e) {
      if (seq !== sequence) return;
      release = null;
      status(controller.signal.aborted ? 'timeout' : e.message || 'network');
      render();
    } finally {
      clearTimeout(timeout);
    }
  }
  function explain(key) {
    const info = {
      metadata: tr('校验、签名或元数据', 'Checksum, signature or metadata'),
      extra: tr('源码、调试符号或附加组件', 'Source, symbols or extras'),
      ambiguous: tr('平台或架构标签冲突', 'Conflicting architecture or system tags'),
      format: tr('未识别为可用安装格式', 'Unsupported package format'),
      'other-os': tr('适合其他系统', 'Different operating system'),
      'no-os': tr('缺少明确的系统标签', 'No reliable operating system tag'),
      'other-cpu': tr('处理器架构不同', 'Different processor'),
      preference: tr('不符合安装偏好', 'Outside the format preference'),
      'choose-cpu': tr('需要确认处理器', 'Choose a CPU first'),
      universal: tr('通用包', 'Universal package'),
      candidate: tr('符合所选设备', 'Matches the device labels'),
      'no-cpu': tr('文件名未标明架构，请核对说明。', 'No CPU in the name. Check release notes.'),
      archive: tr('这是压缩包，需要先解压。', 'Extract this archive before use.'),
      exe: tr(
        'EXE 可能是安装器，也可能是独立程序。',
        'This EXE could be an installer or a standalone program.'
      ),
      ios: tr(
        '安装 IPA 需要有效签名和设备授权。',
        'An IPA needs valid signing and installation authorization.'
      ),
      foss: tr(
        'FOSS 通常指自由开源构建，功能差异以项目说明为准。',
        'FOSS usually marks a free and open source build. Check features in the release notes.'
      ),
      debug: tr(
        '带有 debug 标记，使用前请确认维护者说明。',
        'Marked debug. Read the maintainer’s guidance.'
      ),
      distro: tr(
        '请确认 Linux 发行版支持这个包格式。',
        'Confirm the distribution supports this format.'
      ),
      musl: tr('此版本使用 musl，请核对运行环境。', 'This build targets musl. Check your environment.'),
      cli: tr('这是命令行版本。', 'This is a command-line build.'),
    };
    return info[key] || key;
  }
  function render() {
    $('authorTools').hidden = !release?.repo;
    $('filter').placeholder = tr('搜索文件名', 'Filter by filename');
    document
      .querySelectorAll('[data-sample]')
      .forEach((b) =>
        b.setAttribute(
          'aria-pressed',
          String(release?.origin === 'sample' && b.dataset.sample === release.repo)
        )
      );
    if (!release) {
      downloader?.refresh(null, null);
      if (!errorCode || errorCode === 'loading') {
        $('result').innerHTML =
          '<div class="receipt"><div class="ticketBody"><span class="stamp">' +
          icon('lock') +
          tr('本地预填', 'Local preview') +
          '</span><div class="headline">' +
          esc($('repo').value) +
          '</div><p class="rationale">' +
          tr(
            '确认这是公开仓库后，点“读取”查询发布页。只有仓库名和可选版本号会用于请求，不携带登录凭据。',
            'Confirm this is a public project, then click Find. Requests use only the project and optional tag, without your credentials.'
          ) +
          '</p></div></div>';
        $('all').hidden = true;
        selection = null;
        return;
      }
      $('result').innerHTML =
        '<div class="receipt"><div class="ticketBody"><div class="headline">' +
        tr('还没有可用的发布清单', 'No release loaded') +
        '</div><p class="rationale">' +
        (pasteMode
          ? tr('请检查文件名和校验清单。', 'Check the filenames and checksum list.')
          : tr('检查地址，或切换至本地清单。', 'Check the URL or use a local list.')) +
        '</p></div></div>';
      $('all').hidden = true;
      selection = null;
      return;
    }
    $('all').hidden = false;
    const d = pref(),
      sel = (selection = P.recommend(release, d)),
      { lead, state, candidates, rows: list } = sel;
    downloader?.refresh(release, sel);
    const sample = release.origin === 'sample';
    const badge = sample
      ? tr('示例快照', 'Example')
      : release.prerelease
        ? tr('预发布', 'Pre-release')
        : release.repo
          ? tr('GitHub 发布版', 'GitHub release')
          : tr('离线清单', 'Offline list');
    const title = {
      pick: tr('优先候选', 'Best name match'),
      check: tr('需要确认', 'Check first'),
      tie: tr('有多个同级候选', 'Multiple matches'),
      none: tr('没有合适的包', 'No match'),
      'need-cpu': tr('还差芯片信息', 'CPU needed'),
    }[state];
    const tied = lead ? candidates.filter((c) => c.score === lead.score) : [];
    let body = '',
      actions = '';
    if (lead && state !== 'tie') {
      const f = lead.asset;
      body +=
        '<div class="filename"><code dir="ltr" id="winningName">' +
        esc(f.name) +
        '</code><button class="square" id="copy" aria-label="' +
        tr('复制文件名', 'Copy file name') +
        '">' +
        icon('ico-copy') +
        '</button></div>';
      body +=
        '<div class="facts">' +
        [
          langs[d.os],
          lead.arch || tr('架构未知', 'CPU unknown'),
          lead.kind.toUpperCase(),
          f.size ? size(f.size) : '',
        ]
          .filter(Boolean)
          .map((x) => '<span>' + esc(x) + '</span>')
          .join('') +
        '</div>';
      const text =
        state === 'pick'
          ? tr('文件名与所选设备和安装偏好相符。', 'The filename fits the selected device and format.')
          : '';
      body +=
        '<div class="rationale">' +
        esc([text, ...lead.notes.map(explain)].filter(Boolean).join(' ')) +
        '</div>';
      if (!sample && state === 'pick' && f.href && !release.prerelease)
        actions += downloader
          ? '<button class="primary" id="toTransfer">' +
            icon('download') +
            tr('加速下载', 'Accelerate') +
            '</button>'
          : link(f.href, icon('download') + tr('从 GitHub 下载', 'Download on GitHub'), 'btn primary');
      else if (release.url)
        actions += link(release.url, tr('查看原发布页', 'View release') + icon('ext'), 'btn primary');
      actions +=
        '<button class="secondary" data-audit="0">' +
        icon('inspect') +
        tr('核对下载文件', 'Check download') +
        '</button>';
    } else if (state === 'tie') {
      body +=
        '<div class="rationale">' +
        tr(
          '这些文件的平台和架构匹配程度相同。请根据版本或安装范围选择。',
          'These files match equally. Check the edition or installation scope.'
        ) +
        '</div>';
      const variants = tied.some((r) => r.notes.includes('foss'));
      if (variants)
        body +=
          '<p class="rationale">' +
          explain('foss') +
          ' ' +
          tr('可在安装偏好中细选。', 'Choose a variant under Package preference.') +
          '</p>';
      else if (tied.some((r) => /usersetup/i.test(r.asset.name)))
        body +=
          '<p class="rationale">' +
          tr(
            'UserSetup 通常只为当前用户安装。需要全机安装时，请查看维护者说明。',
            'UserSetup usually installs for the current user. Check the notes for a system-wide installation.'
          ) +
          '</p>';
      body += tied
        .slice(0, 3)
        .map(
          (c, i) =>
            '<div class="row"><code>' +
            esc(c.asset.name) +
            '</code><button class="text" style="flex:none" data-audit="' +
            i +
            '">' +
            tr('核对', 'Check') +
            '</button></div>'
        )
        .join('');
      if (release.url)
        actions += link(
          release.url,
          tr('查看版本说明', 'Review release notes') + icon('ext'),
          'btn secondary'
        );
    } else {
      body +=
        '<div class="headline">' +
        (state === 'need-cpu'
          ? tr('先选择处理器型号', 'Select a processor')
          : tr('暂时无法为这台设备推荐', 'No reliable choice for this device')) +
        '</div><div class="rationale">' +
        (state === 'need-cpu'
          ? tr(
              '这里有按架构区分的版本。请展开“处理器型号”帮助，或手动选择芯片。',
              'Different builds target different CPUs. Check the processor guide or choose one manually.'
            )
          : tr(
              '请查看附件排除原因。可以换安装偏好，或在项目主页查找其他安装方式。',
              'Review the list below. Try another package preference or check the project’s installation instructions.'
            )) +
        '</div>';
      if (state === 'need-cpu')
        actions +=
          '<button class="primary" id="help">' +
          tr('查看处理器说明', 'Check processor') +
          icon('arrow') +
          '</button>';
      if (release.url)
        actions += link(release.url, tr('查看原发布页', 'View release') + icon('ext'), 'btn secondary');
    }
    if (release.prerelease)
      body += '<p class="muted">' +
        tr('这是预发布版。下载前请核对版本说明。', 'This is a pre-release. Review the release notes before downloading.') +
        '</p>';
    if (release.origin === 'pasted' && lead?.asset.digest)
      body += '<p class="muted">' +
        tr('本地清单含 SHA-256。选定文件后可核对摘要。', 'Your local list includes SHA-256. Choose a file to compare its digest.') +
        '</p>';
    if (release.omitted)
      body +=
        '<p class="muted">' +
        esc(release.omitted) +
        tr(' 个条目未纳入筛选。', ' entries omitted.') +
        '</p>';
    const n = list.length;
    if (lead && state !== 'tie' && sel.excluded > 0) {
      const reasons = [
        ['other-os', tr('其他系统', 'other OS')],
        ['other-cpu', tr('其他架构', 'other CPU')],
        ['preference', tr('安装偏好', 'format filter')],
      ];
      const counts = reasons.map(([k, name]) => [list.filter((r) => r.reason === k).length, name]);
      counts.push([sel.excluded - counts.reduce((n, x) => n + x[0], 0), tr('其他附件', 'other assets')]);
      const bars =
        '<div class="splitline" aria-hidden="true"><span style="flex:' +
        candidates.length +
        '"></span><span style="flex:' +
        sel.excluded +
        '"></span></div>';
      body +=
        '<button id="exclusions" class="breakdown"><span>' +
        tr('已排除', 'Filtered') +
        ' ' +
        sel.excluded +
        ' · ' +
        counts
          .filter((x) => x[0])
          .map((x) => x.join(' '))
          .join(' / ') +
        '</span>' +
        icon('down') +
        '</button>' +
        bars;
    }
    $('result').innerHTML =
      '<article class="receipt"><div class="ticketTop"><div class="project">' +
      esc(release.repo || tr('本地清单', 'Local list')) +
      '<small>' +
      esc([release.tag, n + tr(' 个附件', ' assets')].filter(Boolean).join(' · ')) +
      '</small></div><span class="badge">' +
      badge +
      '</span></div><div class="cut"></div>' +
      '<div class="ticketBody"><div class="row"><span class="stamp ' +
      state +
      '">' +
      icon(state === 'pick' ? 'check' : 'tip') +
      title +
      '</span><span class="barcode" aria-hidden="true"></span></div>' +
      body +
      '</div><div class="ticketFoot">' +
      actions +
      '</div></article>';
    $('allTitle').textContent = tr('查看全部附件', 'All assets') + '  ·  ' + n;
    $('allSubtitle').textContent = tr(
      '候选 ' + candidates.length + ' / 排除 ' + sel.excluded,
      candidates.length + ' eligible / ' + sel.excluded + ' filtered'
    );
    renderList();
  }
  function renderList() {
    if (!selection) return;
    const q = $('filter').value.toLowerCase(),
      scope = $('scope').value;
    $('assetList').innerHTML =
      selection.rows
        .map((r, i) => {
          if (
            !r.asset.name.toLowerCase().includes(q) ||
            (scope === 'yes' && r.score <= 0) ||
            (scope === 'no' && r.score > 0)
          )
            return '';
          const subtype = [
            langs[r.os],
            r.arch,
            r.asset.size ? size(r.asset.size) : '',
            ...A.uniq([r.reason, ...r.notes]).map(explain),
          ]
            .filter(Boolean)
            .join(' · ');
          const name = '<code dir="ltr">' + esc(r.asset.name) + '</code>';
          return (
            '<div class="asset"><div>' +
            (r.asset.href && r.score > 0 && release.origin === 'live'
              ? link(r.asset.href, name)
              : name) +
            '<small>' +
            esc(subtype) +
            '</small></div>' +
            (r.score > 0
              ? '<button class="text" data-audit="' + i + '">' + tr('核对', 'Check') + '</button>'
              : '') +
            '</div>'
          );
        })
        .join('') || '<p class="asset">' + tr('没有匹配的文件名', 'No matching filenames') + '</p>';
  }
  const matrix = [
    'windows-x64',
    'windows-arm64',
    'windows-x86',
    'macos-x64',
    'macos-arm64',
    'macos-universal',
    'linux-x64',
    'linux-arm64',
    'linux-arm',
    'linux-x86',
    'linux-riscv64',
    'ios-arm64',
    'android-arm64',
    'android-arm',
    'android-x64',
    'android-x86',
    'freebsd-x64',
  ];
  $('matrix').innerHTML = matrix
    .map((t) => '<label><input type="checkbox" value="' + t + '">' + t + '</label>')
    .join('');
  function checkedTargets() {
    return [...$('matrix').querySelectorAll('input:checked')].map((el) => el.value);
  }
  function issue(code) {
    const messages = {
      'wrong-label': [
        '文件名与目标设备矛盾，请核对文件来源。',
        'The label conflicts with the target you chose.',
      ],
      'wrong-abi': [
        'APK 内原生库与 ABI 文件夹标注不同。',
        'An APK native library disagrees with its ABI folder.',
      ],
      'wrong-os': ['程序格式与目标平台不符。', 'The binary format conflicts with the target platform.'],
      'wrong-cpu': [
        '程序头与目标架构不同。安装器有时只显示外层架构，请核实实际程序。',
        'The header differs from the target CPU. An installer stub may wrap a different payload.',
      ],
      'mixed-platform': [
        '同时识别到不同系统的程序，请逐项确认。',
        'Multiple platforms found. Check the components.',
      ],
      'mixed-cpu': [
        '包内有不同架构的程序，请核对每个组件。',
        'Mixed architectures. Check each component.',
      ],
      unlabelled: [
        '缺少完整平台或架构标签。可手动指定期望目标。',
        'Missing OS or CPU label. Choose the expected target manually.',
      ],
      'abi-ok': ['APK 内原生库与各自 ABI 目录相符。', 'APK native libraries match their ABI folders.'],
      'headers-ok': [
        '程序头与目标架构、文件格式相符。',
        'Native headers match the expected CPU and format.',
      ],
      'no-native': [
        '未识别到原生程序。DMG、MSI、DEB 和纯脚本等只能核对可用的摘要。',
        'No supported native header. DMG, MSI, DEB and scripts can only use digest comparison here.',
      ],
      'invalid-header': [
        '程序头损坏、截断或不支持。',
        'Invalid, truncated or unsupported native header.',
      ],
      'bad-archive': [
        '无法读完整个压缩包，可能是格式不支持或文件不完整。',
        'Cannot read the entire archive. It may be incomplete or unsupported.',
      ],
      checksum: ['压缩包内部校验未通过。', 'Archive checksum failed.'],
      path: ['包内路径异常，已停止检查。', 'Unexpected archive path. Inspection stopped.'],
      duplicate: ['包内路径重复，请人工核对。', 'Duplicate entry path in the archive.'],
      limit: ['文件或展开内容超过本地限制。', 'Local size or entry limit exceeded.'],
      decoder: [
        '浏览器不支持该压缩格式，请使用新版浏览器或 CLI。',
        'Unsupported decompression. Try a recent browser or the CLI.',
      ],
      zip64: ['暂不支持 ZIP64。', 'ZIP64 is unsupported.'],
      'zip-method': ['暂不支持加密包或此 ZIP 压缩方式。', 'Unsupported ZIP compression or encryption.'],
      'tar-special': ['暂不支持此 TAR 条目类型。', 'Unsupported TAR entry type.'],
      'managed-pe': [
        '这是托管程序集，PE 标记不能准确说明运行架构。',
        'Managed PE detected. The header can be misleading for AnyCPU.',
      ],
      'unknown-cpu': ['未知 CPU 类型。', 'Unknown CPU type.'],
      'other-abi': ['此平台 ABI 需要人工确认。', 'This ABI needs manual inspection.'],
      'apk-abi': ['无法确认 APK 的原生库目录结构。', 'Cannot confirm APK ABI layout.'],
      'universal-apk': ['请核实通用 APK 所需覆盖的架构。', 'Check required ABIs for the universal APK.'],
      'no-main': ['未找到 IPA 主程序。', 'No main IPA executable was identified.'],
      nested: [
        '含有嵌套压缩包。本工具只处理一层，请单独检查内层。',
        'A nested archive was found. Check the inner file separately.',
      ],
      ambiguous: ['文件名包含冲突的平台或架构。', 'Conflicting tags in the filename.'],
      digest: [
        'SHA-256 与对照值不同。请检查文件和摘要来源。',
        'SHA-256 differs from the reference. Check the file and the digest source.',
      ],
      'hash-missing': [
        '浏览器未能核对 SHA-256。',
        'SHA-256 verification unavailable in this browser.',
      ],
      read: ['文件读取失败，请重新选择。', 'Could not read this file. Select it again.'],
    };
    return messages[code]?.[en ? 1 : 0] || code;
  }
  function referenceView() {
    const el = $('reference');
    el.hidden = !reference;
    if (!reference) {
      el.replaceChildren();
      return;
    }
    el.innerHTML =
      '<div class="refrow"><div><small>' +
      esc(reference.project || tr('本地清单', 'Local list')) +
      ' · ' +
      esc(reference.target || tr('按文件名', 'By name')) +
      '</small><div><code>' +
      esc(reference.name) +
      '</code></div></div>' +
      '<button id="removeRef" class="text">' +
      tr('取消对照', 'Remove') +
      '</button></div><p>' +
      (reference.digest
        ? (reference.source === 'pasted'
            ? tr('将与本地清单的 SHA-256 对照，请确认清单来源可信。', 'Comparing with your local SHA-256 list. Check that you trust its source.')
            : tr('请选中下载好的文件，将同时对照发布附件的 SHA-256。', 'Choose your download to also compare its SHA-256.')) +
          '<br><code>' +
          esc(reference.digest) +
          '</code>'
        : tr('该附件没有可用的 SHA-256，仅比较程序头。', 'No SHA-256 available. Header check only.')) +
      '</p>';
  }
  function setReference(index) {
    const row = selection?.rows[index];
    if (!row || row.score <= 0) return;
    const device = pref();
    const target = A.target({
      os: device.os,
      arch: device.arch || (row.arch === 'universal' && device.os === 'macos' ? 'universal' : ''),
    });
    rows = [];
    reference = {
      name: row.asset.name,
      source: release.origin,
      project: [release.repo, release.tag].filter(Boolean).join(' '),
      target,
      digest: row.asset.digest,
    };
    tab(true);
  }
  async function checkFile(file, needsHash) {
    const api = globalThis.ArchReceipt;
    if (file.size > api.limits.file) return { scan: api.failed(file.name, file.size, 'limit') };
    const bytes =
      file.bytes instanceof Uint8Array ? file.bytes : new Uint8Array(await file.arrayBuffer());
    const scan = await api.inspect(file.name, bytes);
    let digest = '';
    if (needsHash && globalThis.crypto?.subtle) {
      try {
        const h = await globalThis.crypto.subtle.digest('SHA-256', bytes);
        digest = Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, '0')).join('');
      } catch {
        /* Keep the header findings and mark the hash unavailable. */
      }
    }
    return { scan, digest };
  }
  async function offThread(file, needsHash) {
    const units = Array.from(document.querySelectorAll('script[data-inspector]')).map(
      (el) => el.textContent
    );
    if (units.length !== 4 || !window.Worker) return checkFile(file, needsHash);
    const handler =
      'self.onmessage=async e=>{try{postMessage(await checkFile(e.data.file,e.data.needsHash))}catch{postMessage(null)}};';
    const url = URL.createObjectURL(
      new Blob([...units, checkFile.toString(), handler], { type: 'text/javascript' })
    );
    let worker;
    try {
      worker = new Worker(url);
      return await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('timeout')), 90000);
        worker.onmessage = (e) => {
          clearTimeout(timeout);
          e.data ? resolve(e.data) : reject(new Error('read'));
        };
        worker.onerror = (e) => {
          e.preventDefault();
          clearTimeout(timeout);
          reject(new Error('worker'));
        };
        worker.postMessage({ file, needsHash });
      });
    } catch (e) {
      if (e.message === 'timeout' || e.message === 'read') throw e;
      return checkFile(file, needsHash);
    } finally {
      worker?.terminate();
      URL.revokeObjectURL(url);
    }
  }
  let busy = false;
  async function run(files, demo = false) {
    if (busy || !files.length) return;
    if (files.length > 40) {
      toast(tr('请分批检查，每次最多 40 个文件。', 'Choose up to 40 files per batch.'));
      return;
    }
    const ref = demo ? null : reference;
    if (ref && files.length > 1) {
      toast(tr('对照单个附件时，请只选择一个文件。', 'Choose one file when comparing a reference.'));
      return;
    }
    if (demo) reference = null;
    rows = [];
    busy = true;
    $('select').disabled = $('demoAudit').disabled = true;
    $('progress').hidden = false;
    renderAudit();
    try {
      for (const file of files) {
        $('progress').textContent =
          tr('检查中 ', 'Reading ') + (rows.length + 1) + ' / ' + files.length + ' · ' + file.name;
        let checked;
        try {
          checked = await offThread(file, !!ref?.digest);
        } catch {
          checked = { scan: A.failed(file.name, file.size || 0) };
        }
        rows.push({ ...checked, explicit: ref?.target || '', ref, demo });
      }
    } finally {
      busy = false;
      $('select').disabled = $('demoAudit').disabled = false;
      $('progress').hidden = true;
      renderAudit();
      if (innerWidth <= 740) $('output').scrollIntoView({ block: 'start' });
    }
  }
  function checkedRecord(row) {
    const r = A.verdict(row.scan, row.explicit);
    if (row.ref) r.reference = { ...row.ref };
    if (row.ref?.digest) {
      r.sha256 = row.digest || '';
      r.digestCheck = !r.sha256 ? 'unknown' : r.sha256 === row.ref.digest ? 'match' : 'mismatch';
      if (r.digestCheck === 'mismatch') {
        r.headerReason = r.reason;
        r.status = 'mismatch';
        r.reason = 'digest';
        r.covered = [];
      } else if (r.digestCheck === 'unknown' && r.status === 'match') {
        r.status = 'review';
        r.reason = 'hash-missing';
        r.covered = [];
      }
    }
    return r;
  }
  function renderAudit() {
    referenceView();
    $('output').hidden = !rows.length;
    if (!rows.length) {
      $('records').replaceChildren();
      currentReport = null;
      return;
    }
    const report = (currentReport = A.report(rows.map(checkedRecord), checkedTargets()));
    report.example = !!rows[0].demo;
    if (report.example) report.note = 'Synthetic, non-executable header examples.';
    const c = report.count;
    $('summary').textContent =
      (report.example ? tr('示例 · ', 'Example · ') : '') +
      tr(
        c.match + ' 相符 · ' + c.mismatch + ' 不符 · ' + c.review + ' 待确认',
        c.match + ' matched · ' + c.mismatch + ' mismatched · ' + c.review + ' to review'
      );
    $('missing').hidden = !report.missing.length;
    $('missing').textContent =
      tr('未通过核对的目标  ', 'Unconfirmed targets  ') + report.missing.join(', ');
    const labels = {
      match: tr('相符', 'Match'),
      review: tr('待确认', 'Review'),
      mismatch: tr('不符', 'Mismatch'),
    };
    $('records').innerHTML = report.records
      .map((r, i) => {
        const binary = r.files
          .map(
            (f) =>
              '<div class="proof"><code dir="ltr">' +
              esc(f.path) +
              '</code><span>' +
              esc([f.format, langs[f.os] || f.os, f.arch.join(' + ') || '?', f.detail].join(' · ')) +
              '</span></div>'
          )
          .join('');
        return (
          '<article class="card auditRow"><div class="topline"><h3 dir="ltr">' +
          esc(r.name) +
          '</h3><span class="verdict ' +
          r.status +
          '">' +
          labels[r.status] +
          '</span></div>' +
          '<div class="row"><span class="muted">' +
          esc(r.format === 'binary' ? tr('单文件', 'Single file') : r.format) +
          ' · ' +
          size(r.size) +
          '</span>' +
          '<select aria-label="' +
          tr('目标架构', 'Target') +
          '" data-target="' +
          i +
          '" ' +
          (r.reference?.target ? 'disabled' : '') +
          '>' +
          choices(
            [
              ['', tr('自动', 'Auto') + (A.target(r.label) ? ' · ' + A.target(r.label) : '')],
              ...A.uniq([...matrix, r.explicit].filter(Boolean)).map((v) => [v, v]),
            ],
            r.explicit
          ) +
          '</select>' +
          icon('arrow') +
          '<code>' +
          esc(r.observed.join(', ') || '—') +
          '</code></div><p class="rationale">' +
          esc(issue(r.reason)) +
          '</p>' +
          (r.reference
            ? '<p class="muted">' + tr('对照附件 ', 'Compared with ') + esc(r.reference.name) + '</p>'
            : '') +
          (r.digestCheck
            ? '<div class="hash ' +
              (r.sha256 ? r.digestCheck : 'review') +
              '">SHA-256 · ' +
              esc(labels[r.digestCheck] || tr('未核对', 'Not checked')) +
              (r.sha256 ? '<br>' + esc(r.sha256) : '') +
              '</div>'
            : '') +
          (binary
            ? '<details ' +
              (r.status !== 'match' ? 'open' : '') +
              '><summary>' +
              tr('包内证据', 'Header evidence') +
              ' · ' +
              r.files.length +
              '</summary>' +
              binary +
              '</details>'
            : '') +
          '</article>'
        );
      })
      .join('');
  }
  function save(kind) {
    if (!currentReport) return;
    const json = kind === 'json';
    let body = json ? JSON.stringify(currentReport, null, 2) + '\n' : A.markdown(currentReport);
    if (!json && currentReport.example) body = '**Synthetic header examples**\n\n' + body;
    const url = URL.createObjectURL(
      new Blob([body], { type: json ? 'application/json' : 'text/markdown' })
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ArchReceipt.' + (json ? 'json' : 'md');
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
  $('makeTable').onclick = () => {
    if (!release?.repo) return;
    const r = globalThis.ArchTable.table(
      release,
      currentReport?.example ? [] : currentReport?.records || [],
      en
    );
    const links = r.items.filter((i) => !i.manual).length;
    $('tableCount').textContent =
      release.repo + ' · ' + release.tag + ' · ' + links + tr(' 条直链', ' direct links');
    $('tableBody').value = r.markdown;
    $('copyStatus').textContent = '';
    $('tableDialog').showModal();
  };
  $('closeTable').onclick = () => $('tableDialog').close();
  $('saveTable').onclick = () => {
    const url = URL.createObjectURL(new Blob([$('tableBody').value], { type: 'text/markdown' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'downloads.md';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };
  $('copyTable').onclick = async () => {
    try {
      await navigator.clipboard.writeText($('tableBody').value);
      $('copyStatus').textContent = tr('已复制下载表。', 'Table copied.');
    } catch {
      $('tableBody').focus();
      $('tableBody').select();
      $('copyStatus').textContent = tr('已选中表格，请手动复制。', 'Table selected. Copy it manually.');
    }
  };
  $('os').onchange = () => {
    manualDevice = true;
    const os = $('os').value;
    configure(os, os === 'ios' ? 'arm64' : '', 'auto');
    $('detectStatus').hidden = true;
    render();
  };
  $('arch').onchange = $('mode').onchange = () => {
    manualDevice = true;
    $('detectStatus').hidden = true;
    render();
  };
  $('detect').onclick = () => detect(false);
  $('sourceForm').onsubmit = load;
  $('useList').onclick = load;
  $('importList').onclick = () => $('listFile').click();
  $('listFile').onchange = () => {
    const file = $('listFile').files[0];
    $('listFile').value = '';
    if (file && pasteMode) load(null, file);
  };
  $('sourceMode').onclick = () => {
    pasteMode = !pasteMode;
    sequence++;
    active?.abort();
    status();
    modeView();
    $(pasteMode ? 'paste' : 'repo').focus();
  };
  $('examples').onclick = (e) => {
    const chosen = e.target.closest('[data-sample]');
    if (chosen) useSample(chosen.dataset.sample);
  };
  $('chooseTab').onclick = () => tab(false);
  $('auditTab').onclick = () => tab(true);
  $('filter').oninput = $('scope').onchange = renderList;
  $('choose').onclick = async (e) => {
    if (e.target.closest('#toTransfer')) downloader?.focus();
    if (e.target.closest('#exclusions')) {
      $('all').open = true;
      $('filter').value = '';
      $('scope').value = 'no';
      renderList();
      $('all').scrollIntoView({ block: 'start' });
    }
    if (e.target.closest('#help')) {
      $('cpuHelp').open = true;
      $('arch').focus();
    }
    const btn = e.target.closest('[data-audit]');
    if (btn) setReference(Number(btn.dataset.audit));
    if (e.target.closest('#copy')) {
      const label = $('winningName');
      try {
        await navigator.clipboard.writeText(label.textContent);
        toast(tr('已复制文件名', 'Filename copied'));
      } catch {
        const range = new Range();
        range.selectNodeContents(label);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        toast(tr('已选中文件名，请复制', 'Filename selected. Copy it manually.'));
      }
    }
  };
  $('select').onclick = () => $('files').click();
  $('files').onchange = () => {
    const files = [...$('files').files];
    $('files').value = '';
    run(files);
  };
  $('demoAudit').onclick = () => run(globalThis.ArchFixtures.demo(), true);
  $('clear').onclick = () => {
    rows = [];
    reference = null;
    renderAudit();
  };
  $('reference').onclick = (e) => {
    if (e.target.closest('#removeRef') && !busy) {
      reference = null;
      rows = [];
      renderAudit();
    }
  };
  $('targets').onchange = renderAudit;
  $('records').onchange = (e) => {
    if (e.target.matches('[data-target]')) {
      rows[Number(e.target.dataset.target)].explicit = e.target.value;
      renderAudit();
    }
  };
  $('markdown').onclick = () => save('markdown');
  $('json').onclick = () => save('json');
  for (const name of ['dragover', 'drop']) document.addEventListener(name, (e) => e.preventDefault());
  $('drop').ondragover = () => {
    $('drop').classList.add('over');
  };
  $('drop').ondragleave = () => {
    $('drop').classList.remove('over');
  };
  $('drop').ondrop = (e) => {
    e.preventDefault();
    $('drop').classList.remove('over');
    run([...e.dataTransfer.files]);
  };
  $('lang').onclick = () => {
    const d = pref();
    en = !en;
    document.documentElement.lang = en ? 'en' : 'zh-CN';
    document.title = tr('ArchReceipt · GitHub 下载助手', 'ArchReceipt · GitHub release picker');
    $('lang').textContent = tr('EN', '中文');
    $('lang').lang = tr('en', 'zh-CN');
    $('lang').setAttribute('aria-label', tr('Switch to English', '切换到简体中文'));
    for (const [el, zh] of zhNodes) el.textContent = en ? el.dataset.en : zh;
    $('detectStatus').hidden = true;
    configure(d.os, d.arch, d.mode);
    modeView();
    status(errorCode);
    render();
    renderAudit();
  };
  const preset = new URLSearchParams(location.hash.slice(1)).get('repo');
  if (preset) {
    configure('windows', '', 'auto');
    try {
      const parsed = P.parseRepo(preset);
      $('repo').value =
        parsed.repo + (parsed.tag ? '/releases/tag/' + encodeURIComponent(parsed.tag) : '');
    } catch {
      status('address');
    }
    render();
  } else useSample('localsend/localsend');
})();
