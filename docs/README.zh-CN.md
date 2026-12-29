# ArchReceipt · GitHub 下载助手

[English](../README.md) · [真实错包复测](evidence.md)

GitHub 发布页写着 x64、ARM64、portable、FOSS，到底下哪个？选好设备和安装偏好，查看筛选原因，再把下载的文件放回工具，核对摘要和包内程序头。

![下载助手](picker.png)

## 直接试

1. 用近期桌面浏览器打开 `index.html` 或已构建的 `ArchReceipt.html`。默认用 LocalSend 的 23 个附件演示，快照不会联网刷新。
2. 试着把“安装偏好”切到免安装。再点 Flow，给 Android ARM64 选择是否需要 FOSS 变体。遇到同级候选，可展开附件逐项核对。
3. 进入“验文件”，点“试试 4 个示例包”。有两个包的内部架构与外部标注冲突。点开证据可见文件路径和程序头。
4. 要筛自己的发布版，输入公开的 `owner/repo` 或 GitHub Release 链接，点击“读取”。如果只想离线操作，可用“粘贴文件名”，每行一个。

**扩展安装**。解压扩展包，在 Chrome 或 Edge 的扩展管理页打开开发者模式，选择“加载已解压的扩展程序”，指向含 `manifest.json` 的目录。点扩展图标后，本机页面会预填当前 GitHub 项目。确认公开项目后再点“读取”。仅需 `activeTab` 权限。

## 生成 README 下载表

在附件清单下方点“生成 README 下载表”。复制 Markdown 或下载草稿即可。链接固定到当前公开版本，提醒读者哪些结果仅根据文件名判断。并列、架构不明、预发布、当前本地检查存在异常的候选不会自动生成直链。手工粘贴文件名时不提供这个功能。发布前请复核，更新版本时重新生成。

## 给维护者

安装 Node.js 22 或更新版本，无需安装运行依赖。

```sh
npm run build
npm test
node examples/generate.cjs
node bin/archreceipt.cjs --expect linux-arm64,macos-x64 dist/examples/*.zip
node bin/archreceipt.cjs --target windows-x64 MyApp.exe
node bin/archreceipt.cjs --json builds/*.zip > receipt.json
```

浏览器版生成在 `dist/ArchReceipt.html`，扩展目录在 `dist/extension`。示例会主动返回 1。没有通配符展开的终端请逐个写出文件路径。

- `--expect` 对照整批计划发布的平台，能发现漏发。`--target` 为一个文件补充期望目标，不能覆盖错误的原标签。
- 返回值 0 表示已通过，1 表示有不符、未确认或漏发，2 表示参数或文件读取错误。`--json` 和 `--markdown` 均支持导出。报告包含文件名与包内路径，分享前请检查。
- 浏览器可对照所选附件的 GitHub SHA-256。命令行专注程序头核对。校验值相符，仍可能打错架构。

## 能查什么

识别 PE、ELF、Mach-O，支持 ZIP、TAR、GZIP、TGZ、IPA、APK。可读 APK 的原生库和 IPA 的主程序。DMG、MSI、DEB、RPM 可按文件名筛选，暂不解包读取内部程序。普通 ELF 不能证明某个发行版可用。安装器可能只显示它自身的架构。工具不检测恶意软件、签名有效性和设备授权。

每批最多 40 个文件，单文件 128 MiB，展开后 192 MiB，4,096 个条目，最多 512 个可识别程序头。只查一层，嵌套包请单独检查。遇到重复路径、ZIP64、加密或不可读格式，会提示人工确认。

只有点击“读取”时才向 GitHub API 发送项目名和可选版本号，不携带登录凭据。主动点下载或原发布页会访问 GitHub。本地核对不会上传、执行或解压写入文件。
