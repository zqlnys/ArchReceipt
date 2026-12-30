# What we checked

Snapshot on 2026-12-29. These checks assess specific tasks. They do not measure adoption or population-wide accuracy.

## Four downloads whose published hashes all matched

[Factotum issue 145](https://github.com/snowplow/factotum/issues/145) reported a cross-compilation mix-up in [release 0.7.0](https://github.com/snowplow/factotum/releases/tag/0.7.0). We read the four public archives without executing the payloads. All four SHA-256 values matched the GitHub asset digests. The independent `file` utility agreed with the architecture reported by ArchReceipt in every case.

| Label suffix | SHA-256 prefix | Header in `factotum` | Outcome |
|---|---|---|---|
| `darwin_arm64.zip` | `b6158e7aba39` | Mach-O arm64 | Match |
| `darwin_x86_64.zip` | `817f93d4bdfb` | Mach-O arm64 | Mismatch |
| `linux_arm64.zip` | `dd2f11581cbb` | ELF x86-64 | Mismatch |
| `linux_x86_64.zip` | `df5b5b1da6e0` | ELF x86-64 | Match |

To reproduce, download the four files from that exact release. Read the [release metadata](https://api.github.com/repos/snowplow/factotum/releases/tags/0.7.0) to compare SHA-256 values with the full digests. Assets may be replaced by a maintainer. From the repository root, with the ZIP files in `downloads`, run the following on a POSIX shell.

```sh
node bin/archreceipt.cjs --expect macos-arm64,macos-x64,linux-arm64,linux-x64 downloads/factotum_0.7.0_*.zip
for asset in downloads/factotum_0.7.0_*.zip
do
  printf '%s\n' "$asset"
  unzip -p "$asset" factotum | file -
done
```

The first command should return 1 for these historical files. A similar historical case was reported in [Micronaut Starter issue 2999](https://github.com/micronaut-projects/micronaut-starter/issues/2999). Neither example implies a problem with current releases.

## What can be decided from names alone?

[Flow issue 1015](https://github.com/Flow-Tube/Flow/issues/1015) asks which APK to download. [Version 2.2.1](https://github.com/Flow-Tube/Flow/releases/tag/v2.2.1) has six APKs and a checksum list. For ARM64, `flow-arm64-v8a.apk` and `flow-foss-arm64-v8a.apk` are both plausible. The picker leaves them tied until the user expresses an edition preference. A name alone cannot establish which features were removed in a FOSS build.

- [First list](../tests/release-names.json) covers 29 public projects and 1,189 asset names. There were 24 assets per release at the median. [The 39 scenarios](../tests/decisions.json) are curated regression cases, including deliberate abstentions. Each tuple gives a zero-based release index, OS, CPU, mode, expected state and optional filename.
- [Second list](../tests/second-sample.json) covers 19 additional projects and 336 asset names. `node scripts/survey.cjs` evaluates Windows x64, macOS ARM64 and Linux x64 for each. Out of 57 combinations, 37 returned a leading choice, 2 tied, 6 required confirmation and 12 had no supported match. That distribution reports coverage. No 57-device installation test was performed.
- The lists were selected for diverse release conventions. They are convenience samples. Only filenames and public version identifiers are included. Four initial examples and the Flow example also store public sizes and available digests in [samples.js](../src/samples.js).

## Why these checks coexist

[Yatko](https://github.com/argval/yatko) provides clean download links, platform detection and checksum information. [dra](https://github.com/devmatteini/dra) automates release asset selection and installation. [go-exec-format-doctor](https://github.com/soul-sol/go-exec-format-doctor) diagnoses a binary against a host. ArchReceipt joins a user-selected target, explanations for excluded files, local archive inspection and a multi-target CLI. The test above concerns a specific failure mode. It is not a head-to-head benchmark.

## Desktop transfer checks · 0.2.0

The live test used [bat v0.27.0](https://github.com/sharkdp/bat/releases/tag/v0.27.0), asset `bat-musl_0.27.0_musl-linux-amd64.deb`, 3,394,690 bytes. We recalculated the final digest outside the engine and compared it with the GitHub release API.

```text
SHA-256  732cea56a5ba0d3532b6ef654da0af6b682c13c3ee32676e70b5ef34443bfa27
```

On 2026-12-30 we ran the [opt-in live test](../tests/live-download.cjs) with the Linux x64 release and repeated it with the Windows x64 EXE under Wine 10 using a temporary C: directory and a path adapter. Both used the same environment proxy. A missing zlib1.dll in the initial Wine prefix prevented the certificate library from loading. Installing that Wine dependency resolved the issue. The packaged EXE was unchanged and TLS verification remained enabled.

| Operation | Linux x64 | Windows x64 under Wine |
| --- | --- | --- |
| Pause on GitHub, exit, restart and resume on gh-proxy.com | 424,336 bytes reused | 424,336 bytes reused |
| GitHub, gh-proxy.com and ghproxy.net selected individually | Each used four workers, no fallback | Each used four workers, no fallback |
| Automatic route selection | GitHub, digest matched | GitHub, digest matched |
| Change the requested file size | Blocked | Blocked |
| Change a cached range without changing its length | Blocked and discarded | Blocked and discarded |
| Verify all five completed files after name collisions | 5 of 5 matched | 5 of 5 matched |

A separate GitHub-only Linux run verified three downloads with mirrors disabled. The HTTP CONNECT and SOCKS5 tests used local rejecting endpoints to confirm the proxy requests and the absence of direct fallback. The extension ran in Chrome for Testing. The web and desktop workflows ran at 1360, 768, 390 and 320 pixels.

These results cover one public release. Mirror availability and speed vary. We measured HTTPS timings only. ICMP is disabled in proxy mode and otherwise depends on the OS ping utility.

The offline suite uses temporary directories for file, resume and hosts tests. It covers mismatched hashes, malformed ranges, fallback, name collisions, stale hosts previews, redirects, changed release metadata and an unauthenticated loopback request. No system hosts file was written during tests. Windows and macOS were cross-compiled. Native permission dialogs still need on-device checks.
