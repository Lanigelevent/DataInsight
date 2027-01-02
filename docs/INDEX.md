# DataInsight · 文档索引（docs/INDEX）

> **元信息（手册 §6.1 八字段；本包合并版）**
> **创建日期**：2026-11-12（本版重整：2026-12-03）
> **当前状态**：维护中
> **权威范围**：唯一导航、阅读路径、文档权威映射、取代关系、跨文档复核规则、高频上下文与取数命令
> **不是权威**：实现细节（源码与 `ARCHITECTURE.md`）、决策理由（`DECISIONS.md` 与 `records/DECISIONS.md`）、待办（`records/ROADMAP-2026-11-13.md`）、任何会变化的数值（按本文 §5 现取）
> **所有者**：宿主工程维护会话（单人项目 · 角色名）
> **复核期限**：2027-01-31（常用层 30 天；到期只提醒不阻断）
> **主导模式**：参考
> **上次复核**：2027-01-01

本页回答「读哪份、哪份权威、旧文档去哪了」。新增或合并文档必须先在第 2 节登记；同一事实只在一处定义。

## 1. 阅读路径

| 你是 | 从这里开始 |
|---|---|
| **要用它** | 根 `README.md` → [USAGE.md](USAGE.md) → 卡住查 [TROUBLESHOOTING.md](TROUBLESHOOTING.md) |
| **要改它** | [ARCHITECTURE.md](ARCHITECTURE.md) → [CONTRIBUTING.md](CONTRIBUTING.md) → [TESTING.md](TESTING.md) |
| **要装它 / 出包** | [OPERATIONS.md](OPERATIONS.md) |
| **要查一条决策** | [DECISIONS.md](DECISIONS.md) 的编号索引 → records/DECISIONS.md 原文 |
| **要评估** | 根 `README.md`（边界）→ [ARCHITECTURE.md](ARCHITECTURE.md) 第 9 节（局限）→ records/CHANGELOG.md 最新批次 |
| **新会话接手** | 本页 → records/HANDOFF-2026-11-24.md → records/ROADMAP-2026-11-13.md |

## 2. 文档地图与权威范围

| 文件 | 权威范围 | 不管什么 |
|---|---|---|
| [../README.md](../README.md) / [../README.en.md](../README.en.md) | 门面：定位、十节摘要、入口、许可声明 | 命令细节、故障定位 |
| 本页（INDEX.md） | 导航、阅读路径、取代关系、跨文档复核规则、高频上下文与取数命令 | 技术事实 |
| [ARCHITECTURE.md](ARCHITECTURE.md) | 定位、术语、分层、组件职责、数据流、跨仓协议要点、外部依赖、拓扑、硬约束、架构局限 | 参数默认值（以源码为准） |
| [DECISIONS.md](DECISIONS.md) | D-001…D-067 编号索引与关键决策摘要；状态以原文为准 | 论证原文（在 `records/DECISIONS.md`） |
| [OPERATIONS.md](OPERATIONS.md) | 环境、工具链、构建、出包、配置与环境变量、命令与风险、CI、发布、禁令 | 故障根因分析、决策理由 |
| [USAGE.md](USAGE.md) | 控制台与安卓端使用流程、接口与能力清单、示例、退出码与结果解读 | 安装构建（见 OPERATIONS） |
| [TESTING.md](TESTING.md) | 测试分层、门禁清单、通过判据、CI 三班、未覆盖面 | 工程纪律（见 CONTRIBUTING） |
| [CONTRIBUTING.md](CONTRIBUTING.md) | 协作流程、硬约束 C-001…C-135 索引、提交纪律、凭据与安全、接手顺序 | 技术机制 |
| [TROUBLESHOOTING.md](TROUBLESHOOTING.md) | 稳定故障条目：现象→根因→处置→预防；分类索引与原文指针 | 机制原理（见 ARCHITECTURE） |
| [THIRD-PARTY.md](THIRD-PARTY.md) | 公开项目引用台账：Android/Web 依赖、上游代码 vendor、构建链、专有 SDK、仓库地址 | 锁文件与上游条款 |
| [MIGRATION-2026-12-03.md](MIGRATION-2026-12-03.md) | 本轮合并的映射、去重、待确认、验证与回滚 | 日常阅读（一次性记录） |

类目录约定：合并后 `docs/` 不再建 `01-…` 编号子目录；旧目录原文整体在 `records/archive-2026-12-03-doc-restructure/`。组件契约（`android/emulator/README.md`、`stepx/README.md`、`web/README.md`、`stepx/contract/README.md`、`stepx/abilities/README.md`）保留原位，不在本包重写。

## 3. 查阅型资产（records/，不参与日常阅读）

> 下表路径相对**项目根**（`records/` 与 `docs/` 平级）；本页位于 `docs/`，从本页跳转请加 `../`。records 内历史链接基于旧结构，不保证可达（见 records/INDEX.md）。

| 路径 | 内容 | 纪律 |
|---|---|---|
| records/CHANGELOG.md | 按批次的变更流水（原 `docs/04-progress/CHANGELOG.md`，1.8MB） | 只追加，不回改 |
| records/release-notes-1.2.0.md | 1.2.0 侧载交付记录（包审计/签名/读数出处） | 只追加 |
| records/release-notes-1.2.1.md | 1.2.1 侧载交付记录（5.2 改进；UAT/回滚） | 只追加 |
| records/release-notes-1.2.2.md | 1.2.2 release 包身份、真机分阶段实测准备与回滚 | 只追加 |
| records/app-overhaul-2026-12-13.md | 全局概览、全内容分析、运行日志、历史报告与模拟器验收 | 只追加 |
| records/DECISIONS.md | D-001…D-067 决策原文（353KB） | 只追加，推翻另开条目 |
| records/TROUBLESHOOTING.md | T-001…T-426 排障原文（421 条，1.1MB；条数现取） | 追加案例，就地更正加注 |
| records/ROADMAP-2026-11-13.md | 待办唯一权威（685KB） | 任务权威源 |
| records/HANDOFF-2026-11-24.md | 当前交接点（含 2026-12-01/12-02 更新） | 历史快照，不追改 |
| records/execution-manual-2026-11-21.md | 步 1.1–5.7 执行序列与验收 | 执行卡原文 |
| records/upgrade-plan-2026-11-21.md | P0–P5 升级方案 | 计划原文 |
| records/maeve-upgrade-roadmap-2026-11-28.md | Maeve 借鉴升级路线与授权边界 | 计划原文 |
| records/text-analysis-plan-2026-11-19.md | 文字内容分析 T1/T2/T3 路线 | 计划原文 |
| records/perf-baseline-2026-11-18.md | 性能协议与模拟器基线 | 测量原文 |
| records/a11y-walkthrough-2026-11-22.md | TalkBack 机器段与人工清单 | 清单原文 |
| records/semantic-layer-spec-2026-11-23.md | 语义口径、金标与校验闸 | 规格原文 |
| records/on-device-llm-selection-2026-11-23.md | 端侧引擎选型与环境阻塞 | 选型原文 |
| records/image-web-import-scope-2026-11-23.md | 截图/网页表格导入范围 | 范围原文 |
| records/open-source-tracking.md | 开源依赖与最新动态跟踪 | 跟踪原文 |
| records/authorization-pack-2026-11-29.md | 设备/模型/CI/签名分发授权范围与回滚 | 授权原文 |
| records/evidence/ | UI 审计 XML 快照（2026-11-05） | 只读证据 |
| records/memory/INDEX.md | 原 `memory/INDEX.md` 原文（2026-11-26 版本） | 历史快照 |
| records/archive-2026-12-03-doc-restructure/README.md | 本次合并前全部旧文档（含 D1–D7、ARCHIVE 计划件、evidence） | 只增不改，不按现状读 |

`memory/M3-conventions.md` 仍在原位：它是工程约定唯一权威（C-001…C-135），不属追加型记录。

## 4. 取代关系（本次合并）

| 原文档 | 原权威范围 | 现权威位置 |
|---|---|---|
| `docs/01-overview/README.md` | 定位、边界、术语、用户角色、当前状态摘要 | `ARCHITECTURE.md` §1–§3；状态摘要并入本页 §5 |
| `docs/02-architecture/SYSTEM.md` | 分层、组件、数据流、依赖、拓扑、约束、局限 | `ARCHITECTURE.md` §3–§11 |
| `docs/02-architecture/agent-contract-v1.md` | DataInsight ⇄ str-agent 逐键映射 | `ARCHITECTURE.md` §6（要点）+ `records/archive-…/02-architecture/agent-contract-v1.md`（原文） |
| `docs/02-architecture/amoo-channel-notes.md` | AMOO 通道能力画像与坑 | `ARCHITECTURE.md` §6.2（要点）+ 原文归档 |
| `docs/02-architecture/amoo-lease-protocol.md` | 同机互斥租约 v1 | `ARCHITECTURE.md` §6.2（四列与 TTL）+ 原文归档 |
| `docs/03-decisions/DECISIONS.md` | 决策与代价 | `DECISIONS.md`（索引+摘要）+ `records/DECISIONS.md`（原文） |
| `docs/04-progress/CHANGELOG.md` | 逐批流水 | `records/CHANGELOG.md`（原文） |
| `docs/04-progress/HANDOFF-2026-11-24.md` | 当前交接点 | `records/HANDOFF-2026-11-24.md`（原文） |
| `docs/05-troubleshooting/TROUBLESHOOTING.md` | 421 条排障案例 | `TROUBLESHOOTING.md`（稳定条目+索引）+ `records/TROUBLESHOOTING.md`（原文） |
| `docs/06-operations/OPERATIONS.md` | 环境、命令、构建、设备、发布 | `OPERATIONS.md` |
| `docs/06-operations/remote-device-playbook.md` | tailnet 远程设备轮 | `OPERATIONS.md` §7 + 原文归档 |
| `docs/07-tasks/ROADMAP-2026-11-13.md` | 待办唯一权威 | `records/ROADMAP-2026-11-13.md`（原文） |
| `docs/07-tasks/*-plan*.md`、`*-roadmap*.md` 等专题计划 | 各专题范围与判据 | `records/` 同名原文（§3 逐份登记） |
| `docs/INDEX.md` | 树内索引 | 本页 |
| `memory/INDEX.md` | 高频上下文与取数法 | 本页 §5；原文 `records/memory/INDEX.md` |
| 根 `README.md` / `README.en.md` | 门面 | 已标准化重写（十节结构 + 双语） |

## 5. 高频上下文与取数命令

**当前阶段（截至 2027-01-02 深夜 · 1.2.33/36 已出包验签并完成真机首屏复测，权威见 release-1.2.33-20270102.md）**：当前 release **1.2.33 / versionCode 36**（`DataInsight-1.2.33.apk` 50,400,498 B / SHA-256 `5a98354f…`；干净包审计 570 条目、sidecar 聚合 `b6be5c47…` current（shell `0f305771…`/415、capability `2e3898ad…`/1、upstream `f726036c…`/163、criteria `de6b4e04…`/394）、SBOM 270、provenance commit `56f4b777…` **signed=true**（Ed25519 key `30df3144…`）、`release-verify ok signed=true`、`slsa-provenance --verify ok`；emu `DataInsight-1.2.33-emu.apk` 56,455,100 B / `91dfffa4…`）。本版携带 **T-UX-FIRST-RECORD-1 修复**（`40cbf973`：分析页数据概况后移 + 导入/粘贴并排，真机 1.2.33 QA 复测首条记录入首屏）、2027-01-02 全天 UX 优化（Android 10 项 + Web 5 项）以及 Q-2 本地简略长文档快路径（pin `a96e2794…`/13 补丁）。本版携带 **Q-2 本地简略长文档快路径**（pin 第 13 枚 `a96e2794…`：`analysis.localBrief=1` 时综述 400 字单发 + 精简 map（≤4 要点）与独立 `textpoints.brief.` 缓存）、DocxImages 解压预算修复、CSV 前导说明修复（P3-ISSUE-1）与 Q-4 本机 4B 定位（离线简略/兜底，复杂推理/表格算术/长文档优先服务商 API 或 Step Studio，不自动切换）；本地全量门禁 301 套/1824 例/0 失败/0 跳过、detekt 0、`:app:lintDebug` 通过（0 error/2 warning）、覆盖率 LINE 81.0%（26084/32189）/BRANCH 63.0%（17258/27374）；`verifyRoborazziQa` 通过；静态 stepx 18/18 + ci-probe 144/144 + parse 44/44 + doc 10/10 + judgment 绿；锚点 1247/1247 + 窄口 7/7；前轮全量 LF/CRLF 双读数各 1231/1231。**2027-01-02 真机复测**：Q-2 同一样本（2.38MB 管廊 DOCX）全链 **16 分 26 秒（≤25 分钟单样本达标）**、0 capped、gate/review 通过、报告 209 字（详见 real-device-20270102.md）；1.2.32/35 QA device-check **119/132（产品红 0，未跑 13 含 4 个 uiautomator 树冻结帧）**，设备已逐字节还原并装回 release 1.2.32；**2027-01-02 晚 UX QA 真机窗口**（含 `84e6a348` UX 改动，详见 real-device-20270102-ux.md）：device-check 干净轮 r3 **123/132（实跑 123 · 未跑 9 · 产品红 0）**，UX 核对 26/31（真实发现 T-UX-FIRST-RECORD-1：PZ261A 首屏仍未露出首条记录；48dp/搜索/概览/用量/无障碍通过），E-3 App 内部分 4/23（WDI 3/3 重导 266×71 + 文字 PDF 1/1），设备清理 32 新增文件后 98/98+9/9 还原并装回 release；1.2.31/34 与 1.2.30/33 保留为回滚候选。**2027-01-02 深夜 1.2.33/36**：修复 T-UX-FIRST-RECORD-1 并真机复测（QA 1.2.33 首屏露出 rollback-probe.txt、还原 98/98+9/9 并装回 release 1.2.33）；E-3 本地导入层 23 份复跑 17 OK（14 文字 PDF + 3 WDI CSV 266×71）+ 6 预期拒绝（4 扫描 PDF + 2 图片）。E-3 App 内余 19 份（先本地/模拟器自动化，真机后补）、E-1/E-2/E-4/E-5 与 P4 Kotlin 2.6（上游 404）仍按用户决策留待后续；当前待办与边界以 current-todos-2026-12-11.md §2.28 为准。

**活跃约束**：`stepx/` 零第三方依赖；`web/` 按 C-007 治理（2026-12-25 用户决定追认 `27e3036` 安全加固并解冻，允许安全/性能/UX 改动但须保持统计口径兼容并跑 Web 测试/类型/构建门禁，见 `docs/ARCHITECTURE.md` §2）；`insight_*` method 名发布后不可改名；凭据零落盘零打印；共享设备按授权与登记簿使用。

**最易踩的坑**：① 端口上留着旧进程，`/health` 回 ok 但验的不是新代码；② CRLF 检出下跨行锚点落空；③ 契约 `default` 不自动落地，消费方各猜一次；④ 判据只验文本属性，不验句子为真。

**硬约定速查**：

| 约定 | 内容 |
|---|---|
| 端口 | 宿主控制台 `http://127.0.0.1:7788/console/`；`STEPX_PORT` 可覆盖 |
| 协议 | STEPX Neo 两段式 `POST /search` → `POST /exec`；HTTP 状态码恒 200 |
| 数据落点 | PC `stepx/.data/datasets/`；安卓 `files/datasets/`（`DatasetSandbox`） |
| 退出码 | 门禁 0 通过 / 1 真红 / 2 不作数；绝对路径参数按各自脚本口径 |
| 编号 | 决策 `D-`、排障 `T-`、约定 `C-`、设备判据 `D-`（台账内），只追加不重排 |
| 文档 | 8 份日常文档 + `THIRD-PARTY.md` + `MIGRATION-2026-12-03.md`（docs 根 10 份）+ `records/` 原文；历史链接不保证可达 |

**数值获取方式（会变化的量一律现取）**：

```bash
# 版本与工作树
git log --oneline -12
git status -sb
# Node 一键门禁（末行给 N/N；退出码 0/1/2）
node stepx/test/gates.js
# 安卓结构探针与文档判据
node android/ci-probe.mjs
node android/doc-criteria.mjs
# 驱动脚本装载解析 / 设备判据台账
node android/parse-check.mjs
node android/judgment-registry.mjs --validate
# 包侧同源
node android/build-fingerprint.mjs --check-build-info <sidecar>
# 设备回归（条数看末行与 [采证分档]）
node android/device-check.mjs --serial <SERIAL>
# 能力条数（宿主 insight_* / 替身 / 插件）
ls stepx/abilities/insight_*.js | wc -l
ls stepx/abilities/_str_agent_dev/*.js | wc -l
# 当前版本号
grep -n "versionName\|versionCode" android/app/build.gradle
# CI 运行（按 head_sha 查；in_progress 不是通过）
curl -H "Authorization: token $GITEA_TOKEN" http://<内网 Gitea 主机>:8888/api/v1/repos/zcx/DataInsight/actions/tasks
```

## 6. 新会话开局三步

1. 读本页（一分钟）。
2. 读 records/HANDOFF-2026-11-24.md 的当前里程碑与最近一次已验证读数。
3. 需要动代码时，先读 [CONTRIBUTING.md](CONTRIBUTING.md) §2–§4 与 [ARCHITECTURE.md](ARCHITECTURE.md) §7–§9。

## 7. 文档纪律与结构变更

- 文档结构判据：`node android/doc-criteria.mjs`（十条文本属性；只验文本属性，不验句子为真）。
- 该判据 **10/10 通过**、`--selftest` **14/14**（2026-12-04 重指到合并后结构：c5 改查 `docs/INDEX.md` 与 `records/INDEX.md` 两份登记面；扫描面下限重定为 12 份 / 80 链接 / 120 标题；4 支自检靶点改打 MIGRATION 与 INDEX 的现行写法）。判据未放宽：登记缺席仍逐份报红，注入必红 / 还原复绿 / 哈希一致全过；`node stepx/test/gates.js` **17/17**。CRLF 归一化在读取处生效（整树 CRLF 工作树可复跑）。详见 [MIGRATION-2026-12-03.md](MIGRATION-2026-12-03.md) §5。
- 本包把旧 `docs/` 树（23 份 Markdown + 2 份 XML 证据）合并/迁移为 8 份日常文档 + `THIRD-PARTY.md` + `records/` 原文；合并记录见 [MIGRATION-2026-12-03.md](MIGRATION-2026-12-03.md)。
- 旧目录整体归档在 `records/archive-2026-12-03-doc-restructure/`，按目录级豁免处理：不按现状读、历史链接不保证可达、不参与日常复核。
- 本页是唯一新增文档的登记处；新增前先问「是否已有同主题权威件、能否并入现有件」。
