# DataInsight · Multi-Platform Data Analysis Host

![License](https://img.shields.io/badge/license-Apache--2.0-blue)
![Node](https://img.shields.io/badge/Node-22%2B-339933)
![Android](https://img.shields.io/badge/Android-minSdk%2026%20%2F%20targetSdk%2034-3DDC84)
![Kotlin](https://img.shields.io/badge/Kotlin-2.5.0-7F52FF)

[简体中文](README.md) | [English](README.en.md)

> **Public mirror note**: This repository is a sanitized derivative mirror of the internal maintenance repository. Internal development records (`records/`), intranet CI configuration (`.gitea/`), internal diagnostic artifacts (`web/.diag/`), and per-round device authorization files are not published; links to them have been downgraded to plain text. Source, tests, docs, and build scripts remain readable; Android packaging and pin-dependent probes require preparing the `str-agent` pin with `android/prepare-context-pin.mjs` (see `android/upstream-pin.json`).

## Project Overview

DataInsight is a local, single-machine data-analysis product engineering project. Its goal is to turn the daily manual chain of "import a spreadsheet → produce a report → export for delivery" into a **rollbackable / verifiable / rerunnable** action driven by picking inputs and pressing one button. The project has two parts:

- **Native Android client** (Kotlin + Jetpack Compose): import, analysis and report generation happen on-device through an in-process Kotlin/str-agent core path; the authority for phone data is the app-private `DatasetSandbox` (`files/datasets/`), and the legacy `files/data/` is only a one-time migration source.
- **PC-side Node console and contract runtime** (`stepx/`, zero third-party dependencies): defines host↔plugin capability contracts, provides the capability registry/dispatch runtime, `insight_*` product abilities, a browser console and a one-command gate. The external plugin repository `str-agent` integrates only through the contract and is never modified here.

Trustworthiness rests on three things: capability-call traces are handed over truthfully (successes and failures both go into the report); prompt fingerprints are returned with results (`promptSpec{id,version,sha256,renderedSha256}`); datasets are keyed by content sha256, so re-importing the same table returns the same id.

| Key fact | Value |
|---|---|
| Platform | Windows (development and CI runner are both Windows); Android minSdk 26 / targetSdk 34 |
| Dependencies | `stepx/` has zero third-party dependencies; Android uses AGP 9.4.1 / Kotlin 2.5.0 / Compose BOM 2026.12.00; `web/` is governed by C-007 (unfrozen 2026-12-25; changes require test/build gates, see docs/ARCHITECTURE.md §2) |
| Network | The product does not initiate outbound calls at runtime; the only optional network path is the model backend (off by default); CI uses loopback and the intranet Gitea |
| License | Public mirror; **Apache-2.0** (unified by the 2026-12-03 decision; the LICENSE file ships with the delivery) |

Terminology: **host** = this repository; **plugin** = the separate `str-agent` repository, integrated only through `stepx/contract/`; **ability** = a callable unit, with host `insight_*` and plugin `stragent_*` namespaces never reused; `method` names cannot be renamed after release (see [`docs/DECISIONS.md`](docs/DECISIONS.md)).

## Table of Contents

- [Project Overview](#project-overview)
- [Use Cases](#use-cases)
- [Core Features](#core-features)
- [Installation & Usage](#installation--usage)
- [Configuration](#configuration)
- [Usage Examples](#usage-examples)
- [Repository Layout](#repository-layout)
- [Testing](#testing)
- [Contributing](#contributing)
- [License](#license)

## Use Cases

- **Turn tables into traceable analysis reports**: a business user picks data on the Android client → sets analysis options → (optionally) a goal → taps "start analysis"; the report embeds the call trace, caliber and prompts.
- **Check data row by row on the local machine**: call abilities from the PC console (`http://127.0.0.1:7788/console/`); results render as JSON / table / chart views.
- **Develop or integrate new analysis abilities**: add `insight_*` abilities under `stepx/abilities/`, or register the `str-agent` plugin into the host through the contract.
- **Evaluate and take over the project**: assess delivery surface using gate conclusions, decision records and known limitations.

Explicit non-goals:

| Not done | Owner / reason |
|---|---|
| Cloud service, multi-user, tenant isolation | Console and engine bind to loopback; data stays local |
| Bundled plugin implementation | `str-agent` is a separate repository; this repo keeps only the interface [`stepx/contract/`](stepx/contract/README.md) |
| Modifying `web/` | Frozen web reference implementation (formerly `shudu/`); `stepx/` only consumes its pure functions (build-config exception in docs/ARCHITECTURE.md §2) |
| Producing model-inference reports by default | The model backend is off by default; the local rule stand-in explicitly says "no model inference" |
| Managing a recycle bin | Deletion is immediate; files disappear from disk |
| Generating PDFs on the engine side | PDFs are produced by Android `PdfDocument`; the engine rejects any `pdf` input |

## Core Features

| Feature | Description | Entry |
|---|---|---|
| Capability contract and validation | Host↔plugin schema + validator; two-stage `POST /search` (discover) → `POST /exec` (execute); contract failures always return HTTP 200 + `{ok:false, error}`, non-200 only on transport errors | [`stepx/contract/validate.js`](stepx/contract/validate.js), [`stepx/server.js`](stepx/server.js) |
| Plugin registry and dispatch | "Everything is a plugin" on the host side; real plugin first, stand-in fallback; if the real plugin is unreachable only plugin abilities degrade | [`stepx/host/registry.js`](stepx/host/registry.js) |
| Product abilities `insight_*` | Import (paste/file), dataset overview, row view/filter, column profile, group aggregate, monthly trend, cross table, anomaly scan, multi-format export, dataset inventory/delete | [`stepx/abilities/`](stepx/abilities/README.md) |
| Agent analysis | `stragent_generate_report` selects abilities, fills parameters and assembles a Chinese report; `stragent_ask_followup` continues the previous analysis; the default implementation is a local rule stand-in | `stepx/abilities/_str_agent_dev/` |
| Analysis options and prompts | Industry / report type / detail level as enum parameters; prompt assets (`.prompty`, one-pass `{{name}}` substitution) | [`stepx/prompts/stragent-report.prompty`](stepx/prompts/stragent-report.prompty) |
| Domain knowledge packs | Plain-text knowledge packs per industry; hits are returned with results (first 8 sha chars) | `stepx/knowledge/` |
| PC console | Zero dependencies, zero build; forms driven by ability `inputSchema` (new abilities need no frontend change); charts auto-selected by result shape | [`stepx/console/index.html`](stepx/console/index.html) |
| Native Android client | Agent main module + capability catalog; no WebView (enforced by a static CI criterion) | `android/app/src/main/java/zcx/datainsight/` |
| PDF report | Generated by client `PdfDocument`; layout measured in the pure layer; above 200 pages the app suggests Markdown / Word | [`android/app/src/main/java/zcx/datainsight/platform/ReportPdfWriter.kt`](android/app/src/main/java/zcx/datainsight/platform/ReportPdfWriter.kt) |
| Multi-format import/export | Import csv/json/xlsx/ods/docx/html/md; export real Markdown / HTML / Word / Excel / CSV / TSV / JSON files; only file names are returned, never absolute paths | [`stepx/abilities/insight_import_file.js`](stepx/abilities/insight_import_file.js), [`stepx/abilities/insight_export_file.js`](stepx/abilities/insight_export_file.js) |
| Loopback auth and audit | With `STEPX_HOST_TOKEN=sign`, `/search` and `/exec` require Bearer + `X-Ts`/`X-Nonce`/`X-Sig` (HMAC-SHA256, ±60s window, single-use nonce); rejections are audited without request bodies | [`stepx/lib/host-security.js`](stepx/lib/host-security.js) |
| Diagnostics bundle | Seven-item allowlist, redacted before writing, at most 10 kept, receipts state the redaction count | [`stepx/lib/diagnostics.js`](stepx/lib/diagnostics.js) |
| Emulator replica and regression | PC-side AVD (PZ261A-API36) replaces daily device regression; `-emu.apk` is never distributed | [`android/emulator/README.md`](android/emulator/README.md) |

### Known Limitations

| Limitation | Meaning / how to verify |
|---|---|
| Rule stand-in is not a model | The report body states "local rule stand-in (no model inference)"; implementation in [`stepx/lib/agent-runtime.js`](stepx/lib/agent-runtime.js) |
| Model path is off by default | `STEPX_MODEL_BACKEND` defaults to `off`; the `modelBackend` section of `GET /health` shows the active channel |
| Anomaly scan needs enough monthly points | Requires ≥4 monthly points and a monthly median of ≥20 rows; otherwise the whole scan is skipped and written to `warnings`; at most 12 findings, not exhaustive |
| Months only accept 1900–2099 with a year | `1月` or `01/02` is not recognized; under-reporting is preferred to wrong values |
| Pure-numeric year columns are inferred as numeric | Years cannot be dimensions; write cells as `1882年` |
| Deletion is irreversible | Deletion is immediate and files disappear from disk; receipts only report `removedKind` / `fileRemoved` |
| `-emu.apk` cannot be distributed or installed on a device | Emulator is a daily regression stand-in; ABI / GPU / Doze / OEM behavior cannot be replicated |
| PC console has no auth by default | Dev flow unchanged; set `STEPX_HOST_TOKEN=sign` on shared machines |
| `android/di-gate.cmd` hardcodes local toolchain paths | The top three lines (GRADLE / JAVA_HOME / ANDROID_HOME) point to local absolute paths; change them on a new machine |
| Agent profile is empty when the real MCP plugin is reachable | The host does not fill plugin profiles; registered in the divergence list of `stepx/test/capability-audit.js` |

## Installation & Usage

### Requirements

| Item | Requirement | Source |
|---|---|---|
| Platform | Windows 10/11 (development and CI runner are both Windows) | `.gitea/workflows/gates.yml` |
| Node.js | 22+; prefers `node` on PATH | [`stepx/lib/build.mjs`](stepx/lib/build.mjs), [`docs/OPERATIONS.md`](docs/OPERATIONS.md) |
| Android toolchain | JDK 17 + Android SDK + Gradle 9.8.1 (only for packaging / device acceptance) | [`android/build-apk.ps1`](android/build-apk.ps1), [`android/app/build.gradle`](android/app/build.gradle) |
| Device | An `adb`-reachable Android device (minSdk 26); use the AVD when no phone is available | [`android/di-gate.cmd`](android/di-gate.cmd), [`android/emulator/README.md`](android/emulator/README.md) |
| Upstream pin | Packaging requires `DI_STR_AGENT_DIR` to point at a clean str-agent copy whose sha matches [`android/upstream-pin.json`](android/upstream-pin.json) | [`android/build-apk.ps1`](android/build-apk.ps1) |
| Network | The product does not initiate outbound calls; `stepx/` needs no `npm install`; the only third-party tool `esbuild` comes from `web/node_modules` | [`stepx/lib/build.mjs`](stepx/lib/build.mjs) |
| VCS | Git; remote is a self-hosted intranet Gitea | Repository config |

### Run the PC console from scratch

```powershell
# Windows PowerShell, repository root
# 1) Start the host service (listens on 127.0.0.1:7788 by default; override with STEPX_PORT)
node stepx/server.js
```

Open `http://127.0.0.1:7788/console/` in a browser. Success: the capability catalog appears; `GET /health` returns `ok` and the capability count matches `/search`.

Rebuild the ported library `stepx/lib/insight-lib.cjs` when needed (e.g. after editing `stepx/lib/entry.ts`):

```powershell
# Windows PowerShell, repository root; esbuild comes from web/node_modules
cd stepx\lib
node build.mjs
cd ..\..
```

Restart the mock server after rebuilding (the bundle is require-cached).

### Android packaging and installation

```powershell
# Windows PowerShell, repository root
# 1) Pin upstream: must match android/upstream-pin.json sha with a clean tree, otherwise packaging refuses to run
$env:DI_STR_AGENT_DIR = "android\build\upstream-pin-context-v4"
powershell -NoProfile -ExecutionPolicy Bypass -File android\build-apk.ps1

# 2) Install on a device (versionName from android/app/build.gradle; APK lands in the repo root)
adb -s <SERIAL> install -r DataInsight-<versionName>.apk
```

The packaging script runs "bundled assets in place → clean assembleRelease (non-debuggable) → write to repo root → clean-package audit (including debuggable/signature/certificate hardening) → sidecar → SBOM → SLSA provenance"; distribution is forbidden if any step fails. APKs, sidecars and provenance are never committed (`.gitignore`).

### Emulator regression without a phone

```powershell
# Windows PowerShell, repository root
node android/emulator/run-check.mjs --build   # build -emu, verify identity, install, push fixtures, full regression
node android/emulator/run-check.mjs           # run regression with the existing -emu package
node android/emulator/launch-emulator.mjs     # start only the AVD (--window shows the UI)
```

The emulator replaces daily regression coverage, not production ABI (arm64) or OEM behavior: `-emu.apk` cannot be distributed or installed on a real device.

**Hard constraints**: before packaging, `DI_STR_AGENT_DIR` must point at a clean copy matching the pin (missing pin / sha mismatch / dirty tree all abort); the top three toolchain lines in `android\di-gate.cmd` are machine-specific and must be edited on a new machine.

## Configuration

### Data locations

| Location | Contents | Safe to delete |
|---|---|---|
| `stepx/.data/datasets/` | PC-side datasets (one `<datasetId>.json` per dataset, plaintext user tables); gitignored | Deletable, but local datasets are lost |
| `stepx/.data/outbox/` | Default export directory (cleanup only touches the `di-` prefix: older than 24h or beyond the latest 40) | Safe to clean |
| Other `stepx/.data/` | Runtime artifacts (audit / diagnostics) | Safe to clean; recreated |
| `files/studio/` (Android app-private) | Studio session state (`config.json` / `session.json`, atomic 0600 writes) | Requires re-login after deletion |
| `files/datasets/` (Android app-private) | Device-side dataset authority (`DatasetSandbox`) | Deletable, but datasets are lost |

### Environment variables

| Variable | Value / default | Purpose | Source |
|---|---|---|---|
| `STEPX_PORT` | `7788` | Host service port; invalid values fall back to default | [`stepx/server.js`](stepx/server.js) |
| `DATAINSIGHT_DATA_DIR` | `stepx/.data/datasets` | PC-side dataset location (Android ignores it) | [`stepx/lib/datasets.js`](stepx/lib/datasets.js) |
| `DATAINSIGHT_MAX_DATASETS` | `20` | Local dataset cap; least-recently-used is evicted | [`stepx/lib/datasets.js`](stepx/lib/datasets.js) |
| `DATAINSIGHT_PERSIST` | `0` = pure in-memory | Temporary scenarios where plaintext must not leave memory | [`stepx/lib/datasets.js`](stepx/lib/datasets.js) |
| `DATAINSIGHT_OUTBOX_DIR` | `stepx/.data/outbox` | Export directory | [`stepx/abilities/insight_export_file.js`](stepx/abilities/insight_export_file.js) |
| `DATAINSIGHT_KNOWLEDGE_DIR` | none | User-supplied knowledge packs overriding factory ones of the same name | [`stepx/lib/knowledge-pack.js`](stepx/lib/knowledge-pack.js) |
| `STEPX_HOST_TOKEN` | `off`; `sign` = enable loopback auth | Stop-the-bleeding on shared machines | [`stepx/lib/host-security.js`](stepx/lib/host-security.js) |
| `STEPX_MODEL_BACKEND` | `off`; `studio` = Studio model backend | Enable model-driven reports (login required) | `stepx/lib/model-studio.js` |
| `STR_AGENT_MCP_TOKEN` | none | Token for wiring the real plugin through `mcp` (manifest `tokenEnv`) | `stepx/contract/sample-plugin-manifest.str-agent-mcp.json` |
| `NODE_DIR` | CI fallback only | Fallback when `node` is not on PATH; both missing = red | `.gitea/workflows/gates.yml` |
| `DI_REAL_MODEL` | `1` runs the real-model profile | Local real-model evidence (CI never goes online) | [`stepx/test/gates.js`](stepx/test/gates.js) |
| `STEPX_REAL_MODEL_*` | none | Real-model credentials, read from environment only | `stepx/test/real-model-check.js` |
| `DI_STR_AGENT_DIR` | none | Upstream pin copy path for packaging / device rounds | [`android/build-apk.ps1`](android/build-apk.ps1) |

Defaults live in code; the table lists common switches, not everything.

### Auth and sensitive items

- Loopback auth: with `STEPX_HOST_TOKEN=sign`, `/search` and `/exec` require a Bearer token plus `X-Ts` / `X-Nonce` / `X-Sig` (signed string `ts\nnonce\nrawBody`, HMAC-SHA256, ±60s replay window, single-use nonce); `/health` and `/console/` stay open. Rejected requests are audited (`{ts,method,ok,code,ms,peer}`) without request bodies.
- Cleartext: the Android app removes global `usesCleartextTraffic`; only [`network_security_config.xml`](android/app/src/main/res/xml/network_security_config.xml) allows `127.0.0.1` / `localhost`.
- Session state: Studio sessions live only in app-private `files/studio/`; cookies never reach UI / error strings / audit / diagnostics / logcat.
- Signing secrets: `android/release-keystore.properties` and `release.keystore` are gitignored local release materials required for packaging (from 2026-12-25 `build-apk.ps1` only builds release and verifies the certificate during audit); only the debug keystore (AOSP public convention, local/QA only) is committed.

## Usage Examples

**Example 1: "import → overview" in the console**

```powershell
# Windows PowerShell, repository root
node stepx/server.js
# Open http://127.0.0.1:7788/console/
# 1) Choose insight_import_table; the form is generated from inputSchema; paste table text and execute
#    Expected: a datasetId (content sha256; re-importing the same table returns the same id)
# 2) Choose insight_summarize_dataset with that datasetId
#    Expected: rows / columns / valid rows / density + per-column profiles
```

The "example" button next to the form fills a small sample; monthly abilities provide monthly samples (trend / anomaly scan need ≥4 months and ≥20 rows per month).

**Example 2: run the one-command gate before committing**

```bash
# Git Bash, repository root
node stepx/test/gates.js
```

Expected: the last line prints `== result: N/N passed, 0 not counted ==` and exit code 0. For cross-repository checks append `--plugin <str-agent repo path> --plugin-bin <dist bin>` (skipped by default; skips must be visible in the summary).

**Example 3: package, install and run the local six-step gate**

```powershell
# Windows PowerShell, repository root
$env:DI_STR_AGENT_DIR = "android\build\upstream-pin-context-v4"
powershell -NoProfile -ExecutionPolicy Bypass -File android\build-apk.ps1
adb -s <SERIAL> install -r DataInsight-<versionName>.apk
android\di-gate.cmd <SERIAL>
```

Six steps: load & parse → doc criteria → detekt/lint → JVM unit tests → `assembleDebug` → device regression. Step numbers and counts are read live from `node android/judgment-registry.mjs --list`.

**Example 4: start with loopback auth enabled**

```powershell
# Windows PowerShell, repository root
$env:STEPX_HOST_TOKEN = "sign"
node stepx/server.js
# Verify: POST /search without a token is rejected; GET /health and /console/ still work
```

## Repository Layout

```text
DataInsight/
├── DataInsight.capability.json   # Production plugin registration authority (includes.plugins slot)
├── stepx/                        # Host engine (PC side, zero third-party deps)
│   ├── contract/                 # Host↔plugin contract schema and validator
│   ├── host/                     # Plugin registry/dispatch runtime and manifest catalog
│   ├── abilities/                # insight_* abilities, _str_agent_dev rule stand-in, protocol fixtures
│   ├── lib/                      # Pure logic (datasets, auth, diagnostics, export, agent runtime)
│   ├── prompts/                  # Versioned prompt assets (.prompty)
│   ├── knowledge/                # Domain knowledge packs (one .md per industry)
│   ├── console/                  # Zero-dependency console frontend (declaration-driven forms)
│   ├── server.js                 # HTTP entry (/search /exec /exec/stream /sessions /diagnostics /health)
│   └── test/                     # Contract gates (aggregated by gates.js)
├── android/                      # Native Android client and device toolchain
│   ├── app/                      # Gradle app module (platform/ contract layer + ui/ + tests)
│   ├── emulator/                 # PC-side AVD replica and full regression
│   ├── benchmark/                # macrobenchmark module
│   ├── config/                   # detekt config (maxIssues 0; platform/ + ui/screens + ui root files)
│   ├── gradle/                   # Version catalog and str-agent output init script
│   ├── di-gate.cmd               # Local six-step gate (pre-commit)
│   └── build-apk.ps1             # Packaging script (clean assembleRelease + audit/hardening/SBOM/provenance)
├── web/                          # Frozen web reference implementation and statistics source (build-config exception in docs/ARCHITECTURE.md §2)
├── docs/                         # Eight day-to-day documents (INDEX / ARCHITECTURE / DECISIONS / OPERATIONS / USAGE / TESTING / CONTRIBUTING / TROUBLESHOOTING)
├── records/                      # Append-only records and archive (never rewritten; path base in records/INDEX.md)
├── memory/                       # Long-term memory (memory/M3-conventions.md is the authority for conventions)
└── .gitea/workflows/gates.yml    # Gitea Actions CI
```

Dependency-direction guard: `stepx/` may only reference pure functions from `web/src/shared/lib`; `web/` business/statistics code is not modified (build-config exception in docs/ARCHITECTURE.md §2).

## Testing

| Layer | Command | Description |
|---|---|---|
| Contract gate (self-contained) | `node stepx/test/gates.js` | Seventeen gates, offline, zero dependencies; last line `== result: N/N passed ==` read live |
| Cross-repo / real model | `node stepx/test/gates.js --plugin <path> --plugin-bin <bin>`; rerun with `DI_REAL_MODEL=1` | Needs the plugin repo and real credentials; skipped in CI by default, skips visible |
| Android structural probe | `node android/ci-probe.mjs` | SDK-free structure/contract probe (project shape / version pinning / no WebView / device-criteria wiring), with mutation self-proof |
| Doc criteria | `node android/doc-criteria.mjs` (`--selftest` for discriminating power) | TOC⇄H2, relative link reachability, table column counts, metadata fields |
| Line-ending probe | `node android/crlf-probe.mjs` | Re-runs gates in a CRLF working tree to prevent "green locally, red in CI" |
| Local six-step gate | `android\di-gate.cmd <SERIAL>` | Parse → docs → detekt/lint → JVM tests → build → device regression |
| Emulator regression | `node android/emulator/run-check.mjs` | x86_64 stand-in regression; `-emu.apk` never distributed |
| Package audit | Built into `android/build-apk.ps1`; standalone `node android/audit-apk.mjs <apk>` | Required/forbidden assets; ABI surface vs `abiFilters` |
| `web/` own gates | `cd web && npm test` | Baseline for the Web reference implementation (runs `node tests/run.mjs` since 2026-12-25, Windows-capable); unfrozen per C-007 on 2026-12-25, changes also require `tsc --noEmit` and `node scripts/build.mjs --client` |

### CI

CI is defined in `.gitea/workflows/gates.yml` on a self-hosted `runs-on: windows` runner; it never calls GitHub:

- `gates`: on push (master / main) and PR, runs the Android structural probe (`android/ci-probe.mjs --no-mutations`) + contract gates (`node stepx/test/gates.js`); the two cross-repo items are skipped when variables are unset.
- `android-build`: on push / PR / manual, fetches the str-agent base, rebuilds the v4 pin offline, compiles Kotlin, runs JVM tests against freshly generated XML only, checks full tool-surface drift and real stdio MCP E2E; failures or zero results are red.
- `mutations`: manual or scheduled, 10-way parallel mutation self-proof + union gate.
- `eval-baseline`: manual or scheduled, pulls the pinned branch and runs evaluation baseline tests.

The intranet Gitea has no stable badge endpoint, so no CI badge is shown; CI conclusions come from workflow runs.

### Passing criteria

The contract gate has three exit states: **0** = all passed; **1** = at least one genuine red (wins); **2** = no genuine red but some gates could not collect evidence ("not counted", neither passing nor a product defect). Both 2 and 1 are non-zero.

**"All gates green" does not mean "the whole delivery surface is verified"** — this sentence must accompany any external statement. The local `gates.js` default does not cover: device / production ABI (`android\di-gate.cmd <SERIAL>`), emulator regression (`run-check.mjs`), Gradle build / detekt / JVM tests, cross-repo contract drift and real-plugin end-to-end, real-model end-to-end (`DI_REAL_MODEL=1`), package audit (`build-apk.ps1`), Web change gates (required when changing `web/`), browser contrast checks (`node stepx/test/browser-check.js`, local browser needed), and README conventions (`android/doc-criteria.mjs`). CI `android-build` covers Gradle/JVM, cross-repo drift and real-plugin E2E; device and real-model evidence remain separate.

Three red lines: `web/` changes must preserve statistics/pure-function contract compatibility and pass Web tests/typecheck/build (C-007, unfrozen 2026-12-25); `stepx/` must stay zero-third-party; `DataInsight-*.apk` is never committed.

## Contributing

1. Before starting, read [`memory/M3-conventions.md`](memory/M3-conventions.md) (single authority for conventions), [`docs/INDEX.md`](docs/INDEX.md) (doc index and how to obtain current values) and [`docs/CONTRIBUTING.md`](docs/CONTRIBUTING.md) (hard-rule index and commit discipline); tasks live only in `records/ROADMAP-2026-11-13.md`.
2. Use Conventional Commits (`feat / fix / docs / refactor / chore / test / ci`); the body states what changed and why.
3. Stage with **explicit paths** (no `git add -A` / `git add .`); fix hook failures at the root, never use `--no-verify`.
4. Pushing is a **separate authorization step** (M3-C-009): run `node stepx/test/gates.js` locally first; after pushing, collect the CI conclusion — "no error" is not "success".
5. Claiming "verified" requires raw output (command + last line); paraphrase is not accepted. Documentation changes must also run the doc criteria.
6. Ability `method` names are immutable after release; changes under `stepx/contract/` require reconciliation on both sides (host and plugin); only `android/app/src/main/**`, the root capability declaration or the upstream pin require a rebuild; `stepx/` changes only require re-running the Node gates.
7. Onboarding order: `docs/INDEX.md` (high-frequency context and how to obtain current values) → [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) → [`docs/OPERATIONS.md`](docs/OPERATIONS.md) and `records/ROADMAP-2026-11-13.md`. For troubleshooting start with [`docs/TROUBLESHOOTING.md`](docs/TROUBLESHOOTING.md) and the full text it points to.

## License

**Apache License 2.0**. Anyone may use, modify and distribute under the license terms (keep copyright and license notices, state changes); the repository-root `LICENSE` carries the full Apache-2.0 text (placed 2026-12-04 under the unified licensing decision).

- `stepx/` has zero third-party dependencies and ships no third-party source.
- npm dependencies of the `web/` reference implementation follow their own licenses (see `web/package.json`).
- Signing and distribution policy: see [`docs/OPERATIONS.md`](docs/OPERATIONS.md); "can build" does not mean "may distribute".