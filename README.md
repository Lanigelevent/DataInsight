# DataInsight · 多端数据分析宿主工程

![License](https://img.shields.io/badge/license-Apache--2.0-blue)
![Node](https://img.shields.io/badge/Node-22%2B-339933)
![Android](https://img.shields.io/badge/Android-minSdk%2026%20%2F%20targetSdk%2034-3DDC84)
![Kotlin](https://img.shields.io/badge/Kotlin-2.5.0-7F52FF)

[简体中文](README.md) | [English](README.en.md)

> **元信息（手册 §6.1 八字段；本包合并版）**
> **创建日期**：2026-10-25（本版重整：2026-12-03）
> **当前状态**：维护中
> **权威范围**：仓根统一入口——是什么/给谁/不做什么、能不能立刻用、按角色去哪看；十一章门面摘要
> **不是权威**：实现细节（`docs/ARCHITECTURE.md`）、逐批流水（`records/CHANGELOG.md`）、待办（`records/ROADMAP-2026-11-13.md`）、会变的计数（按 `docs/INDEX.md` §5 现取）
> **所有者**：宿主工程维护会话（单人项目 · 角色名，不写个人昵称）
> **复核期限**：2026-12-31（常用层 30 天；到期只提醒不阻断）
> **主导模式**：参考（第一屏＝解释，命令节＝操作指南）
> **上次复核**：2026-12-29

> **公开镜像说明**：本仓是内部维护仓的脱敏派生镜像；内部记录（`records/`）、内网 CI 配置（`.gitea/`）、内部诊断产物（`web/.diag/`）与逐轮设备授权文件不随镜像发布，相关相对链接已降级为纯文本。源码、测试、文档与构建脚本保持可读；Android 出包及依赖 pin 源码的仓内探针需按 `android/prepare-context-pin.mjs` 自行准备 `str-agent` pin（配置见 `android/upstream-pin.json`）。

## 项目简介

DataInsight 是一个本地、单机的数据分析产品工程，目标是让「导入一份数据或文字材料 → 自动出报告 → 导出交付」这条每天手工走的链路，变成选好输入、点一次按钮的**可回滚 / 可核对 / 可重跑**动作。工程由两部分组成：

- **安卓原生客户端**（Kotlin + Jetpack Compose）：设备内完成导入、分析与报告生成，走进程内 Kotlin/str-agent core 分析路径；手机数据权威是应用私有 `DatasetSandbox`（`files/datasets/`），旧的 `files/data/` 只作一次性迁移来源。
- **PC 侧 Node 控制台与契约运行时**（`stepx/`，零第三方依赖）：定义宿主↔插件能力契约，提供能力注册/分发运行时、`insight_*` 产品能力、浏览器控制台与一键门禁。外部插件仓 `str-agent` 只按契约接入，本仓不修改它。

可信性由三件事支撑：能力调用轨迹如实交出（成功/失败都写入报告）；提示词指纹随结果回带（`promptSpec{id,version,sha256,renderedSha256}`）；数据集按内容 sha256 编号，重导同表回同一编号。

| 关键事实 | 值 |
|---|---|
| 平台 | Windows（开发与 CI runner 均为 Windows）；安卓 minSdk 26 / targetSdk 34 |
| 依赖 | `stepx/` 零第三方依赖；安卓端 AGP 9.4.1 / Kotlin 2.5.0 / Compose BOM 2026.12.00；`web/` 2026-12-25 起按 C-007 解冻（改动须带测试/构建门禁，见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) §2） |
| 网络 | 产品运行时不主动出站；唯一可选联网是模型后端（默认关）；CI 走本机回环与内网 Gitea |
| 性质 / 许可 | 公开镜像；**Apache-2.0**（2026-12-03 裁定统一授权，LICENSE 文件随交付同步） |

术语速查：**宿主（host）**＝本仓；**插件（plugin）**＝`str-agent` 独立仓，只通过 `stepx/contract/` 接入；**能力（ability）**＝可调用功能单元，宿主 `insight_*` 与插件 `stragent_*` 命名空间互不复用，method 名发布后不可改名（[`docs/DECISIONS.md`](docs/DECISIONS.md)）。

## 目录

- [项目简介](#项目简介)
- [适用场景](#适用场景)
- [核心功能](#核心功能)
- [安装与运行](#安装与运行)
- [配置说明](#配置说明)
- [使用示例](#使用示例)
- [目录结构](#目录结构)
- [测试](#测试)
- [贡献指南](#贡献指南)
- [许可证](#许可证)

## 适用场景

- **把多格式材料变成可追溯的分析报告**：业务人员在安卓客户端导入 PDF、Word、Excel、PowerPoint、文本或粘贴内容 → 分析设定 →（可选）分析目标 → 点「开始分析」；最终响应只展示报告正文，调用轨迹、口径、提示词与诊断信息默认折叠保留。
- **在本机逐条核对数据**：通过 PC 控制台（`http://127.0.0.1:7788/console/`）调用能力，结果按 JSON / 表格 / 图表三视图呈现。
- **开发或接入新的分析能力**：在 `stepx/abilities/` 增加 `insight_*` 能力，或按契约把 `str-agent` 插件注册进宿主。
- **评估与接手工程**：以门禁结论、决策记录与已知限制为对象做交付面评估。

### 3 分钟上手（安卓客户端）

1. 首次打开按引导完成三页；在「准备就绪」页点 **「导入样例数据，立即体验」**，应用会自动导入示例销售表并生成第一份报告（无需登录、无需 API Key）。
2. 不配置模型也能直接用默认的「不使用 AI 模型（按固定规则计算）」出报告；想接 AI 时，在 **设置 → 模型与接入 → 打开模型与接入** 选择服务商 API 填 Key、登录 Step Studio 或下载本机模型（本机 4B 面向离线简略报告；复杂/长文优先服务商 API 或 Step Studio）。
3. 之后在 **分析** 页点一条材料即可进入聊天：首屏直接可见当前模型和 **开始分析**；行业 / 报告种类 / 详略 / 目标放在 **改设置** 展开区。
4. 返回列表可切换底部 **概览 / 分析 / 设置** 三个页签；更细步骤见 [`docs/USAGE.md`](docs/USAGE.md#61-60-秒快速上手)。

本项目适用边界清晰，以下事项**不做**：

| 不做 | 归属 / 原因 |
|---|---|
| 云端服务、多用户、租户隔离 | 控制台与引擎都绑回环，数据只落本机 |
| 内置插件实现 | `str-agent` 是独立仓，本仓只留接口 [`stepx/contract/`](stepx/contract/README.md) |
| 无对拍地改 `web/` 统计实现（绕过 C-007） | Web 参考实现与统计口径事实源（原 `shudu/`）；2026-12-25 起按 C-007 解冻（允许安全/性能/UX，须保统计口径兼容并跑 Web 测试/类型/构建，见 `docs/ARCHITECTURE.md` §2） |
| 默认产出模型推理报告 | 模型后端默认关，缺省走本地规则并如实标注「不使用 AI 模型（固定规则）」 |
| 代管回收站 | 删除即时生效、盘上文件同步消失 |
| 引擎侧生成 PDF | PDF 由安卓系统 `PdfDocument` 生成，引擎侧收到 `pdf` 一律拒收 |

## 核心功能

| 功能 | 说明 | 入口 |
|---|---|---|
| 能力契约与校验 | 宿主↔插件 schema + 校验器；两段式 `POST /search`（发现）→ `POST /exec`（执行），契约失败一律 HTTP 200 + `{ok:false, error}`，非 200 只出现在传输面 | [`stepx/contract/validate.js`](stepx/contract/validate.js)、[`stepx/server.js`](stepx/server.js) |
| 插件注册与分发运行时 | 「万物皆插件」宿主端落地；同一 pluginId 真身优先、替身兜底，真身不可达只降级插件能力 | [`stepx/host/registry.js`](stepx/host/registry.js) |
| 产品能力 `insight_*` | 导入（粘贴/文件）、数据概览、行查看与筛选、列画像、分组聚合、月度趋势、交叉表、异常扫描、多格式导出、数据集盘点与删除 | [`stepx/abilities/`](stepx/abilities/README.md) |
| 智能体分析 | `stragent_generate_report` 自主挑能力、填参、汇总中文报告；`stragent_ask_followup` 复用上一轮分析追问；缺省实现是本地规则替身 | `stepx/abilities/_str_agent_dev/` |
| 分析设定与提示词 | 行业 / 报告种类 / 详尽程度三轴作为 enum 参数；提示词资产化（`.prompty`，单趟 `{{name}}` 替换） | [`stepx/prompts/stragent-report.prompty`](stepx/prompts/stragent-report.prompty) |
| 领域知识包 | 按行业取用的纯文本知识包，命中项随结果交出（sha 前 8 位） | `stepx/knowledge/` |
| PC 控制台 | 零依赖零构建；表单由能力 `inputSchema` 驱动（新增能力零前端改动），图表按返回形状自动选择 | [`stepx/console/index.html`](stepx/console/index.html) |
| 安卓原生客户端 | 概览 / 分析 / 设置三页签；数据集、分析聊天、报告与追问集中在「分析」；无 WebView（由 CI 静态判据守着） | `android/app/src/main/java/zcx/datainsight/` |
| PDF 报告 | 客户端 `PdfDocument` 生成，排版测量在纯层；200 页上限后引导改导 Markdown / Word | [`android/app/src/main/java/zcx/datainsight/platform/ReportPdfWriter.kt`](android/app/src/main/java/zcx/datainsight/platform/ReportPdfWriter.kt) |
| 多格式导入导出 | 安卓端统一解析 PDF / DOC / XLSX / XLSM / PPT / PPTX / TXT / CSV / TSV / JSON / ODS / HTML / Markdown 与粘贴文本；纯表格、纯正文、混合材料进入同一报告链。导出 Markdown / HTML / Word / Excel / CSV / TSV / JSON / PDF 真文件；只回文件名不回绝对路径 | [`LocalMaterialImport.kt`](android/app/src/main/java/zcx/datainsight/platform/dataset/LocalMaterialImport.kt)、[`stepx/abilities/insight_export_file.js`](stepx/abilities/insight_export_file.js) |
| 回环鉴权与审计 | 缺省 `sign`：`/search` `/sessions` `/exec` 走 Bearer + `X-Ts`/`X-Nonce`/`X-Sig`（HMAC-SHA256，±60s 窗口、nonce 一次）；POST 端点校验 Host/Origin/Content-Type（防 DNS rebinding/CSRF）；被拒也写审计、不记请求体；`stepx/abilities/insight_import_file.js` 只读 cwd 的 `inbox/` 并拒绝凭据/密钥/审计文件 | [`stepx/lib/host-security.js`](stepx/lib/host-security.js)、[`stepx/server.js`](stepx/server.js) |
| 诊断包 | 七项白名单，先脱敏后落盘，最多留 10 份，回执写明抹掉条数 | [`stepx/lib/diagnostics.js`](stepx/lib/diagnostics.js) |
| 模拟器复刻与回归 | 电脑端 AVD（PZ261A-API36）替代日常真机回归；`-emu.apk` 不分发 | [`android/emulator/README.md`](android/emulator/README.md) |

### 已知限制

| 限制 | 含义 / 核实方法 |
|---|---|
| 规则替身不是模型 | 执行体与「是否走过模型」等过程说明移入默认折叠区，不混入报告正文；确定性数字仍来自本机事实账本 |
| 模型路径默认关 | `STEPX_MODEL_BACKEND` 缺省 `off`；`GET /health` 的 `modelBackend` 段显示当前在位通道，报告抬头「执行体」一行可核 |
| 异常扫描要足够月度点 | 需 ≥4 个月度点且每月行中位数 ≥20，不足**整体跳过**并写入 `warnings`；最多 12 条发现，非穷举 |
| 月度只认 1900–2099 且需带年份 | 「1月」「01/02」不识别；宁可少报不给错值 |
| 纯数字年份列被推断为数值列 | 年份不能当维度；把单元格写成「1882年」 |
| 删除不可恢复 | 删除即时生效、盘上文件同步消失，不代管回收站；回执只报 `removedKind` / `fileRemoved` |
| `-emu.apk` 不能分发、不能装真机 | 模拟器是日常回归替身；ABI / GPU / Doze / OEM 行为不可复刻，真机守卫默认只认真机 |
| PC 控制台默认需要宿主令牌 | 缺省 `sign`；本机开发可设 `STEPX_HOST_TOKEN_VALUE` 并在控制台输入同一令牌（只存当前会话），或显式 `STEPX_HOST_TOKEN=off` 关闭 |
| 真身 MCP 可达时智能体档案为空 | 宿主不替插件补档案，登记在 `stepx/test/capability-audit.js` 的分歧清单里，待插件仓补齐 |

## 安装与运行

### 环境要求

| 项 | 要求 | 出处 |
|---|---|---|
| 平台 | Windows 10/11（开发与 CI runner 均为 Windows） | `.gitea/workflows/gates.yml` |
| Node.js | 22+；优先使用 PATH 里的 `node` | [`stepx/lib/build.mjs`](stepx/lib/build.mjs)、[`docs/OPERATIONS.md`](docs/OPERATIONS.md) |
| 安卓构建链 | JDK 17 + Android SDK + Gradle 9.8.1（仅出包 / 真机验收需要） | [`android/build-apk.ps1`](android/build-apk.ps1)、[`android/app/build.gradle`](android/app/build.gradle) |
| 真机 | `adb` 可连的 Android 设备（minSdk 26）；无手机时用 AVD 替代日常回归 | [`android/di-gate.cmd`](android/di-gate.cmd)、[`android/emulator/README.md`](android/emulator/README.md) |
| 上游 pin | 出包要求 `DI_STR_AGENT_DIR` 指向与 [`android/upstream-pin.json`](android/upstream-pin.json) 声明的 sha 一致且工作树干净的 str-agent 副本 | [`android/build-apk.ps1`](android/build-apk.ps1) |
| 联网 | 产品运行时不主动出站；`stepx/` 无需 `npm install`；唯一第三方 `esbuild` 取自 `web/node_modules` | [`stepx/lib/build.mjs`](stepx/lib/build.mjs) |
| 版本控制 | Git；远端为内网自建 Gitea | 仓库配置 |

### 从零跑起 PC 控制台

```powershell
# Windows PowerShell，仓库根目录
# 1) 启动宿主服务（默认监听 127.0.0.1:7788，可用 STEPX_PORT 改端口）
#    缺省按 sign 开回环鉴权；为控制台设一个自定令牌（也可显式 STEPX_HOST_TOKEN=off 仅本机开发）
$env:STEPX_HOST_TOKEN_VALUE = "<自定令牌>"
node stepx/server.js
```

浏览器打开 `http://127.0.0.1:7788/console/`，首次调用会提示输入同一个令牌（只存当前标签页）。成功的标志：能力目录出现；`GET /health` 返回 `ok`，且能力清单条数与 `/search` 一致。

需要重建移植库 `stepx/lib/insight-lib.cjs` 时（例如改了 `stepx/lib/entry.ts`）：

```powershell
# Windows PowerShell，仓库根目录；esbuild 取自 web/node_modules，缺失时先在 web 目录 npm install
cd stepx\lib
node build.mjs
cd ..\..
```

重建后需重启 mock 服务器（bundle 会被 require 缓存）。

### 安卓出包与装机

```powershell
# Windows PowerShell，仓库根目录
# 1) 钉上游：必须与 android/upstream-pin.json 的 sha 一致且工作树干净，否则出包脚本拒跑
$env:DI_STR_AGENT_DIR = "android\build\upstream-pin-context-v4"
powershell -NoProfile -ExecutionPolicy Bypass -File android\build-apk.ps1

# 2) 装到真机（versionName 现取 android/app/build.gradle；产物 DataInsight-<versionName>.apk 落在仓库根）
adb -s <SERIAL> install -r DataInsight-<versionName>.apk
```

出包脚本按「随包资产就位 → clean assembleRelease（非 debuggable）→ 落仓库根 → 干净包审计（含签名/debuggable/证书硬化）→ sidecar → SBOM → SLSA 来源证明」执行，任一失败禁止分发；APK、sidecar 与 provenance 均不入库（`.gitignore`）。

### 无手机时的模拟器回归

```powershell
# Windows PowerShell，仓库根目录
node android/emulator/run-check.mjs --build   # 先出 -emu 包，再 目标身份核验 → 装包 → 推夹具 → 整轮回归
node android/emulator/run-check.mjs           # 用盘上已有的 -emu 包跑回归
node android/emulator/launch-emulator.mjs     # 只启动 AVD（--window 可看界面）
```

模拟器替代的是日常回归覆盖，不替代生产 ABI（arm64）与 OEM 行为：`-emu.apk` 不能分发、也不能装进真机。

**硬约束**：出包前必须先设置 `DI_STR_AGENT_DIR` 并指向 pin 声明的干净副本（缺 pin / sha 不符 / 脏树即拒跑）；工具链根由 `ANDROID_TOOLCHAIN` 给出（缺省 `$HOME/toolchain`），Gradle 默认 9.8.1，可用 `GRADLE_BAT` 覆盖。

## 配置说明

### 数据落点

| 位置 | 装什么 | 能否删 |
|---|---|---|
| `stepx/.data/datasets/` | PC 侧数据集落盘（每份 `<datasetId>.json`，用户表格明文）；gitignore | 能删，但会丢本机数据集 |
| `stepx/.data/outbox/` | 导出文件缺省目录（清理只碰 `di-` 前缀：超过 24 小时或超出最近 40 份即删） | 可清理 |
| `stepx/.data/` 其余 | 运行态产物（审计 / 诊断包等） | 可清理，程序会重建 |
| `files/studio/`（安卓应用私有） | Studio 登录态（`config.json` / `session.json`，0600 原子写） | 删后需重新登录 |
| `files/datasets/`（安卓应用私有） | 设备侧数据集权威（`DatasetSandbox`） | 能删，但会丢数据集 |
| `files/reports/`（安卓应用私有） | 报告归档（每报告一份 JSON，schema `dih-file/1`；旧 `report.history` prefs 只读作迁移来源） | 能删，但会丢报告历史 |
| `inbox/`（PC 工作目录下） | `insight_import_file` 唯一允许的表格导入目录；gitignored | 可清理，导入后不再需要 |

### 环境变量

| 变量 | 取值 / 默认 | 作用 | 出处 |
|---|---|---|---|
| `STEPX_PORT` | 默认 `7788` | 宿主服务端口；非法值退回默认 | [`stepx/server.js`](stepx/server.js) |
| `DATAINSIGHT_DATA_DIR` | 默认 `stepx/.data/datasets` | PC 侧数据集落盘位置（安卓端不读此变量） | [`stepx/lib/datasets.js`](stepx/lib/datasets.js) |
| `DATAINSIGHT_MAX_DATASETS` | 默认 `20` | 本机数据集上限，超限淘汰最久未用 | [`stepx/lib/datasets.js`](stepx/lib/datasets.js) |
| `DATAINSIGHT_PERSIST` | `0` = 退回纯内存 | 明文不出内存的临时场景 | [`stepx/lib/datasets.js`](stepx/lib/datasets.js) |
| `DATAINSIGHT_OUTBOX_DIR` | 默认 `stepx/.data/outbox` | 导出文件目录 | [`stepx/abilities/insight_export_file.js`](stepx/abilities/insight_export_file.js) |
| `DATAINSIGHT_KNOWLEDGE_DIR` | 无默认 | 用户自带知识包目录，顶替同名出厂件 | [`stepx/lib/knowledge-pack.js`](stepx/lib/knowledge-pack.js) |
| `STEPX_HOST_TOKEN` | 缺省 `sign`（非法值也按 `sign`）；`off` = 显式关闭 | 回环鉴权档位；`token` / `sign` 可选 | [`stepx/lib/host-security.js`](stepx/lib/host-security.js) |
| `STEPX_HOST_TOKEN_VALUE` | 无默认（未设时启动铸一枚随机令牌，仅打印掩码） | `token`/`sign` 档令牌；控制台/调用方需填同一值 | [`stepx/server.js`](stepx/server.js) |
| `STEPX_MODEL_BACKEND` | 缺省 `off`；`studio` = Studio 模型后端 | 开启模型驱动报告（需登录） | `stepx/lib/model-studio.js` |
| `STR_AGENT_MCP_TOKEN` | 无默认 | `mcp` 接线真实插件时的令牌（清单 `tokenEnv`） | `stepx/contract/sample-plugin-manifest.str-agent-mcp.json` |
| `NODE_DIR` | 仅 CI 兜底 | runner 上 PATH 找不到 node 时回退；两处都取不到判红 | `.gitea/workflows/gates.yml` |
| `DI_GITEA_HOST` | 默认 `YOUR_GITEA_HOST` | CI 克隆与 pin 拉取用的 Gitea 主机；换环境只改仓库变量 | `.gitea/workflows/gates.yml` |
| `DI_GITEA_HTTP_PORT` | 默认 `8888` | Gitea HTTP 端口 | `.gitea/workflows/gates.yml` |
| `DI_GITEA_SSH_PORT` | 默认 `222` | Gitea SSH 端口（pin 仓库拉取） | `.gitea/workflows/gates.yml` |
| `DI_REAL_MODEL` | `1` 才跑真模型档 | 本地真模型取证（CI 永不联网） | [`stepx/test/gates.js`](stepx/test/gates.js) |
| `STEPX_REAL_MODEL_*` | 无默认 | 真模型档凭据，只从环境读取 | `stepx/test/real-model-check.js` |
| `DI_STR_AGENT_DIR` | 无默认 | 出包 / 设备轮的上游 pin 副本路径 | [`android/build-apk.ps1`](android/build-apk.ps1) |

默认值一律以代码为准；上表是常用开关，不是全集。

### 鉴权与敏感项

- 回环鉴权：**缺省 `sign`**（显式 `STEPX_HOST_TOKEN=off` 才关闭）；`/search`、`/sessions`、`/exec` 需要 Bearer 令牌 + `X-Ts` / `X-Nonce` / `X-Sig`（签名串 `ts\nnonce\nrawBody`，HMAC-SHA256，±60s 重放窗口、nonce 一次）；`/health` 与 `/console/` 免鉴权。POST 端点另校验 Host 必须是回环、Origin 若在场必须同源、Content-Type 必须是 `application/json`（防 DNS rebinding/CSRF）。被拒请求也写审计（`{ts,method,ok,code,ms,peer}`，不记请求体）。
- 文件导入：`insight_import_file` 只接受 cwd 下 `inbox/` 子目录内的相对路径，并拒绝 `host-token`、`*.keystore`、`*.jks`/`*.p12`、`*.properties` 中的敏感项与 `audit-*` 审计文件。
- Web 参考实现：API Key 只存当前标签页的 sessionStorage（关页即清除），不写 localStorage；旧版 localStorage 键首次读取时迁移并删除。
- 明文：安卓端移除全局 `usesCleartextTraffic`，仅 [`network_security_config.xml`](android/app/src/main/res/xml/network_security_config.xml) 对 `127.0.0.1` / `localhost` 放行。
- 登录态：Studio 会话只落应用私有 `files/studio/`；cookie 不进界面 / 错误串 / 审计 / 诊断包 / logcat。
- 签名口令：`android/release-keystore.properties` 与 `release.keystore` 是 gitignored 的本机发布材料，出包必须就位（2026-12-25 起 `build-apk.ps1` 只出 release 包、使用它签名并经审计核对证书）；入库只留 debug keystore（AOSP 公开约定值，仅本地/QA 用）。

## 使用示例

**示例 1：在控制台完成一次「导入 → 概览」**

```powershell
# Windows PowerShell，仓库根目录
node stepx/server.js
# 浏览器打开 http://127.0.0.1:7788/console/
# 1) 选 insight_import_table，表单由 inputSchema 自动生成，填表格文本后执行
#    预期：返回 datasetId（内容 sha256，重导同表回同一编号）
# 2) 选 insight_summarize_dataset，填上一步的 datasetId 执行
#    预期：行 / 列 / 有效行 / 密度 + 每列画像
```

表单旁的「示例」按钮会填一份小样例；月度类能力另给月度样例（走势 / 异常扫描要 ≥4 个月、每月 ≥20 行才可信）。

**示例 2：提交前跑一键门禁**

```bash
# Git Bash，仓库根目录
node stepx/test/gates.js
```

预期：末行输出 `== 结果：N/N 通过，0 道不作数 ==`，退出码 0。需要跨仓检查时追加 `--plugin <str-agent 仓路径> --plugin-bin <发行包 bin>`（缺省跳过，跳过项必须在汇总里可见）。

**示例 3：出包、装机并跑本地六步闸门**

```powershell
# Windows PowerShell，仓库根目录
$env:DI_STR_AGENT_DIR = "android\build\upstream-pin-context-v4"
powershell -NoProfile -ExecutionPolicy Bypass -File android\build-apk.ps1
adb -s <SERIAL> install -r DataInsight-<versionName>.apk
android\di-gate.cmd <SERIAL>
```

六步：装载解析 → 文档判据 → detekt/lint → JVM 单测 → `assembleDebug` → 真机回归。回归判据的步骤号与条数现取：`node android/judgment-registry.mjs --list`。

**示例 4：回环鉴权（缺省 sign）与本地开发关闭**

```powershell
# Windows PowerShell，仓库根目录：缺省即 sign；设置自定令牌并在控制台输入同一值
$env:STEPX_HOST_TOKEN_VALUE = "<自定令牌>"
node stepx/server.js
# 验证：无令牌 POST /search 应被拒；带签名请求可过；GET /health 与 /console/ 仍然可用

# 仅本机开发/调试需要临时关闭（显式 opt-out，不写进默认）：
$env:STEPX_HOST_TOKEN = "off"
node stepx/server.js
```

## 目录结构

```text
DataInsight/
├── DataInsight.capability.json   # 生产态插件登记权威源（includes.plugins 槽位）
├── stepx/                        # 宿主引擎（PC 侧，零第三方依赖）
│   ├── contract/                 # 宿主↔插件契约 schema 与校验器
│   ├── host/                     # 插件注册/分发运行时与清单目录
│   ├── abilities/                # insight_* 产品能力、_str_agent_dev 规则替身、协议夹具
│   ├── lib/                      # 纯逻辑库（数据集、鉴权、诊断、导出、智能体运行时等）
│   ├── prompts/                  # 版本化提示词资产（.prompty）
│   ├── knowledge/                # 领域知识包（按行业每档一份 .md）
│   ├── console/                  # 零依赖控制台前端（表单由声明驱动）
│   ├── server.js                 # HTTP 入口（/search /exec /exec/stream /sessions /diagnostics /health）
│   └── test/                     # 契约门禁（gates.js 聚合）
├── android/                      # 安卓原生客户端与设备工具链
│   ├── app/                      # Gradle 应用模块（platform/ 契约层 + ui/ 界面层 + 测试）
│   ├── emulator/                 # 电脑端 AVD 复刻与整轮回归
│   ├── benchmark/                # macrobenchmark 模块
│   ├── config/                   # detekt 配置（maxIssues 0，覆盖 platform/ + ui/screens + presentation/ + cap/ + 根编排件）
│   ├── gradle/                   # 版本目录与 str-agent 输出 init 脚本
│   ├── di-gate.cmd               # 本地六步闸门（提交前）
│   └── build-apk.ps1             # 出包脚本（clean assembleRelease + 审计/硬化/SBOM/来源证明）
├── web/                          # Web 参考实现与统计口径事实源（2026-12-25 按 C-007 解冻；改动须保兼容并跑 Web 门禁）
├── docs/                         # 10 份日常文档（INDEX / ARCHITECTURE / DECISIONS / OPERATIONS / USAGE / TESTING / CONTRIBUTING / TROUBLESHOOTING / THIRD-PARTY / MIGRATION 归档）
├── records/                      # 追加型记录原文与归档（只增不改，路径基准见 records/INDEX.md）
├── memory/                       # 长期记忆（约定唯一权威 memory/M3-conventions.md）
└── .gitea/workflows/gates.yml    # Gitea Actions CI 编排
```

依赖方向守卫：`stepx/` 只允许单向引用 `web/src/shared/lib` 的纯函数；`web/` 按 C-007 治理（2026-12-25 解冻，统计口径/纯函数契约须兼容并跑 Web 测试/构建门禁）。

## 测试

| 层级 | 命令 | 说明 |
|---|---|---|
| 契约闸门（自足） | `node stepx/test/gates.js` | 十八道门禁，离线、零依赖；末行 `== 结果：N/N 通过 ==` 现取 |
| 跨仓 / 真模型 | `node stepx/test/gates.js --plugin <路径> --plugin-bin <bin>`；`DI_REAL_MODEL=1` 再跑 | 需插件仓与真凭据；CI 缺省不跑，跳过必须可见 |
| 安卓结构探针 | `node android/ci-probe.mjs` | 零 SDK 结构/契约探针（工程形状 / 版本钉版 / 无 WebView / 设备判据接线等），自带变异自证 |
| 文档判据 | `node android/doc-criteria.mjs`（`--selftest` 跑判别力） | 目录⇄二级标题、相对链接可达、表格列数、元信息字段 |
| 行尾体检 | `node android/crlf-probe.mjs` | 在整树 CRLF 的工作树里复跑门禁，防「本机绿、CI 红」 |
| 本地六步闸门 | `android\di-gate.cmd <SERIAL>` | 解析 → 文档 → detekt/lint → JVM 单测 → 构建 → 真机回归 |
| 模拟器回归 | `node android/emulator/run-check.mjs` | x86_64 替身回归；`-emu.apk` 不分发 |
| 出包审计 | `android/build-apk.ps1` 内置；单独跑 `node android/audit-apk.mjs <apk>` | 必带资产 / 禁带材料 / ABI 面与 `abiFilters` 一致性 |
| `web/` 自身门禁 | `cd web && npm test` | Web 参考实现基线（2026-12-25 起走 `node tests/run.mjs`，Windows 可用）；2026-12-25 起按 C-007 解冻，改动时与 `tsc --noEmit`、`node scripts/build.mjs --client` 一起必跑 |

### CI

CI 编排在 `.gitea/workflows/gates.yml`，Gitea Actions 上使用 `runs-on: windows` 的自托管 runner，不外联 GitHub：

- `gates` 班：push（master / main）与 PR 触发，跑安卓结构探针（`android/ci-probe.mjs --no-mutations`）+ 契约闸门（`node stepx/test/gates.js`），跨仓两项在未配置变量时跳过。
- `web` 班：push / PR / 手动触发，跑 Web 依赖自愈、类型检查、全量测试、构建（产物含 CSP 与 dev 标记门禁）与供应链 SBOM/漏洞拒绝基线。
- `android-build` 班：push / PR / 手动触发，拉取 str-agent base、离线重建 v4 pin，编译 Kotlin、跑 JVM 单测（只读本轮新 XML）、完整工具面漂移与真实 stdio MCP E2E；失败或零结果即红。
- `mutations` 班：手动或定时触发，10 片并行变异自证 + 并集闸门。
- `eval-baseline` 班：手动或定时触发，拉取 pin 分支并跑评测基线测试。

内网 Gitea 不提供稳定的徽章端点，本页不加 CI 徽章；CI 结论以 workflow 运行结果为准。

### 通过判据

契约闸门退出码三态：**0** = 全部通过；**1** = 至少一道真红（真红优先）；**2** = 没有真红但有门禁没采到证（「不作数」，既不是通过也不是产品缺陷）。2 与 1 一样是非零。

**「门禁全绿」不等于「交付面全验过」**——对外表述必须带上这一句。本地 `gates.js` 默认不覆盖：真机 / 生产 ABI 行为（`android\di-gate.cmd <SERIAL>`）、模拟器回归（`run-check.mjs`）、Gradle 构建 / detekt / JVM 单测、跨仓契约漂移与真实插件端到端、真模型端到端（`DI_REAL_MODEL=1`）、出包审计（`build-apk.ps1`）、`web/` 改动回归（改动时必跑）、浏览器实测帧对比度（`node stepx/test/browser-check.js`，需本机浏览器）、首页写法约定（`android/doc-criteria.mjs`）；其中 Gradle/JVM、跨仓漂移与真实插件 E2E 已由 CI `android-build` 班覆盖，设备与真实模型仍需独立取证。

三条红线：`web/` 改动须保统计口径/纯函数契约兼容并跑 Web 测试/类型/构建门禁（C-007）；`stepx/` 零第三方依赖；`DataInsight-*.apk` 不入库。

## 贡献指南

1. 动手前先读 [`memory/M3-conventions.md`](memory/M3-conventions.md)（工程约定唯一权威）、[`docs/INDEX.md`](docs/INDEX.md)（文档索引与取数命令）与 [`docs/CONTRIBUTING.md`](docs/CONTRIBUTING.md)（硬约束编号与提交纪律）；待办只在 `records/ROADMAP-2026-11-13.md`。
2. 提交信息用 Conventional Commits（`feat / fix / docs / refactor / chore / test / ci`），正文写清「改了什么、为什么」。
3. 暂存必须用**显式路径**（禁 `git add -A` / `git add .`）；钩子被拦先修根因，禁 `--no-verify`。
4. 推送是**独立授权步骤**（M3-C-009）：先本地跑 `node stepx/test/gates.js`，push 后必须收 CI 结论，不许「没报错 = 成功」。
5. 声明「已验证」必须贴真实输出（命令 + 末行），不接受转述；文档改动同步跑文档判据。
6. 能力 `method` 名发布后不可改名；改 `stepx/contract/` 需两侧（宿主与插件）对账；改 `android/app/src/main/**`、根能力声明或上游 pin 才需重出包，改 `stepx/` 只要求重跑 Node 门禁。
7. 接手顺序：`docs/INDEX.md`（含高频上下文与取数法）→ [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) → [`docs/OPERATIONS.md`](docs/OPERATIONS.md) 与 `records/ROADMAP-2026-11-13.md`。排障先查 [`docs/TROUBLESHOOTING.md`](docs/TROUBLESHOOTING.md) 与其指向的原文。

## 许可证

**Apache License 2.0**。任何人均可在遵守许可证条款（保留版权与许可声明、标明修改）的前提下使用、修改与分发；仓库根 `LICENSE` 即 Apache-2.0 全文（2026-12-04 按统一授权裁定放置）。

- `stepx/` 零第三方依赖，不随仓分发第三方源码。
- `web/` 参考实现的 npm 依赖各按其自身许可证执行（见 `web/package.json`）。
- 正式签名与分发口径见 [`docs/OPERATIONS.md`](docs/OPERATIONS.md)；「能出包」不等于「可以分发」。