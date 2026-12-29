# ArchReceipt

**Which file should I download, and did I get the right build?**

[简体中文](docs/README.zh-CN.md) · [Real release check](docs/evidence.md) · [Contributing](CONTRIBUTING.md)

Pick a GitHub release asset for your device. After download, drop the file back into the same page to compare its SHA-256 and native headers. Maintainers can run the same header checks before publishing.

![ArchReceipt picks a Windows build and explains the rejected alternatives](docs/picker.png)

## Try it in a minute

1. Open `index.html` in a recent desktop browser. A LocalSend snapshot is ready, including its 23 attachments.
2. Switch between a Windows x64 installer and a portable archive. Or try **Flow** to see why six APKs need both a processor and an edition.
3. Click **Check files → Try 4 example archives**. Two labels disagree with the contents. Expand the rows for the exact path, format and CPU.
4. For a real release, enter `owner/repo` or an HTTPS GitHub release URL and click **Find**. Only use public repositories. Use **Paste file list** for a completely offline session.

To make the standalone HTML and unpacked Chrome/Edge extension, run `npm run build` using Node.js 22 or later. No runtime packages are required. Open `dist/ArchReceipt.html`, or load `dist/extension` as an unpacked extension in the browser's developer mode. The extension uses `activeTab` after a toolbar click to prefill the project and optional tag. No code runs on GitHub pages.

## What makes the check useful

All four ZIP files in the [Factotum 0.7.0 case](docs/evidence.md) matched their published SHA-256 digests. **Two contained a CPU architecture different from the label.** ArchReceipt reproduced both discrepancies without executing any of the binaries. A digest answers a different question from a CPU header.

![A real inspection showing two architecture mismatches](docs/inspection.png)

## Give users a download table

Below the attachment list, choose **Make a README download table**. Copy the Markdown or download it for review. Links are pinned to the selected public release. The draft marks filename-based choices and omits direct links for unresolved variants, unconfirmed architectures, prereleases or conflicting results in the current local check. Paste-only input cannot generate trusted release URLs. Recheck the package requirements and update the version when publishing.

## Pre-release checks

```sh
node examples/generate.cjs
node bin/archreceipt.cjs --expect linux-arm64,linux-x64,macos-arm64,macos-x64 dist/examples/*.zip

# Specify the target for a single unlabelled file.
node bin/archreceipt.cjs --target windows-x64 MyApp.exe

# CI consumers can keep the exit status and collect evidence.
node bin/archreceipt.cjs --json builds/*.zip > receipt.json
node bin/archreceipt.cjs --markdown builds/*.tar.gz > receipt.md
```

The example intentionally exits with code 1. File paths are explicit. On shells without glob expansion, pass the individual paths. The CLI runs offline and accepts a mixture of files. JSON has schema `archreceipt/v1`. Exported reports include asset names and internal paths. Review them before sharing.

| Exit | Meaning |
|---|---|
| 0 | All header checks passed and all requested targets were covered |
| 1 | Mismatch, inconclusive file or missing target |
| 2 | Bad arguments, unreadable path or directory |

Use `--expect` to require a set of canonical targets across the entire release. Use `--target` to supply missing information for one file. A manual target cannot turn a conflicting filename green. Target vocabulary lives in [labels.js](src/labels.js). A common set is `windows-x64`, `macos-arm64`, `macos-universal` and `linux-arm64`.

## Boundaries

- Picking uses names, package preferences and optional browser hints. Missing CPU tags and equally ranked candidates are shown for review. A filename gives no guarantee about contents. The app never silently installs or runs a download.
- Source archives, checksums, signatures and debug symbols are screened out where recognizable. CLI or FOSS labels depend on project conventions. Check requirements such as OS version, libc, driver and app edition.
- Header inspection covers PE, ELF and thin/fat Mach-O in raw files, ZIP, TAR, GZIP, TAR.GZ, APK and IPA. APK checks native ABI directories. An IPA checks a main executable under `Payload/*.app`. Generic ELF cannot prove a Linux distribution. An EXE may contain a bootstrapper. Signature, dependencies, safety and actual execution remain untested.
- DMG, MSI, DEB, RPM and other opaque containers can be suggested by name. The browser can compare an available GitHub SHA-256 even when header inspection is inconclusive. The CLI checks headers only.
- One archive level. 128 MiB per input, 192 MiB expanded, 4,096 entries, 512 recognized headers, 40 files per browser batch. Unsupported compression, encrypted ZIPs, ZIP64, repeated paths and malformed input require review. Archive names are never written to the filesystem.
- **Network**. Find calls `api.github.com` without credentials. The project name and optional tag are sent to GitHub. Release and download links open GitHub when clicked. Examples, pasted names and local checks work offline. The app has no analytics or persistent storage. Browser support for compressed files depends on native `DecompressionStream`.

## Develop

```sh
npm test
npm run build
node scripts/survey.cjs
```

The optional browser suite requires Playwright and Chromium in the development environment. Run `npm run test:ui` and `node tests/extension.cjs` with a Chrome for Testing build for the extension. Set `CHROMIUM` to select a local executable. The main application and ordinary tests have no npm dependencies.

[Release picker](src/picker.js) · [Header readers](src/native.js) · [Archive readers](src/archives.js) · [Verdicts](src/core.js) · [Browser UI](src/app.js)
