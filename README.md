# ArchReceipt

**应该下载哪个文件？下载的版本真的正确吗？**

**Which file should I download, and did I get the right build?**

[简体中文详细版 / Detailed Chinese guide](docs/README.zh-CN.md) · [真实发布物复测 / Real release check](docs/evidence.md) · [贡献指南 / Contributing](CONTRIBUTING.md)

为自己的设备选择合适的 GitHub Release 附件。下载完成后，将文件拖回同一页面，分别核对 SHA-256 和原生程序头。维护者也可以在发布前运行相同的程序头检查。

Pick a GitHub release asset for your device. After download, drop the file back into the same page to compare its SHA-256 and native headers. Maintainers can run the same header checks before publishing.

![ArchReceipt 选择 Windows 程序包并解释其他选择被排除的原因 / ArchReceipt picks a Windows build and explains the rejected alternatives](docs/picker.png)

## 桌面版下载引擎 / Desktop download engine

[查看模拟下载的桌面控制界面 / See the desktop controls in a simulated transfer](docs/desktop.png)

以普通用户权限运行对应平台的可执行文件。程序会在默认浏览器中打开界面，使用随机的 `127.0.0.1` 端口。请保持终端窗口开启，不要分享私有链接。也可以使用 Go 1.25 或更新版本从源码构建，无需第三方 Go 包。

Run the binary for your platform as a regular user. It opens the UI in your default browser on a random `127.0.0.1` port. Keep the console open and its private link to yourself. Alternatively, build from source with Go 1.25 or newer and no third-party Go packages.

```sh
go run .
go test ./...
go build -trimpath -o ArchReceipt .
./ArchReceipt --no-open --dir ./downloads
```

- 选包前先测试 GitHub 连通性。桌面版支持公开仓库、Release 页面及 GitHub 附件链接，包括 `/releases/latest/download/FILE`。程序固定所选版本标签，并在下载前重新核对名称、大小和可用的 SHA-256。

  Test GitHub connectivity before choosing an asset. The desktop picker accepts a public repository, a release page or a GitHub asset link, including `/releases/latest/download/FILE`. It pins the selected tag and rechecks the name, size and optional SHA-256 before starting.
- GitHub 下载服务器连接失败时，若已核实发布记录、附件 ID 和 SHA-256，桌面版可以通过 [GitHub 官方附件接口](https://docs.github.com/en/rest/releases/assets#get-a-release-asset) 重试。沿用相同的网络设置，最终状态标明 **GitHub API**。无需账户令牌或第三方服务，仍受 GitHub 请求限额约束。

  If the GitHub download host fails to connect, the desktop app can retry through the [official asset endpoint](https://docs.github.com/en/rest/releases/assets#get-a-release-asset) for files with a verified release record, asset ID and SHA-256. This uses the same network settings. The final status shows **GitHub API**. No account token or third-party service is required. GitHub rate limits apply.
- 默认直连下载。启用外部镜像会向 ghproxy.net 和 gh-proxy.com 披露公开附件链接。对比可用的 ICMP 延迟、HTTPS 响应时间，以及每条线路最多 256 KiB 的下载样本。自动选线依据样本速率；网络状况可能变化。

  Download directly by default. Opting into external mirrors discloses the public asset URL to ghproxy.net and gh-proxy.com. Compare ICMP when available, HTTPS response time and a sample of up to 256 KiB per route. Automatic selection uses the sample rate. Network conditions can change.
- 服务器支持 Range 时最多使用八路并发连接。暂停后重新选择同一附件可复用完整分块。小文件或不支持分段的服务器使用单连接。无官方摘要时，仅支持 GitHub 直连单连接下载。

  Use up to eight parallel connections on range-capable servers. Pause and reselect the same asset to reuse complete parts. Small assets or servers ignoring ranges use one stream. Without an official digest only single-stream GitHub downloads are enabled.
- 下载文件保存于 `~/Downloads/ArchReceipt`，同名文件自动编号。合并分块时要预留最多两倍文件大小的空间，并使用支持硬链接的本地磁盘。单个非空文件最大 64 GiB。摘要不符会阻止最终文件生成并丢弃错误分块；摘要一致并不代表发布者可信。

  Completed files appear in `~/Downloads/ArchReceipt` with numbered names for collisions. Allow up to twice the file size for assembly, on a local volume supporting hard links. Maximum 64 GiB per nonempty file. A mismatched digest blocks publication and discards bad parts. A matching digest alone cannot establish publisher trust.
- 可配置带明确端口的 HTTP、HTTPS 或 SOCKS5 代理，或读取环境代理设置。也可将一个经过确认的 GitHub 域名映射至可信公网 IP，同时保留 TLS 主机名验证。两种方式都不会修改系统代理。

  Configure HTTP, HTTPS or SOCKS5 with an explicit port, or choose environment proxy settings. The app can alternatively map one approved GitHub hostname to a trusted public IP while retaining TLS hostname validation. Neither option changes the system proxy.
- 修改系统 hosts 是单独的可选操作，必须先预览再明确确认。Windows 可仅为该次编辑请求提权；macOS 或 Linux 的预览提供一次性终端命令。已有不受管理的别名或预览后发生变化时拒绝写入。每次写入会在原文件旁生成 `hosts.ArchReceipt.*.bak`。使用 **预览撤销（Preview undo）** 只移除本工具管理的区块。请妥善保管备份，勿公开。

  System hosts editing is separate and opt-in. Preview the change, then explicitly confirm it. Windows can request elevation for just the one edit. On macOS or Linux the preview includes a one-shot terminal command. Edits refuse existing unmanaged aliases and changed previews. Each write makes a `hosts.ArchReceipt.*.bak` beside the original. Use **Preview undo** to remove only the managed block. Keep these backups private.
- 使用 `--notices` 查看 [Go 许可证](docs/GO-LICENSE.txt)。运行 `npm run test:desktop:ui`，配合 Playwright 进行仅限本机的界面集成测试。网页和扩展不会启动或连接桌面辅助程序。

  Use `--notices` for the [Go license](docs/GO-LICENSE.txt). Run `npm run test:desktop:ui` with Playwright for local-only UI integration tests. Browser pages and extensions do not launch or connect to the helper.

## 一分钟体验便携网页版 / Try the portable browser tool in a minute

1. 使用近期桌面浏览器打开 `index.html`，内置 LocalSend 快照及其 23 个附件。

   Open `index.html` in a recent desktop browser. A LocalSend snapshot is ready, including its 23 attachments.
2. 在 Windows x64 安装包与免安装压缩包之间切换，或尝试 **Flow**，了解为何六个 APK 需要同时区分处理器与版本系列。

   Switch between a Windows x64 installer and a portable archive. Or try **Flow** to see why six APKs need both a processor and an edition.
3. 点击 **验文件 → 试试 4 个示例包**。其中两个包的标签与实际内容不符，展开列表可查看准确路径、格式及 CPU 架构。

   Click **Check files → Try 4 example archives**. Two labels disagree with the contents. Expand the rows for the exact path, format and CPU.
4. 输入 `owner/repo` 或公开 GitHub Release URL，点击 **读取**。若 GitHub 没有正式版，仓库查询可能显示明确标注的预发布版。显式标签和 `/releases/latest` 含义不变，预发布版需要手动选包。

   Enter `owner/repo` or a public GitHub release URL and click **Find**. If GitHub reports no stable release, a repository lookup can show a marked pre-release. Explicit tags and `/releases/latest` keep their original meaning. A pre-release requires a manual file choice.

## 核对本地校验清单 / Check a local checksum list

对于私有或离线项目，请选 **使用本地清单**。可粘贴文件名，或导入不超过 1 MB、最多 1,000 项的 UTF-8 文本。支持 GNU 和 BSD 格式的 SHA-256 清单。文件名不得包含目录；同名文件的摘要冲突会阻止导入。

For private or offline projects, choose **Use local list**. Paste filenames or import a UTF-8 text file up to 1 MB with up to 1,000 entries. GNU and BSD SHA-256 lines are supported. Use bare filenames without directories. Conflicting digests for the same filename stop the import.

选定目标后点击 **核对下载文件** 并打开已下载的文件，工具分别核对清单 SHA-256 和原生程序头。请自行验证清单来源。本地清单只留在设备上，不能生成下载链接。

Select a target, click **Check download**, then open the downloaded file. The tool compares your list's SHA-256 and inspects the native headers separately. Verify the source of the list independently. Local lists stay on the device and cannot create download links.

要核对完整 ArchReceipt 清单中的全部 11 项发布物及 8 个原生程序包，运行 `node tests/release.cjs PATH_TO_RELEASE_FOLDER`。未指定路径时，使用该标签 Git 工作区中的 `beta/`。

To verify all eleven artifacts against a complete ArchReceipt release manifest and inspect its eight native packages, run `node tests/release.cjs PATH_TO_RELEASE_FOLDER`. With no path the check uses `beta/` in the tagged Git checkout.

使用 Node.js 22 或更新版本运行 `npm run build`，生成独立 HTML 和未打包的 Chrome/Edge 扩展，无需运行时依赖。打开 `dist/ArchReceipt.html`，或在浏览器开发者模式中加载 `dist/extension`。点击扩展图标后使用 `activeTab` 预填项目和可选标签，不会在 GitHub 页面运行代码。

To make the standalone HTML and unpacked Chrome/Edge extension, run `npm run build` using Node.js 22 or later. No runtime packages are required. Open `dist/ArchReceipt.html`, or load `dist/extension` as an unpacked extension in the browser's developer mode. The extension uses `activeTab` after a toolbar click to prefill the project and optional tag. No code runs on GitHub pages.

## 为什么检查有用 / What makes the check useful

[Factotum 0.7.0 真实案例](docs/evidence.md) 的四个 ZIP 均符合公开 SHA-256 摘要，但 **其中两个包内 CPU 架构与标签不一致**。ArchReceipt 在未执行任何二进制文件的情况下复现两项差异。摘要和 CPU 程序头解决的是不同的问题。

All four ZIP files in the [Factotum 0.7.0 case](docs/evidence.md) matched their published SHA-256 digests. **Two contained a CPU architecture different from the label.** ArchReceipt reproduced both discrepancies without executing any of the binaries. A digest answers a different question from a CPU header.

![两处架构不匹配的真实检查结果 / A real inspection showing two architecture mismatches](docs/inspection.png)

## 为用户生成下载表 / Give users a download table

在附件列表下方选择 **生成 README 下载表**，复制 Markdown 或下载后复核。链接固定到所选公开版本。草稿标出基于文件名的选择；未明确变体、架构不明、预发布或当前本地校验冲突时，不生成直链。仅粘贴文件名不能生成可信 Release 链接。发布前请重新核对包要求并更新版本。

Below the attachment list, choose **Make a README download table**. Copy the Markdown or download it for review. Links are pinned to the selected public release. The draft marks filename-based choices and omits direct links for unresolved variants, unconfirmed architectures, prereleases or conflicting results in the current local check. Paste-only input cannot generate trusted release URLs. Recheck the package requirements and update the version when publishing.

## 发布前检查 / Pre-release checks

```sh
node examples/generate.cjs
node bin/archreceipt.cjs --expect linux-arm64,linux-x64,macos-arm64,macos-x64 dist/examples/*.zip

# 为单个未标记文件指定目标 / Specify the target for a single unlabelled file.
node bin/archreceipt.cjs --target windows-x64 MyApp.exe

# CI 可保留退出状态并收集证据 / CI consumers can keep the exit status and collect evidence.
node bin/archreceipt.cjs --json builds/*.zip > receipt.json
node bin/archreceipt.cjs --markdown builds/*.tar.gz > receipt.md
```

示例会故意以状态码 1 退出。文件路径需明确指定；不支持通配符展开的终端应逐个传入文件路径。CLI 离线运行，接受混合格式文件。JSON 使用 `archreceipt/v1` 结构。报告包含附件名称和包内路径，分享前请复核。

The example intentionally exits with code 1. File paths are explicit. On shells without glob expansion, pass the individual paths. The CLI runs offline and accepts a mixture of files. JSON has schema `archreceipt/v1`. Exported reports include asset names and internal paths. Review them before sharing.

| 退出码 / Exit | 含义 / Meaning |
|---|---|
| 0 | 所有程序头检查通过，覆盖全部请求的目标 / All header checks passed and all requested targets were covered |
| 1 | 不匹配、无法确认或缺少目标 / Mismatch, inconclusive file or missing target |
| 2 | 参数错误、路径不可读或为目录 / Bad arguments, unreadable path or directory |

使用 `--expect` 要求整批发布物覆盖指定的标准目标；使用 `--target` 补充单个文件缺失的目标信息。手动目标不能让冲突的原标签变为通过。目标词汇见 [labels.js](src/labels.js)，常见值包括 `windows-x64`、`macos-arm64`、`macos-universal` 和 `linux-arm64`。

Use `--expect` to require a set of canonical targets across the entire release. Use `--target` to supply missing information for one file. A manual target cannot turn a conflicting filename green. Target vocabulary lives in [labels.js](src/labels.js). A common set is `windows-x64`, `macos-arm64`, `macos-universal` and `linux-arm64`.

## 功能边界 / Boundaries

- 筛选依据文件名、包类型偏好及可选浏览器提示。缺失 CPU 标签或排名相同的候选会提示人工复核。文件名不能保证实际内容，程序不会静默安装或运行下载的文件。

  Picking uses names, package preferences and optional browser hints. Missing CPU tags and equally ranked candidates are shown for review. A filename gives no guarantee about contents. The app never silently installs or runs a download.
- 可识别的源码包、校验清单、签名文件及调试符号会被排除。CLI、FOSS 等标记依赖项目自己的命名约定。请核对操作系统版本、libc、驱动及应用版本等要求。

  Source archives, checksums, signatures and debug symbols are screened out where recognizable. CLI or FOSS labels depend on project conventions. Check requirements such as OS version, libc, driver and app edition.
- 程序头检查支持原始文件、ZIP、TAR、GZIP、TAR.GZ、APK 和 IPA 中的 PE、ELF 及 thin/fat Mach-O。APK 检查原生 ABI 目录；IPA 检查 `Payload/*.app` 下的主程序。通用 ELF 无法证明特定 Linux 发行版兼容性；EXE 可能只是安装引导程序。不验证签名、依赖、安全性或实际执行结果。

  Header inspection covers PE, ELF and thin/fat Mach-O in raw files, ZIP, TAR, GZIP, TAR.GZ, APK and IPA. APK checks native ABI directories. An IPA checks a main executable under `Payload/*.app`. Generic ELF cannot prove a Linux distribution. An EXE may contain a bootstrapper. Signature, dependencies, safety and actual execution remain untested.
- DMG、MSI、DEB、RPM 等不透明容器可按名称推荐。即使无法确定内部程序头，网页版仍可核对可用的 GitHub SHA-256。CLI 仅检查程序头。

  DMG, MSI, DEB, RPM and other opaque containers can be suggested by name. The browser can compare an available GitHub SHA-256 even when header inspection is inconclusive. The CLI checks headers only.
- 仅检查一层归档。每个输入最大 128 MiB、展开最大 192 MiB、最多 4,096 个条目和 512 个可识别程序头，浏览器每批最多 40 个文件。不支持的压缩格式、加密 ZIP、ZIP64、重复路径和畸形输入需要人工复核。归档路径永远不会写入文件系统。

  One archive level. 128 MiB per input, 192 MiB expanded, 4,096 entries, 512 recognized headers, 40 files per browser batch. Unsupported compression, encrypted ZIPs, ZIP64, repeated paths and malformed input require review. Archive names are never written to the filesystem.
- **便携网页版**：点击读取时，不带凭据访问 `api.github.com`，发送项目名和可选标签。点击发布页及下载链接时会打开 GitHub。示例、粘贴文件名及本地检查均支持离线。程序没有分析统计或持久存储；压缩文件支持取决于浏览器原生 `DecompressionStream`。

  **Portable web app**. Find calls `api.github.com` without credentials. The project name and optional tag are sent to GitHub. Release and download links open GitHub when clicked. Examples, pasted names and local checks work offline. The app has no analytics or persistent storage. Browser support for compressed files depends on native `DecompressionStream`.

## 开发 / Develop

```sh
npm test
npm run build
node scripts/survey.cjs
```

可选浏览器测试需要开发环境安装 Playwright 和 Chromium。运行 `npm run test:ui`，并使用 Chrome for Testing 执行 `node tests/extension.cjs` 测试扩展。设置 `CHROMIUM` 可指定本地可执行文件。主程序和普通测试无需 npm 依赖。

The optional browser suite requires Playwright and Chromium in the development environment. Run `npm run test:ui` and `node tests/extension.cjs` with a Chrome for Testing build for the extension. Set `CHROMIUM` to select a local executable. The main application and ordinary tests have no npm dependencies.

### 验证实际下载 / Verify a real download

```sh
npm run build:desktop
npm run test:live
```

可选实网测试将固定版本的 [bat 发布物](https://github.com/sharkdp/bat/releases/tag/v0.27.0) 下载至临时目录。它会暂停并重启桌面程序，验证完整分块被复用，故意损坏一个测试分块验证阻止输出，并使用 Node 的 SHA-256 重新核对每个成功文件。下载物不会执行，测试结束后清理临时目录。默认仅使用 GitHub。

The optional live test downloads a pinned [bat release](https://github.com/sharkdp/bat/releases/tag/v0.27.0) into a temporary directory. It pauses and restarts the desktop program, verifies that complete ranges were reused, corrupts one test range to check that publication is blocked, and rechecks every successful file with Node's SHA-256. Downloaded files are never executed and the temporary directory is removed. The default test uses GitHub only.

使用 `npm run test:live -- --mirrors` 可增加 gh-proxy.com 和 ghproxy.net；这些服务会收到公开附件链接。追加 `--env-proxy` 可使用环境代理。设置 `ARCH_BINARY` 可复测解压后的桌面可执行文件。实网测试可能因限流、路由故障或服务器停止支持 Range 而失败。[查看测试记录](docs/evidence.md)。

Use `npm run test:live -- --mirrors` to include gh-proxy.com and ghproxy.net. These services receive the public asset URL. Add `--env-proxy` to use the environment proxy. Set `ARCH_BINARY` to test an extracted desktop executable. Real network tests can fail on a rate limit, a route outage or a server that no longer supports ranges. [See the test record](docs/evidence.md).

[发布物筛选 / Release picker](src/picker.js) · [程序头读取 / Header readers](src/native.js) · [归档读取 / Archive readers](src/archives.js) · [判断逻辑 / Verdicts](src/core.js) · [网页界面 / Browser UI](src/app.js)
