/* The portable HTML never connects to a localhost helper. Only the embedded desktop UI is activated. */
(function (global) {
  'use strict';
  function parseLink(value, picker) {
    const raw = String(value).trim(),
      m = raw.match(
        /^https:\/\/github\.com\/([^/?#]+\/[^/?#]+)\/releases\/(?:download\/([^/?#]+(?:\/[^/?#]+)*)|latest\/download)\/([^/?#]+)(?:[?#].*)?$/i
      );
    if (!m) return { ...picker.parseRepo(raw), name: '' };
    let name = '';
    try {
      name = decodeURIComponent(m[3]);
    } catch {
      throw new Error('address');
    }
    if (!picker.validSegment(name)) throw new Error('address');
    const project = picker.parseRepo(m[1] + (m[2] ? '/releases/tag/' + m[2] : ''));
    return { ...project, name };
  }
  if (typeof module === 'object' && module.exports) {
    module.exports = { parseLink };
    return;
  }
  if (
    !document.querySelector('meta[name="arch-desktop"]') ||
    location.hostname !== '127.0.0.1' ||
    location.protocol !== 'http:'
  )
    return;
  global.ArchDownload = ({ $, tr, esc, size, P }) => {
    const sessionKey = 'archreceipt-session';
    let key = new URLSearchParams(location.hash.slice(1)).get('session');
    try {
      if (key) {
        sessionStorage.setItem(sessionKey, key);
        history.replaceState(null, '', '/');
      } else key = sessionStorage.getItem(sessionKey);
    } catch {}
    $('transfer').hidden = $('networkJump').hidden = false;
    $('downloadHint').hidden = true;
    $('quickPing').hidden = false;
    let preferredWorkers = '4';
    $('workers').onchange = () => {
      preferredWorkers = $('workers').value;
    };
    let release,
      selection,
      current = '',
      pending = false,
      probeBusy = false,
      measurements = [],
      timer = null,
      job = null,
      rate = 0,
      last,
      plan,
      probeVersion = 0,
      ready = false;
    const text = (id, content) => {
      $(id).textContent = content;
    };
    const errors = {
      session: [
        '从桌面程序窗口重新打开本机链接。',
        'Reopen the private link shown in the desktop console.',
      ],
      network: [
        '无法连接。检查发布链接、代理和 hosts，或重新打开桌面程序。',
        'Connection failed. Check your link, proxy, hosts or desktop app.',
      ],
      'not-found': [
        '无法公开访问此版本。请检查版本号和仓库可见性。',
        'Release unavailable publicly. Check the tag and repository visibility.',
      ],
      address: ['请粘贴公开 GitHub 发布页或附件链接。', 'Paste a public GitHub release or asset URL.'],
      metadata: ['发布清单格式无效。', 'Invalid release metadata.'],
      rate: ['GitHub 暂时限制请求，请稍后再试。', 'GitHub rate limit reached. Try later.'],
      changed: [
        '官方附件已变化，请重新读取发布页。',
        'The release asset changed. Fetch the release again.',
      ],
      filename: ['文件名不能安全保存到本机。', 'Cannot safely save this filename.'],
      size: ['支持大于零且不超过 64 GiB 的文件。', 'Files must be non-empty and at most 64 GiB.'],
      proxy: [
        '请填写带端口的 HTTP、HTTPS 或 SOCKS5 代理地址。',
        'Enter an HTTP, HTTPS or SOCKS5 proxy with a port.',
      ],
      mapping: [
        '请选择 GitHub 域名并填写可信的公网 IP。',
        'Specify a GitHub domain and a trusted public IP.',
      ],
      consent: ['请先允许第三方镜像。', 'Enable third-party mirrors first.'],
      unsigned: ['没有官方 SHA-256，只能从 GitHub 下载。', 'No official SHA-256. Use GitHub directly.'],
      timeout: ['连接超时，请重试或切换线路。', 'Timed out. Retry or switch routes.'],
      unreachable: ['测速均未成功，请检查网络设置。', 'No routes responded. Check your connection.'],
      response: ['返回的文件大小或分段范围异常。', 'Unexpected file size or byte range.'],
      redirect: ['下载跳转到了未经允许的域名，已停止。', 'Redirect to an unapproved domain blocked.'],
      incomplete: ['传输中断，可重试下载。', 'Incomplete transfer. Retry the download.'],
      checksum: [
        'SHA-256 与官方记录不符。未发布文件，已清除分块，请换线路重试。',
        'SHA-256 mismatch. File withheld and parts discarded. Switch routes.',
      ],
      busy: ['有任务正在运行，请稍后重试。', 'A task is running. Retry shortly.'],
      disk: [
        '本地读写失败，请检查下载目录权限和剩余空间。',
        'Check download directory permissions and available space.',
      ],
      publish: [
        '无法安全保存成品，请用支持硬链接的本地目录。',
        'Use a local download folder that supports hard links.',
      ],
      folder: ['无法打开目录，请使用显示的文件路径。', 'Use the displayed path to open the folder.'],
      'hosts-format': ['无法安全读取系统 hosts 文件。', 'Cannot safely read the system hosts file.'],
      'hosts-edited': [
        '助手管理区已被外部修改，拒绝覆盖。',
        'The managed section was edited elsewhere. No changes made.',
      ],
      'hosts-conflict': [
        '系统已有这个域名的映射，拒绝覆盖。',
        'This domain already has an entry. No changes made.',
      ],
      'hosts-permission': [
        '需要管理员权限。请检查授权，或在终端运行预览中的命令。',
        'Admin rights required. Check consent or run the previewed command.',
      ],
      'hosts-write': [
        '系统写入失败，请检查权限后重新预览。',
        'System write failed. Check permissions and preview again.',
      ],
      stale: ['hosts 或输入已变化，请重新预览。', 'The file or input changed. Preview again.'],
    };
    const message = (code) => tr(...(errors[code] || errors.network));
    function notice(t = '', bad = false) {
      $('transferStatus').hidden = !t;
      text('transferStatus', t);
      $('transferStatus').className = bad ? 'note alert' : 'note';
    }
    async function post(action, body = {}, signal) {
      if (!key) throw new Error('session');
      const r = await fetch('/api/' + action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-ArchReceipt': key },
        body: JSON.stringify(body),
        signal,
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
      });
      if (r.status === 403) throw new Error('session');
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || 'network');
      return data;
    }
    function settings() {
      const type = $('connection').value;
      if (type === 'env') return { proxy: 'env' };
      if (type === 'manual') {
        const proxy = $('proxy').value.trim();
        if (!/^(?:https?|socks5h?):\/\//i.test(proxy)) throw new Error('proxy');
        return { proxy };
      }
      if (type === 'local') return { host: $('hostName').value, ip: $('hostIP').value.trim() };
      return {};
    }
    async function read(input, signal) {
      const info = parseLink(input, P);
      const { repo, tag, name } = info;
      let data;
      try {
        data = await post('read', {
          target: { repo, tag }, settings: settings(), allowPreview: P.allowPreview(input, info),
        }, signal);
      } catch (e) {
        if (!signal?.aborted) notice(message(e.message), true);
        throw e;
      }
      const result = P.makeRelease(repo, data.tag_name, data.assets);
      if (name && !result.assets.some((a) => a.name === name)) throw new Error('changed');
      return { ...result, prerelease: !!data.prerelease, requested: name };
    }
    const asset = () =>
      release?.origin === 'live' ? release.assets.find((a) => a.name === current) : null;
    const running = () => !!job?.id && !['paused', 'failed', 'done'].includes(job.state);
    function request() {
      const a = asset();
      if (!a) throw new Error('changed');
      return {
        target: {
          repo: release.repo,
          tag: release.tag,
          name: a.name,
          size: a.size,
          digest: a.digest ? 'sha256:' + a.digest : '',
        },
        settings: settings(),
        mirrors: $('allowMirrors').checked,
        route: $('mirror').value,
        workers: Number($('workers').value),
      };
    }
    const routeName = (key) =>
      ({ auto: tr('自动', 'Automatic'), direct: 'GitHub', net: 'ghproxy.net', ghproxy: 'gh-proxy.com' })[
        key
      ] || 'GitHub';
    function buttons() {
      const a = asset(),
        busy = pending || running() || probeBusy,
        live = release?.origin === 'live';
      const same = a && job?.repo === release.repo && job.tag === release.tag && job.name === a.name;
      $('selectedAsset').disabled = !live || busy;
      $('allowMirrors').disabled = !!(a && !a.digest) || busy;
      if (a && !a.digest) $('allowMirrors').checked = false;
      const allow = $('allowMirrors').checked;
      $('mirror').disabled = !allow || busy || !a;
      $('quickPing').disabled = busy || !ready;
      if (!allow) $('mirror').value = 'direct';
      $('workers').disabled = !a?.digest || busy;
      $('workers').value = a && !a.digest ? '1' : preferredWorkers;
      $('testRoutes').disabled = busy || !ready;
      text('testRoutes', a ? tr('Ping 测速', 'Ping & test') : tr('单独 Ping', 'Ping'));
      $('startDownload').disabled = busy || !ready || (!a && release?.origin !== 'sample');
      text(
        'startDownload',
        running()
          ? tr('下载中', 'Downloading')
          : release?.origin === 'sample'
            ? tr('读取真实版本', 'Load live release')
            : same && job.state === 'paused'
              ? tr('继续下载', 'Resume')
              : same && job.state === 'failed'
                ? tr('重试下载', 'Retry')
                : tr('开始下载', 'Download')
      );
      text(
        'transferTrust',
        a?.digest
          ? tr('下载后核对官方 SHA-256', 'Official SHA-256 checked at completion')
          : a
            ? tr('缺少官方摘要 · 限直连单线程', 'No official hash · direct only')
            : tr('文件保存在本机', 'Saved on your device')
      );
      $('transferTrust').className = a?.digest ? 'muted verified' : 'muted';
      text(
        'routeSummary',
        {
          direct: tr('无代理', 'No proxy'),
          manual: tr('手动代理', 'Custom proxy'),
          env: tr('环境代理', 'Environment proxy'),
          local: tr('助手内 hosts', 'In-app hosts'),
        }[$('connection').value]
      );
      $('proxyField').hidden = $('connection').value !== 'manual';
      const notes = [];
      if (!live)
        notes.push(
          tr(
            '读取公开仓库或粘贴 GitHub 附件链接后可下载。示例不会自动联网。',
            'Load a public repository or paste a release asset link. Examples stay offline.'
          )
        );
      else if (!a && release.prerelease)
        notes.push(
          tr('这是预发布版。请核对版本号并手动选择附件。', 'Pre-release. Check the tag and select an asset manually.')
        );
      else if (!a)
        notes.push(
          tr(
            '请选择一个附件。并列或架构不明确时需要手动确认。',
            'Pick an asset. Ties and uncertain matches need your input.'
          )
        );
      else {
        if (release.prerelease) notes.push(tr('当前文件属于预发布版。', 'This is a pre-release.'));
        if (a !== selection?.lead?.asset || selection?.state !== 'pick')
          notes.push(
            tr(
              '你手动指定了文件，请核对平台和架构。',
              'Manual selection. Check the platform and architecture.'
            )
          );
        notes.push(tr('测速每条线路最多读取 256 KiB。', 'Tests read up to 256 KiB per route.'));
        if (a.digest)
          notes.push(
            tr('暂停后可换线路复用完整分块。', 'Pause to change routes and reuse completed parts.')
          );
        if (allow)
          notes.push(
            tr('镜像不可用时回退 GitHub。', 'Falls back to GitHub on mirror connection errors.')
          );
      }
      text('selectionNote', notes.join(' '));
      for (const id of ['connection', 'proxy', 'hostName', 'hostIP']) $(id).disabled = busy;
    }
    function resetProbe() {
      $('connectivity').hidden = true;
      probeVersion++;
      probeBusy = false;
      measurements = [];
      renderSpeeds();
      notice();
    }
    function refresh(r, s) {
      const same = r === release,
        prev = selection;
      release = r;
      selection = s;
      if (!same || prev?.state !== s?.state || prev?.lead?.asset !== s?.lead?.asset) {
        current =
          (!same && r?.requested) ||
          (r?.origin === 'live' && s?.state === 'pick' && !r.prerelease ? s.lead.asset.name : '');
        if (!same) $('allowMirrors').checked = false;
        if (r || ready) resetProbe();
      }
      const live = r?.origin === 'live';
      $('selectedAsset').replaceChildren(
        new Option(
          live ? tr('选择一个文件', 'Choose an asset') : tr('等待读取公开发布页', 'Load a live release'),
          ''
        )
      );
      if (live)
        for (const a of r.assets)
          $('selectedAsset').add(new Option(a.name + ' · ' + size(a.size), a.name));
      $('selectedAsset').value = current;
      $('repo').placeholder = 'owner/repo' + tr(' 或 GitHub 发布链接', ' or GitHub release link');
      buttons();
      renderSpeeds();
      if (job) paint(job);
    }
    function focus() {
      // The button on the recommendation must point to the file shown on that card.
      const lead = selection?.lead?.asset;
      if (lead && selection.state === 'pick' && !release.prerelease &&
          !running() && !pending && !probeBusy && current !== lead.name) {
        current = $('selectedAsset').value = lead.name;
        resetProbe();
        buttons();
      }
      $('transfer').scrollIntoView({ block: 'start' });
      $('selectedAsset').focus({ preventScroll: true });
    }
    function renderSpeeds() {
      const t = $('speedTable');
      t.hidden = !measurements.length;
      if (t.hidden) {
        t.replaceChildren();
        return;
      }
      const cols = [
        tr('线路', 'Route'),
        'Ping',
        'HTTPS',
        tr('实测速率', 'Sample'),
        tr('分段', 'Ranges'),
        tr('使用', 'Select'),
      ];
      t.innerHTML =
        '<div class="measure head">' +
        cols.map((n) => '<span>' + esc(n) + '</span>').join('') +
        '</div>' +
        measurements
          .map((p) => {
            const selected = $('mirror').value === p.route,
              can = !p.error;
            const cells = [
              p.ping < 0 ? '—' : p.ping + ' ms',
              can ? p.latency + ' ms' : '—',
              can ? size(p.speed) + '/s' : tr('不可用', 'Failed'),
              can ? (p.range ? tr('支持', 'Yes') : tr('单线', 'Single')) : '—',
            ];
            return (
              '<div class="measure ' +
              (selected ? 'chosen' : '') +
              '"><b>' +
              esc(p.host) +
              '</b>' +
              cells
                .map((v, i) => '<span data-label="' + esc(cols[i + 1]) + '">' + esc(v) + '</span>')
                .join('') +
              '<button class="text" data-route="' +
              p.route +
              '" ' +
              (selected || !can || running() ? 'disabled' : '') +
              '>' +
              esc(selected ? tr('当前', 'In use') : tr('切换', 'Switch')) +
              '</button></div>'
            );
          })
          .join('');
    }
    $('speedTable').onclick = (e) => {
      const btn = e.target.closest('button[data-route]');
      if (!btn || running() || probeBusy || pending) return;
      $('mirror').value = btn.dataset.route;
      renderSpeeds();
    };
    async function diagnose() {
      if (probeBusy || running()) return;
      const version = ++probeVersion;
      probeBusy = true;
      buttons();
      $('connectivity').hidden = false;
      text('connectivity', tr('正在测试域名连通性…', 'Checking service connectivity…'));
      try {
        const results = await post('diagnose', {
          settings: settings(),
          mirrors: $('allowMirrors').checked,
        });
        if (version !== probeVersion) return;
        $('connectivity').innerHTML =
          '<div class="netRow"><b>' +
          tr('目标', 'Target') +
          '</b><b>Ping</b><b>HTTPS</b></div>' +
          results
            .map(
              (r) =>
                '<div class="netRow"><span>' +
                esc(r.host) +
                '</span><span>' +
                esc(r.ping < 0 ? '—' : r.ping + ' ms') +
                '</span><span>' +
                esc(r.http ? r.https + ' ms · ' + r.http : tr('未连通', 'Failed')) +
                '</span></div>'
            )
            .join('') +
          '<p>' +
          tr(
            'HTTPS 列为耗时和状态码。4xx 也表示连接成功。代理、临时映射或不支持 ICMP 时 Ping 显示「—」。',
            'HTTPS shows elapsed time and HTTP status. Even 4xx indicates connectivity. ICMP may be unavailable with a proxy or custom mapping.'
          ) +
          '</p>';
      } catch (e) {
        if (version === probeVersion) text('connectivity', message(e.message));
      } finally {
        if (version === probeVersion) {
          probeBusy = false;
          buttons();
        }
      }
    }
    $('quickPing').onclick = diagnose;
    $('testRoutes').onclick = async () => {
      if (!asset()) {
        $('quickNetwork').scrollIntoView({ block: 'center' });
        return diagnose();
      }
      if (probeBusy || running()) return;
      const version = ++probeVersion;
      probeBusy = true;
      measurements = [];
      renderSpeeds();
      buttons();
      notice(tr('正在请求同一个文件的小段数据…', 'Testing the same file on each route…'));
      try {
        const data = await post('probe', request());
        if (version !== probeVersion) return;
        measurements = data;
        const first = data.find((p) => !p.error);
        notice(
          first
            ? tr('本次最快为 ', 'Fastest sample on ') +
                first.host +
                tr(
                  '。HTTPS 包含重定向和响应等待。Ping 不可用或走代理时显示「—」。',
                  '. HTTPS includes redirects and response time. A dash indicates no ICMP result or a proxy.'
                )
            : message('unreachable'),
          !first
        );
        renderSpeeds();
      } catch (e) {
        if (version === probeVersion) notice(message(e.message), true);
      } finally {
        if (version === probeVersion) {
          probeBusy = false;
          buttons();
        }
      }
    };
    $('networkJump').onclick = () => {
      $('networkOptions').open = true;
      $('networkOptions').scrollIntoView({ block: 'center' });
      $('connection').focus({ preventScroll: true });
    };
    $('selectedAsset').onchange = () => {
      current = $('selectedAsset').value;
      resetProbe();
      buttons();
    };
    $('mirror').onchange = renderSpeeds;
    $('allowMirrors').onchange = () => {
      resetProbe();
      buttons();
    };
    for (const id of ['connection', 'hostName', 'hostIP', 'proxy'])
      $(id).oninput = () => {
        resetProbe();
        buttons();
        if (id === 'hostName' || id === 'hostIP') clearPlan();
      };
    function clearPlan() {
      hostVersion++;
      plan = null;
      $('hostPlan').hidden = $('hostApply').hidden = true;
    }
    let hostVersion = 0;
    async function preview(remove) {
      clearPlan();
      const seq = ++hostVersion;
      const hosts = remove
        ? { remove: true }
        : { host: $('hostName').value, ip: $('hostIP').value.trim() };
      try {
        const p = await post('hosts', { hosts });
        if (seq !== hostVersion) return;
        plan = { ...hosts, revision: p.revision };
        const lines = [
          p.path,
          tr('原映射  ', 'Before  ') + (p.before || '—'),
          tr('新映射  ', 'After   ') + (p.after || '—'),
        ];
        if (!p.changed) lines.push(tr('无需修改。', 'No changes needed.'));
        if (p.command)
          lines.push(
            tr(
              '权限不足时，在终端执行本次预览对应的命令',
              'If permission is denied, run this command in Terminal'
            ),
            p.command
          );
        text('hostPlan', lines.join('\n'));
        $('hostApply').hidden = !p.changed;
      } catch (e) {
        if (seq === hostVersion) text('hostPlan', message(e.message));
      }
      if (seq === hostVersion) $('hostPlan').hidden = false;
    }
    $('previewWrite').onclick = () => preview(false);
    $('previewRemove').onclick = () => preview(true);
    $('hostApply').onclick = async () => {
      if (!plan) return;
      const hosts = plan;
      plan = null;
      $('hostApply').hidden = true;
      try {
        const p = await post('apply', { hosts });
        text('hostPlan', tr('已修改。备份保存在 ', 'Changes saved. Backup at ') + p.backup);
        resetProbe();
      } catch (e) {
        text('hostPlan', $('hostPlan').textContent + '\n' + message(e.message));
      }
    };
    function paint(s) {
      job = s;
      $('fileJob').hidden = !s.id;
      if (!s.id) {
        buttons();
        return;
      }
      const now = performance.now();
      if (last?.id !== s.id) {
        rate = 0;
        last = null;
      }
      const net = Math.max(0, s.received - s.reused);
      if (last && now - last.now > 200) rate = Math.max(0, (1000 * (net - last.net)) / (now - last.now));
      if (!last || now - last.now > 200) last = { id: s.id, net, now };
      const pct = s.size > 0 ? Math.max(0, Math.min(100, (s.received / s.size) * 100)) : 0;
      $('transferBar').value = pct;
      text('jobName', s.name);
      text('jobPercent', pct.toFixed(1) + '%');
      const phases = {
        resolving: tr('核对发布版', 'Checking release'),
        probing: tr('测速选线', 'Testing routes'),
        downloading: tr('下载中', 'Downloading'),
        verifying: tr('正在合并并校验', 'Assembling and verifying'),
        failed: tr('失败', 'Failed'),
        paused: tr('已暂停', 'Paused'),
        done: s.verified
          ? tr('SHA-256 校验一致', 'SHA-256 matched')
          : tr('已下载，官方未提供摘要', 'Saved without official hash'),
      };
      const stats = [phases[s.state], s.viaAPI ? 'GitHub API' : routeName(s.route), size(s.received) + ' / ' + size(s.size)];
      if (s.workers) stats.push(s.workers + tr(' 路', ' connections'));
      if (s.state === 'downloading') {
        stats.push(size(Math.round(rate)) + '/s');
        if (rate > 0)
          stats.push(tr('还需约 ', 'About ') + Math.ceil((s.size - s.received) / rate) + ' s');
      }
      if (s.reused) stats.push(tr('续传复用 ', 'Reused ') + size(s.reused));
      if (s.fallback)
        stats.push(
          s.fallback === 'single'
            ? tr('不支持分段，已改用单线', 'Server ignored ranges. Single connection.')
            : tr('镜像失败，已回退 GitHub', 'Mirror failed. Using GitHub.')
        );
      text('jobStats', stats.join(' · '));
      text('jobHash', s.digest || '');
      $('jobResult').className = s.error ? 'note alert' : 'note';
      text(
        'jobResult',
        s.error
          ? message(s.error)
          : s.path ||
              (s.state === 'paused'
                ? tr(
                    '可切换线路后继续。只复用已完成的分块。',
                    'Switch routes and resume. Only complete parts are reused.'
                  )
                : tr('请保持桌面程序运行。', 'Keep the desktop app running.'))
      );
      $('pauseDownload').hidden = !running();
      $('openDownload').hidden = s.state !== 'done';
      buttons();
      renderSpeeds();
    }
    async function poll() {
      clearTimeout(timer);
      try {
        const s = await post('status');
        ready = true;
        paint(s);
        if (running()) timer = setTimeout(poll, 480);
      } catch (e) {
        ready = false;
        buttons();
        notice(message(e.message), true);
        if (e.message !== 'session') timer = setTimeout(poll, 3000);
      }
    }
    $('startDownload').onclick = async () => {
      if (running() || pending || probeBusy || !ready) return;
      if (release?.origin === 'sample') {
        $('sourceForm').requestSubmit();
        return;
      }
      pending = true;
      buttons();
      notice();
      try {
        paint(await post('start', request()));
        timer = setTimeout(poll, 220);
      } catch (e) {
        notice(message(e.message), true);
        if (e.message === 'busy') poll();
      } finally {
        pending = false;
        buttons();
      }
    };
    $('pauseDownload').onclick = async () => {
      try {
        await post('pause', { id: job.id });
      } catch (e) {
        notice(message(e.message), true);
      }
    };
    $('openDownload').onclick = async () => {
      try {
        await post('folder', { id: job.id });
      } catch (e) {
        notice(message(e.message), true);
      }
    };
    poll();
    return { read, refresh, focus, message };
  };
})(globalThis);
