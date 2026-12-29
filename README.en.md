# DataInsight · Multi-Platform Data Analysis Host

![License](https://img.shields.io/badge/license-Apache--2.0-blue)
![Node](https://img.shields.io/badge/Node-22%2B-339933)
![Android](https://img.shields.io/badge/Android-minSdk%2026%20%2F%20targetSdk%2034-3DDC84)
![Kotlin](https://img.shields.io/badge/Kotlin-2.5.0-7F52FF)

[简体中文](README.md) | [English](README.en.md)

> **Public mirror note**: This repository is a sanitized derivative mirror of the internal maintenance repository. Internal development records (`records/`), intranet CI configuration (`.gitea/`), internal diagnostic artifacts (`web/.diag/`), and per-round device authorization files are not published; links to them have been downgraded to plain text. Source, tests, docs, and build scripts remain readable; Android packaging and pin-dependent probes require preparing the `str-agent` pin with `android/prepare-context-pin.mjs` (see `android/upstream-pin.json`).

## Project Overview

DataInsight is a local, single-machine data-analysis product engineering project. Its goal is to turn the daily manual chain of "import a data table or prose material → produce a report → export for delivery" into a **rollbackable / verifiable / rerunnable** action driven by picking inputs and pressing one button. The project has two parts:

- **Native Android client** (Kotlin + Jetpack Compose): import, analysis and report generation happen on-device through the in-process Kotlin/str-agent core analysis path; the authority for phone data is the app-private `DatasetSandbox` (`files/datasets/`), and the legacy `files/data/` is only a one-time migration source.
- **PC-side Node console and contract runtime** (`stepx/`, zero third-party dependencies): defines host↔plugin capability contracts, provides the capability registry/dispatch runtime, `insight_*` product abilities, a browser console and one-command gates. The external plugin repository `str-agent` integrates only through the contract and is never modified here.

Trustworthiness rests on three things: capability-call traces are handed over truthfully (successes and failures both go into the report); prompt fingerprints are returned with results (`promptSpec{id,version,sha256,renderedSha256}`); datasets are keyed by content sha256, so re-importing the same table returns the same id.

| Key fact | Value |
|---|---|
| Platform | Windows (development and CI runner are both Windows); Android minSdk 26 / targetSdk 34 |
| Dependencies | `stepx/` has zero third-party dependencies; Android uses AGP 9.4.1 / Kotlin 2.5.0 / Compose BOM 2026.12.00; `web/` is governed by C-007 (unfrozen 2026-12-25; changes require test/build gates, see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) §2) |
| Network | The product does not initiate outbound calls at runtime; the only optional network path is the model backend (off by default); CI uses loopback and the intranet Gitea |
| Nature / License | Public mirror; **Apache-2.0** (unified by the 2026-12-03 decision; the LICENSE file ships with the delivery) |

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

- **Turn multi-format materials into traceable analysis reports**: in the Android client, import PDF, Word, Excel, PowerPoint, text or pasted content → set analysis options → (optionally) enter a goal → tap "Start analysis"; the final response shows only the report body, while the call trace, caliber, prompts and diagnostics stay collapsed by default.
- **Check data row by row on the local machine**: call abilities from the PC console (`http://127.0.0.1:7788/console/`); results render as JSON / table / chart views.
- **Develop or integrate new analysis abilities**: add `insight_*` abilities under `stepx/abilities/`, or register the `str-agent` plugin into the host through the contract.
- **Evaluate or take over the project**: evaluate the delivery surface using gate results, decision records and known limitations.

### 3-Minute Quick Start (Android Client)

1. Open the app for the first time and finish the 3-page onboarding; tap **"Import sample data"** on the ready page to import a sample sales table and generate your first report automatically (no login or API key required).
2. Without configuring a model, the default **"No AI model (fixed rules)"** mode produces a report; to use AI, go to **Settings → Model access → Open model access** and either enter a provider API key, sign in to Step Studio, or download an on-device model.
3. Tap a material on the **Analysis** tab to open its chat: the current model and **Start analysis** are visible on the first screen; industry / report type / depth / goal live under **Edit settings**.
4. Use the bottom **Overview / Analysis / Settings** tabs to switch pages; see [`docs/USAGE.md`](docs/USAGE.md) for the detailed walkthrough.

The project has a clear boundary; the following are **not done**:

| Not done | Owner / reason |
|---|---|
| Cloud services, multi-user, tenant isolation | Console and engine bind to loopback; data stays on the local machine |
| Built-in plugin implementation | `str-agent` is a separate repository; this repository only keeps the contract [`stepx/contract/`](stepx/contract/README.md) |
| Changing `web/` statistics without a parity check (bypassing C-007) | `web/` is the reference implementation and source of truth for statistics (originally `shudu/`); unfrozen 2026-12-25 under C-007 (security/perf/UX allowed, statistics semantics must stay compatible and Web tests/types/build must pass, see `docs/ARCHITECTURE.md` §2) |
| Producing model-reasoning reports by default | Model backend is off by default; deterministic local rules are used and labeled "No AI model (fixed rules)" |
| Managing a recycle bin | Deletion is immediate; files disappear from disk synchronously |
| Generating PDF on the engine side | PDF is produced by Android `PdfDocument`; the engine rejects `pdf` export requests |

## Core Features

| Feature | Description | Entry |
|---|---|---|
| Capability contract & validation | Host↔plugin schema + validator; two-step `POST /search` (discovery) → `POST /exec` (execution); contract failures return HTTP 200 + `{ok:false, error}`; non-200 only for transport errors | [`stepx/contract/validate.js`](stepx/contract/validate.js), [`stepx/server.js`](stepx/server.js) |
| Plugin registry & dispatch runtime | "Everything is a plugin" on the host side; for the same pluginId the real implementation wins and the stand-in is fallback; unreachable real plugins only degrade plugin abilities | [`stepx/host/registry.js`](stepx/host/registry.js) |
| Product abilities `insight_*` | Import (paste/file), dataset overview, row viewing/filtering, column profile, group aggregation, monthly trend, cross tab, anomaly scan, multi-format export, dataset listing and deletion | [`stepx/abilities/`](stepx/abilities/README.md) |
| Agent analysis | `stragent_generate_report` autonomously picks abilities, fills parameters and composes a Chinese report; `stragent_ask_followup` reuses the last analysis for follow-ups; default implementation is the local rule stand-in | `stepx/abilities/_str_agent_dev/` |
| Analysis options & prompts | Industry / report type / depth as enum parameters; prompts are versioned assets (`.prompty`, single-pass `{{name}}` replacement) | [`stepx/prompts/stragent-report.prompty`](stepx/prompts/stragent-report.prompty) |
| Domain knowledge packs | Plain-text knowledge packs selected by industry; selected items are returned with the result (first 8 sha chars) | `stepx/knowledge/` |
| PC console | Zero dependencies, zero build; forms are driven by ability `inputSchema` (new abilities need no frontend change); charts are chosen from result shape | [`stepx/console/index.html`](stepx/console/index.html) |
| Native Android client | Overview / Analysis / Settings tabs; datasets, analysis chat, reports and follow-ups live in "Analysis"; no WebView (guarded by CI static criteria) | `android/app/src/main/java/zcx/datainsight/` |
| PDF report | Generated by client `PdfDocument`; layout measurement lives in the pure layer; above 200 pages the user is guided to Markdown / Word | [`android/app/src/main/java/zcx/datainsight/platform/ReportPdfWriter.kt`](android/app/src/main/java/zcx/datainsight/platform/ReportPdfWriter.kt) |
| Multi-format import/export | Android parses PDF / DOC / XLSX / XLSM / PPT / PPTX / TXT / CSV / TSV / JSON / ODS / HTML / Markdown and pasted text; table-only, prose-only and mixed materials enter the same report chain. Export Markdown / HTML / Word / Excel / CSV / TSV / JSON / PDF files; only filenames are returned, never absolute paths | [`LocalMaterialImport.kt`](android/app/src/main/java/zcx/datainsight/platform/dataset/LocalMaterialImport.kt), [`stepx/abilities/insight_export_file.js`](stepx/abilities/insight_export_file.js) |
| Loopback auth & audit | Default `sign`: `/search`, `/sessions`, `/exec` require Bearer + `X-Ts`/`X-Nonce`/`X-Sig` (HMAC-SHA256, ±60s window, single-use nonce); POST endpoints validate Host/Origin/Content-Type (DNS rebinding/CSRF); rejected requests are audited without bodies; `stepx/abilities/insight_import_file.js` only reads `inbox/` under cwd and rejects credential/key/audit files | [`stepx/lib/host-security.js`](stepx/lib/host-security.js), [`stepx/server.js`](stepx/server.js) |
| Diagnostics bundle | Seven-item whitelist, redacted before writing, keeps at most 10, receipt reports redaction count | [`stepx/lib/diagnostics.js`](stepx/lib/diagnostics.js) |
| Emulator replica & regression | PC AVD (PZ261A-API36) replaces routine real-device regression; `-emu.apk` is not for distribution | [`android/emulator/README.md`](android/emulator/README.md) |

### Known Limitations

| Limitation | Meaning / how to verify |
|---|---|
| Rule stand-in is not a model | The executor and process notes such as "whether a model ran" move into the collapsed area and never mix into the report body; deterministic numbers still come from the local fact ledger |
| Model path is off by default | `STEPX_MODEL_BACKEND` defaults to `off`; the `modelBackend` section of `GET /health` shows the active channel; the report header "executor" line is verifiable |
| Anomaly scan needs enough monthly points | Requires ≥4 monthly points and median ≥20 rows per month; otherwise it is **skipped entirely** and recorded in `warnings`; at most 12 findings, not exhaustive |
| Months must be 1900–2099 with a year | `1月` / `01/02` are not recognized; better to miss than to give a wrong value |
| Pure-numeric year columns are inferred as numeric | Years cannot be used as dimensions; write cells as `1882年` |
| Deletion is irreversible | Deletion is immediate; files disappear from disk; no recycle bin; receipts only report `removedKind` / `fileRemoved` |
| `-emu.apk` cannot be distributed or installed on a real device | The emulator is a routine regression stand-in; ABI / GPU / Doze / OEM behavior cannot be replicated; the device guard accepts only real devices by default |
| PC console requires a host token by default | Default is `sign`; for local development set `STEPX_HOST_TOKEN_VALUE` and enter the same token in the console (session-only), or explicitly `STEPX_HOST_TOKEN=off` |
| Agent profiles are empty when the real MCP is reachable | The host does not invent plugin profiles; tracked in the `stepx/test/capability-audit.js` divergence list for the plugin repository |

## Installation & Usage

### Requirements

| Item | Requirement | Source |
|---|---|---|
| Platform | Windows 10/11 (development and CI runner are both Windows) | `.gitea/workflows/gates.yml` |
| Node.js | 22+; prefer `node` on PATH | [`stepx/lib/build.mjs`](stepx/lib/build.mjs), [`docs/OPERATIONS.md`](docs/OPERATIONS.md) |
| Android toolchain | JDK 17 + Android SDK + Gradle 9.8.1 (only for packaging / real-device acceptance) | [`android/build-apk.ps1`](android/build-apk.ps1), [`android/app/build.gradle`](android/app/build.gradle) |
| Device | An `adb`-reachable Android device (minSdk 26); use the AVD for routine regression when no phone is available | [`android/di-gate.cmd`](android/di-gate.cmd), [`android/emulator/README.md`](android/emulator/README.md) |
| Upstream pin | Packaging requires `DI_STR_AGENT_DIR` pointing to a clean str-agent copy whose HEAD matches the sha in [`android/upstream-pin.json`](android/upstream-pin.json) | [`android/build-apk.ps1`](android/build-apk.ps1) |
| Network | The product does not initiate outbound calls at runtime; `stepx/` needs no `npm install`; the only third-party tool `esbuild` comes from `web/node_modules` | [`stepx/lib/build.mjs`](stepx/lib/build.mjs) |
| Version control | Git; remote is self-hosted intranet Gitea | Repository config |

### Start the PC Console from Scratch

```powershell
# Windows PowerShell, repo root
# 1) Start the host service (127.0.0.1:7788 by default; STEPX_PORT changes the port)
#    Loopback auth defaults to sign; set a token for the console (or explicitly STEPX_HOST_TOKEN=off for local dev only)
$env:STEPX_HOST_TOKEN_VALUE = "<your-token>"
node stepx/server.js
```

Open `http://127.0.0.1:7788/console/` in a browser; the first call prompts for the same token (kept in the current tab only). Success means: the ability catalog appears; `GET /health` returns `ok` and the ability count matches `/search`.

To rebuild the ported library `stepx/lib/insight-lib.cjs` (e.g. after changing `stepx/lib/entry.ts`):

```powershell
# Windows PowerShell, repo root; esbuild comes from web/node_modules (run npm install in web if missing)
cd stepx\lib
node build.mjs
cd ..\..
```

Restart the mock server after rebuilding (the bundle is cached by `require`).

### Android Packaging and Installation

```powershell
# Windows PowerShell, repo root
# 1) Pin upstream: HEAD must match android/upstream-pin.json and the worktree must be clean, or packaging refuses to run
$env:DI_STR_AGENT_DIR = "android\build\upstream-pin-context-v4"
powershell -NoProfile -ExecutionPolicy Bypass -File android\build-apk.ps1

# 2) Install on a real device (versionName is read from android/app/build.gradle; DataInsight-<versionName>.apk lands in repo root)
adb -s <SERIAL> install -r DataInsight-<versionName>.apk
```

The packaging script runs "stage payload assets → clean assembleRelease (non-debuggable) → copy to repo root → clean APK audit (signing/debuggable/certificate hardening) → sidecar → SBOM → SLSA provenance"; any failure forbids distribution. APK, sidecar and provenance are not tracked (`.gitignore`).

### Emulator Regression without a Phone

```powershell
# Windows PowerShell, repo root
node android/emulator/run-check.mjs --build   # build -emu APK, then target identity → install → push fixtures → full regression
node android/emulator/run-check.mjs           # run regression with the existing -emu APK
node android/emulator/launch-emulator.mjs     # start the AVD only (--window to show the UI)
```

The emulator replaces routine regression coverage, not production ABI (arm64) or OEM behavior: `-emu.apk` cannot be distributed or installed on a real device.

**Hard requirements**: before packaging, set `DI_STR_AGENT_DIR` to a clean copy matching the pin (missing pin / sha mismatch / dirty tree all refuse to run); the toolchain root is given by `ANDROID_TOOLCHAIN` (default `$HOME/toolchain`); Gradle defaults to 9.8.1 and can be overridden with `GRADLE_BAT`.

## Configuration

### Data Locations

| Location | Contents | Can delete? |
|---|---|---|
| `stepx/.data/datasets/` | PC-side dataset persistence (one `<datasetId>.json` per dataset, plain-text user table); gitignored | Yes, but local datasets are lost |
| `stepx/.data/outbox/` | Default export directory (cleanup only touches `di-` prefix: older than 24h or beyond the latest 40) | Cleanable |
| Rest of `stepx/.data/` | Runtime artifacts (audit / diagnostics bundles, etc.) | Cleanable; recreated by the program |
| `files/studio/` (Android app-private) | Studio session state (`config.json` / `session.json`, 0600 atomic writes) | Deleting requires logging in again |
| `files/datasets/` (Android app-private) | Device-side dataset authority (`DatasetSandbox`) | Yes, but datasets are lost |
| `files/reports/` (Android app-private) | Report archive (one JSON per report, schema `dih-file/1`; legacy `report.history` prefs are read-only migration source) | Yes, but report history is lost |
| `inbox/` (under PC working directory) | The only allowed directory for `insight_import_file`; gitignored | Cleanable; no longer needed after import |

### Environment Variables

| Variable | Values / default | Purpose | Source |
|---|---|---|---|
| `STEPX_PORT` | Default `7788` | Host service port; invalid values fall back to default | [`stepx/server.js`](stepx/server.js) |
| `DATAINSIGHT_DATA_DIR` | Default `stepx/.data/datasets` | PC-side dataset persistence location (not read by Android) | [`stepx/lib/datasets.js`](stepx/lib/datasets.js) |
| `DATAINSIGHT_MAX_DATASETS` | Default `20` | Local dataset cap; oldest unused datasets are evicted | [`stepx/lib/datasets.js`](stepx/lib/datasets.js) |
| `DATAINSIGHT_PERSIST` | `0` = in-memory only | Temporary scenario where plaintext never touches disk | [`stepx/lib/datasets.js`](stepx/lib/datasets.js) |
| `DATAINSIGHT_OUTBOX_DIR` | Default `stepx/.data/outbox` | Export file directory | [`stepx/abilities/insight_export_file.js`](stepx/abilities/insight_export_file.js) |
| `DATAINSIGHT_KNOWLEDGE_DIR` | No default | User-provided knowledge pack directory, overrides same-named built-in packs | [`stepx/lib/knowledge-pack.js`](stepx/lib/knowledge-pack.js) |
| `STEPX_HOST_TOKEN` | Default `sign` (invalid values also `sign`); `off` = opt-out | Loopback auth mode; `token` / `sign` available | [`stepx/lib/host-security.js`](stepx/lib/host-security.js) |
| `STEPX_HOST_TOKEN_VALUE` | No default (if unset, a random token is minted at startup and only its mask is printed) | Token for `token`/`sign` modes; console and callers must use the same value | [`stepx/server.js`](stepx/server.js) |
| `STEPX_MODEL_BACKEND` | Default `off`; `studio` = Studio model backend | Enable model-driven reports (requires login) | `stepx/lib/model-studio.js` |
| `STR_AGENT_MCP_TOKEN` | No default | Token when wiring the real plugin via `mcp` (manifest `tokenEnv`) | `stepx/contract/sample-plugin-manifest.str-agent-mcp.json` |
| `NODE_DIR` | CI fallback only | Fallback when `node` is not on the runner PATH; both missing is red | `.gitea/workflows/gates.yml` |
| `DI_GITEA_HOST` | Default `YOUR_GITEA_HOST` | Gitea host for CI clone and pin fetch; change via repo variables | `.gitea/workflows/gates.yml` |
| `DI_GITEA_HTTP_PORT` | Default `8888` | Gitea HTTP port | `.gitea/workflows/gates.yml` |
| `DI_GITEA_SSH_PORT` | Default `222` | Gitea SSH port (pin repository fetch) | `.gitea/workflows/gates.yml` |
| `DI_REAL_MODEL` | `1` to run the real-model gate | Local real-model evidence (CI never goes online) | [`stepx/test/gates.js`](stepx/test/gates.js) |
| `STEPX_REAL_MODEL_*` | No default | Real-model gate credentials, read from environment only | `stepx/test/real-model-check.js` |
| `DI_STR_AGENT_DIR` | No default | Upstream pin copy path for packaging / device rounds | [`android/build-apk.ps1`](android/build-apk.ps1) |

Defaults are defined by code; this table lists common switches, not everything.

### Authentication and Sensitive Items

- Loopback auth: **default `sign`** (only explicit `STEPX_HOST_TOKEN=off` disables it); `/search`, `/sessions`, `/exec` need Bearer + `X-Ts` / `X-Nonce` / `X-Sig` (signed string `ts\nnonce\nrawBody`, HMAC-SHA256, ±60s replay window, single-use nonce); `/health` and `/console/` stay open. POST endpoints also require a loopback Host, same-origin Origin when present, and `Content-Type: application/json` (DNS rebinding / CSRF). Rejected requests are audited (`{ts,method,ok,code,ms,peer}`) without request bodies.
- File import: `insight_import_file` accepts only relative paths under `inbox/` in cwd, and rejects sensitive items such as `host-token`, `*.keystore`, `*.jks`/`*.p12`, sensitive `*.properties` and `audit-*` files.
- Web reference implementation: the API key lives only in the current tab's sessionStorage (cleared when the page closes), never in localStorage; a legacy localStorage key is migrated and removed on first read.
- Cleartext: the Android client removed global `usesCleartextTraffic`; only [`network_security_config.xml`](android/app/src/main/res/xml/network_security_config.xml) allows `127.0.0.1` / `localhost`.
- Session state: Studio sessions live only in app-private `files/studio/`; cookies never enter UI / error messages / audit / diagnostics / logcat.
- Signing material: `android/release-keystore.properties` and `release.keystore` are gitignored local release material; packaging requires them (since 2026-12-25 `build-apk.ps1` builds release only, signs with them and audits the certificate); only the debug keystore (AOSP public convention, local/QA only) is tracked.

## Usage Examples

**Example 1: Complete an "import → overview" in the console**

```powershell
# Windows PowerShell, repo root
$env:STEPX_HOST_TOKEN_VALUE = "<your-token>"   # or STEPX_HOST_TOKEN=off for local dev
node stepx/server.js
# Open http://127.0.0.1:7788/console/ and enter the same token on first call
# 1) Choose insight_import_table; the form is generated from inputSchema; paste table text and execute
#    Expect: returns datasetId (content sha256; re-importing the same table returns the same id)
# 2) Choose insight_summarize_dataset, fill in the datasetId from step 1 and execute
#    Expect: rows / columns / valid rows / density + per-column profile
```

The "example" button next to forms fills a small sample; monthly abilities also provide monthly samples (trend / anomaly scan need ≥4 months and ≥20 rows per month to be trustworthy).

**Example 2: Run one-command gates before committing**

```bash
# Git Bash, repo root
node stepx/test/gates.js
```

Expect the last line `== 结果：N/N 通过，0 道不作数 ==` and exit code 0. For cross-repository checks append `--plugin <str-agent repo> --plugin-bin <release bin>` (skipped by default; skipped items must be visible in the summary).

**Example 3: Package, install, and run the local six-step gate**

```powershell
# Windows PowerShell, repo root
$env:DI_STR_AGENT_DIR = "android\build\upstream-pin-context-v4"
powershell -NoProfile -ExecutionPolicy Bypass -File android\build-apk.ps1
adb -s <SERIAL> install -r DataInsight-<versionName>.apk
android\di-gate.cmd <SERIAL>
```

Six steps: parse check → doc criteria → detekt/lint → JVM unit tests → `assembleDebug` → real-device regression. Step numbers and judgment counts are read live via `node android/judgment-registry.mjs --list`.

**Example 4: Loopback auth (default sign) and local dev opt-out**

```powershell
# Windows PowerShell, repo root: sign is the default; set a token and enter it in the console
$env:STEPX_HOST_TOKEN_VALUE = "<your-token>"
node stepx/server.js
# Verify: unsigned POST /search is rejected; signed requests pass; GET /health and /console/ remain available

# For local development/debugging only, explicitly opt out:
$env:STEPX_HOST_TOKEN = "off"
node stepx/server.js
```

## Repository Layout

```text
DataInsight/
├── DataInsight.capability.json   # Production plugin registration authority (includes.plugins slot)
├── inbox/                        # Local table import inbox (insight_import_file only; gitignored)
├── stepx/                        # Host engine (PC side, zero third-party dependencies)
│   ├── contract/                 # Host↔plugin contract schema and validator
│   ├── host/                     # Plugin registry/dispatch runtime and manifest catalog
│   ├── abilities/                # insight_* product abilities, _str_agent_dev rule stand-in, protocol fixtures
│   ├── lib/                      # Pure logic libraries (datasets, auth, diagnostics, export, agent runtime, ...)
│   ├── prompts/                  # Versioned prompt assets (.prompty)
│   ├── knowledge/                # Domain knowledge packs (one .md per industry)
│   ├── console/                  # Zero-dependency console frontend (declaration-driven forms)
│   ├── server.js                 # HTTP entry (/search /exec /exec/stream /sessions /diagnostics /health)
│   └── test/                     # Contract gates (aggregated by gates.js)
├── android/                      # Native Android client and device toolchain
│   ├── app/                      # Gradle app module (platform/ contract layer + ui/ UI layer + tests)
│   ├── emulator/                 # PC AVD replica and full regression
│   ├── benchmark/                # macrobenchmark module
│   ├── config/                   # detekt config (maxIssues 0; platform/ + ui/screens + presentation/ + cap/ + root orchestration files)
│   ├── gradle/                   # Version catalog and str-agent output init script
│   ├── di-gate.cmd               # Local six-step gate (before commit)
│   └── build-apk.ps1             # Packaging script (clean assembleRelease + audit/hardening/SBOM/provenance)
├── web/                          # Web reference implementation and statistics source of truth (unfrozen 2026-12-25 under C-007)
├── docs/                         # 10 daily documents (INDEX / ARCHITECTURE / DECISIONS / OPERATIONS / USAGE / TESTING / CONTRIBUTING / TROUBLESHOOTING / THIRD-PARTY / MIGRATION archive)
├── records/                      # Append-only records and archive (path base in records/INDEX.md)
├── memory/                       # Long-term memory (conventions authority memory/M3-conventions.md)
└── .gitea/workflows/gates.yml    # Gitea Actions CI workflow
```

Dependency direction guard: `stepx/` may only reference pure functions in `web/src/shared/lib` in one direction; `web/` is governed by C-007 (unfrozen 2026-12-25; statistics semantics/pure function contracts must stay compatible and Web tests/build gates must pass).

## Testing

| Layer | Command | Notes |
|---|---|---|
| Contract gates (self-contained) | `node stepx/test/gates.js` | Eighteen gates, offline, zero dependencies; last line `== 结果：N/N 通过 ==` is read live |
| Cross-repo / real model | `node stepx/test/gates.js --plugin <path> --plugin-bin <bin>`; `DI_REAL_MODEL=1` | Needs plugin repo and real credentials; skipped by default in CI, skips must be visible |
| Android static probe | `node android/ci-probe.mjs` | Zero-SDK structure/contract probe (project shape / version pins / no WebView / device judgment wiring, etc.) with mutation self-proof |
| Doc criteria | `node android/doc-criteria.mjs` (`--selftest` for discriminative power) | Catalog⇄H2 headings, relative links, table column counts, metadata fields |
| Line-ending probe | `node android/crlf-probe.mjs` | Re-run gates in a whole-tree CRLF worktree, preventing "green locally, red in CI" |
| Local six-step gate | `android\di-gate.cmd <SERIAL>` | Parse → docs → detekt/lint → JVM unit tests → build → real-device regression |
| Emulator regression | `node android/emulator/run-check.mjs` | x86_64 stand-in regression; `-emu.apk` is not for distribution |
| APK audit | Built into `android/build-apk.ps1`; standalone `node android/audit-apk.mjs <apk>` | Required assets / forbidden materials / ABI set matches `abiFilters` |
| `web/` own gates | `cd web && npm test` | Web reference implementation baseline (since 2026-12-25 use `node tests/run.mjs`, Windows-friendly); unfrozen under C-007; changes must run this with `tsc --noEmit` and `node scripts/build.mjs --client` |

### CI

CI lives in `.gitea/workflows/gates.yml`; Gitea Actions uses a self-hosted `runs-on: windows` runner and does not connect to GitHub:

- `gates` job: triggered on push (master / main) and PR; runs the Android static probe (`android/ci-probe.mjs --no-mutations`) + contract gates (`node stepx/test/gates.js`); the two cross-repo checks skip when variables are unset.
- `web` job: triggered on push / PR / manual; runs Web dependency self-heal, type check, full tests, build (CSP and dev-flag gates) and supply-chain SBOM/vulnerability baselines.
- `android-build` job: triggered on push / PR / manual; fetches str-agent base, rebuilds the v4 pin offline, compiles Kotlin, runs JVM unit tests (reads only this round's new XML) and full tool-surface drift + real stdio MCP E2E; failures or zero results are red.
- `mutations` job: manual or scheduled; 10 parallel mutation shards + union gate.
- `eval-baseline` job: manual or scheduled; fetches the pin branch and runs evaluation baseline tests.

Intranet Gitea has no stable badge endpoint, so this page has no CI badge; CI conclusions follow workflow results.

### Pass Criteria

Contract gates use a three-state exit code: **0** = all pass; **1** = at least one real red (red wins); **2** = no real red but a gate failed to collect evidence ("not counted", neither pass nor product defect). 2 is non-zero like 1.

**"All gates green" is not "the delivery surface is fully verified"** — external statements must include this sentence. Local `gates.js` by default does not cover: real-device / production ABI behavior (`android\di-gate.cmd <SERIAL>`), emulator regression (`run-check.mjs`), Gradle build / detekt / JVM unit tests, cross-repo contract drift and real plugin E2E, real-model E2E (`DI_REAL_MODEL=1`), APK audit (`build-apk.ps1`), `web/` change regression (required when changing), live browser frame contrast (`node stepx/test/browser-check.js`, needs a local browser), homepage writing conventions (`android/doc-criteria.mjs`). Gradle/JVM, cross-repo drift and real plugin E2E are covered by CI `android-build`; device and real-model evidence still need separate collection.

Three red lines: `web/` changes must preserve statistics semantics/pure function contracts and pass Web tests/types/build (C-007); `stepx/` has zero third-party dependencies; `DataInsight-*.apk` is never committed.

## Contributing

1. Before changing anything, read [`memory/M3-conventions.md`](memory/M3-conventions.md) (single authority for engineering conventions), [`docs/INDEX.md`](docs/INDEX.md) (doc index and data-fetch commands) and [`docs/CONTRIBUTING.md`](docs/CONTRIBUTING.md) (hard-constraint numbers and commit discipline); todos live only in `records/ROADMAP-2026-11-13.md`.
2. Use Conventional Commits (`feat / fix / docs / refactor / chore / test / ci`), with a body explaining "what changed and why".
3. Stage with **explicit paths** (no `git add -A` / `git add .`); fix hook failures at the root cause; never use `--no-verify`.
4. Pushing is a **separate authorization step** (M3-C-009): run `node stepx/test/gates.js` locally first, and after pushing wait for the CI conclusion — "no error" is not success.
5. Claims of "verified" require real output (command + last line), not paraphrase; doc changes must run doc criteria.
6. Ability `method` names cannot be renamed after release; changing `stepx/contract/` needs both sides (host and plugin) reconciled; re-packaging is required only when changing `android/app/src/main/**`, root capability declarations or the upstream pin; changing `stepx/` only requires rerunning Node gates.
7. Takeover order: `docs/INDEX.md` (with high-frequency context and fetch commands) → [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) → [`docs/OPERATIONS.md`](docs/OPERATIONS.md) and `records/ROADMAP-2026-11-13.md`. For troubleshooting start with [`docs/TROUBLESHOOTING.md`](docs/TROUBLESHOOTING.md) and the originals it points to.

## License

**Apache License 2.0**. Anyone may use, modify and distribute it under the license terms (keep copyright and license notices, mark modifications); the repository root `LICENSE` is the full Apache-2.0 text (placed on 2026-12-04 under the unified licensing decision).

- `stepx/` has zero third-party dependencies and ships no third-party source.
- `web/` reference implementation npm dependencies follow their own licenses (see `web/package.json`).
- Release signing and distribution policy live in [`docs/OPERATIONS.md`](docs/OPERATIONS.md); "can package" does not mean "may distribute".
