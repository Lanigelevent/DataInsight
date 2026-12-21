# MIGRATION · DataInsight 文档合并记录（2026-12-03）

> **文件性质**：本次合并时点记录（非现行权威）；现行结构以 `docs/INDEX.md` 为准；后续已追加 `THIRD-PARTY.md` 与 `records/` 双件（开发日志/待办）。

> **元信息（手册 §6.1 八字段；一次性合并记录）**
> **创建日期**：2026-12-03
> **当前状态**：已归档（合并记录，不参与日常复核）
> **权威范围**：本轮合并的策略、文件级映射、去重项、待确认项、验证结果与回滚方式
> **不是权威**：当前文档事实（`README.md` 与 `docs/` 是日常权威）；记录原文（`records/`）
> **所有者**：宿主工程维护会话（单人项目 · 角色名）
> **复核期限**：不适用（一次性合并记录，豁免复核）
> **主导模式**：记录
> **上次复核**：2026-12-03

## 目录

- [1. 合并策略与数量变化](#1-合并策略与数量变化)
- [2. 文件级映射](#2-文件级映射)
- [3. 删除的重复内容](#3-删除的重复内容)
- [4. 待确认项](#4-待确认项)
- [5. 验证结果](#5-验证结果)
- [6. 回滚方式](#6-回滚方式)

## 1. 合并策略与数量变化

- **说明性文档**（概述 / 架构 / 决策论证 / 运维 / 使用 / 测试 / 协作 / 排障）合并重写为 8 份日常文档：INDEX、ARCHITECTURE、DECISIONS、OPERATIONS、USAGE、TESTING、CONTRIBUTING、TROUBLESHOOTING；根 `README.md` / `README.en.md` 按已标准化版本重写链接。
- **追加型记录**（CHANGELOG / DECISIONS 原文 / TROUBLESHOOTING 原文 / ROADMAP / HANDOFF / 专题计划 / 授权包 / evidence / memory 原文）**原文复制**到 `records/`，不改写、不摘要替换正文。
- **组件契约**（`stepx/README.md`、`android/emulator/README.md`、`web/README.md`、`stepx/contract/README.md`、`stepx/abilities/README.md`）保留原位，只在 `docs/INDEX.md` 登记。
- **旧 docs 整树**（23 份 Markdown + 2 份 XML 证据）移入 `records/archive-2026-12-03-doc-restructure/`，附归档说明与目录级豁免声明。
- **数量变化**：旧 `docs/` 23 份 Markdown + 2 份 XML → 日常 8 份文档 + 1 份 MIGRATION（本文件）+ 2 份双语 README；旧树 0 份留在 `docs/` 原位。
- **纪律**：先复制记录原文到 `records/`，再搬旧 docs 进归档，最后写新文档；未物理删除任何原文件。

## 2. 文件级映射

| 原文件（`docs/` 内，现于归档） | 新位置 | 处理 |
|---|---|---|
| `INDEX.md` | `docs/INDEX.md` | 重写为唯一导航 + 取代关系 + 高频上下文与取数命令 |
| `01-overview/README.md` | `docs/ARCHITECTURE.md` §1–§3；状态摘要入 `docs/INDEX.md` §5 | 合并；去掉 D 编号与类入口导航，保留定位、边界、术语、用户角色。§6–§9（当前状态摘要、行业对标、三视角审查）是 2026-10-28 的历史审查快照，未重抄，原文留归档；仍开放的差距以 `records/ROADMAP-2026-11-13.md` 为准 |
| `02-architecture/SYSTEM.md` | `docs/ARCHITECTURE.md` §4–§10 | 合并；组件表、数据流、通道、约束、局限全文要点保留 |
| `02-architecture/agent-contract-v1.md` | `docs/ARCHITECTURE.md` §6.1（要点）；原文留归档 | 合并要点（端口、报告映射、三轴、slug、溯源档位、14 条处置） |
| `02-architecture/amoo-channel-notes.md` | `docs/ARCHITECTURE.md` §6.2（要点）；原文留归档 | 合并要点（通道画像、常量、错误码、限制） |
| `02-architecture/amoo-lease-protocol.md` | `docs/ARCHITECTURE.md` §6.2（要点）；原文留归档 | 合并要点（四列、TTL 180s、平局规则、兜底三条） |
| `03-decisions/DECISIONS.md` | `docs/DECISIONS.md`（67 条索引 + 关键摘要）；`records/DECISIONS.md`（原文） | 索引由原文标题现生成；摘要保留背景/决定/代价 |
| `04-progress/CHANGELOG.md` | `records/CHANGELOG.md` | 原文复制 |
| `06-operations/release-notes-1.2.0.md`（合并当日新增） | `records/release-notes-1.2.0.md` | 原文复制；1.2.0 侧载交付记录，属追加型 |
| `04-progress/HANDOFF-2026-11-24.md` | `records/HANDOFF-2026-11-24.md` | 原文复制 |
| `05-troubleshooting/TROUBLESHOOTING.md` | `docs/TROUBLESHOOTING.md`（13 条稳定条目 + 分类索引）；`records/TROUBLESHOOTING.md`（421 条原文） | 索引 + 摘要；原文不改 |
| `06-operations/OPERATIONS.md` | `docs/OPERATIONS.md` | 合并；环境、命令与风险、环境变量、CI、禁令保留 |
| `06-operations/remote-device-playbook.md` | `docs/OPERATIONS.md` §8（要点）；原文留归档 | 合并要点（拓扑、前置、身份闸、收场） |
| `07-tasks/ROADMAP-2026-11-13.md` | `records/ROADMAP-2026-11-13.md` | 原文复制（待办唯一权威） |
| `07-tasks/execution-manual-2026-11-21.md` | `records/execution-manual-2026-11-21.md` | 原文复制 |
| `07-tasks/upgrade-plan-2026-11-21.md` | `records/upgrade-plan-2026-11-21.md` | 原文复制 |
| `07-tasks/maeve-upgrade-roadmap-2026-11-28.md` | `records/maeve-upgrade-roadmap-2026-11-28.md` | 原文复制 |
| `07-tasks/text-analysis-plan-2026-11-19.md` | `records/text-analysis-plan-2026-11-19.md` | 原文复制 |
| `07-tasks/perf-baseline-2026-11-18.md` | `records/perf-baseline-2026-11-18.md` | 原文复制 |
| `07-tasks/a11y-walkthrough-2026-11-22.md` | `records/a11y-walkthrough-2026-11-22.md` | 原文复制 |
| `07-tasks/semantic-layer-spec-2026-11-23.md` | `records/semantic-layer-spec-2026-11-23.md` | 原文复制 |
| `07-tasks/on-device-llm-selection-2026-11-23.md` | `records/on-device-llm-selection-2026-11-23.md` | 原文复制 |
| `07-tasks/image-web-import-scope-2026-11-23.md` | `records/image-web-import-scope-2026-11-23.md` | 原文复制 |
| `07-tasks/open-source-tracking.md` | `records/open-source-tracking.md` | 原文复制 |
| `07-tasks/authorization-pack-2026-11-29.md` | `records/authorization-pack-2026-11-29.md` | 原文复制 |
| `evidence/ui-audit-2026-11-05/*.xml` | `records/evidence/ui-audit-2026-11-05/` | 原文复制 |
| `memory/INDEX.md`（仓根） | `docs/INDEX.md` §5；原文 `records/memory/INDEX.md`；`memory/INDEX.md` 改为薄指针 | 合并 + 兼容入口 |
| `memory/M3-conventions.md`（仓根） | 保留原位 | 工程约定唯一权威，不合并正文 |
| 根 `README.md` / `README.en.md` | 同名重写 | 已标准化十节版 + 链接重写 + 双语互链 + 元信息块 |

## 3. 删除的重复内容

以下重复只删「日常阅读面」的副本，原文均可在 `records/` 或归档中找到：

1. **各文档 8 行元信息块**：合并后每份日常文档保留一块（供 `doc-criteria` 判据），但所有者、复核规则、豁免由 `docs/INDEX.md` §2/§7 统一声明，不再逐份写长说明。
2. **类入口导航**：旧 `docs/INDEX.md`、`01-overview/README.md` §5 文档导航、`memory/INDEX.md` §二 文档指针三处重复 → 收敛为 `docs/INDEX.md` §1–§2。
3. **当前状态摘要**：`01-overview/README.md` §6、`memory/INDEX.md` §一、HANDOFF 第一章三处重复 → `docs/INDEX.md` §5 只留一段并指向 `records/` 原文。
4. **架构描述**：README「项目简介」、`01-overview` §1、`SYSTEM.md` §1 三处重复 → `ARCHITECTURE.md` §1/§3 为正文，README 只留摘要。
5. **命令清单**：README「测试」表、`OPERATIONS.md` §2.1、`memory/INDEX.md` §五 三处重复 → `OPERATIONS.md` §2 为命令权威，`TESTING.md` 只讲分层与判据，README 只留一行。
6. **门禁道数与条数快照**：`00` 处的「十六道 / 十二项 / 45 facet / 463 变异」等历史快照不再进日常文档，统一改为「现取末行」。
7. **AMOO 协议细节**：`agent-contract-v1.md` §7 ⑨ 与 `amoo-lease-protocol.md` 重复 → `ARCHITECTURE.md` §6.2 一处要点，原文各留归档。
8. **致谢/相关文档表**：各文档末尾的「相关文档」表 → 由 `docs/INDEX.md` §2 统一承担。
9. **README 旧版大量细节**（本地路径、旧能力表、长目录树）→ 由 README 十节摘要 + `docs/USAGE.md` / `OPERATIONS.md` 承担；旧版全文在归档。

## 4. 待确认项

> ⚠ 待确认：以下各条两处说法不一致或来源不在本工作树。合并时未擅自选边，正文按注明的口径写，核实后回改。

1. **许可证状态**。说法 A：已标准化 README 写「私有仓；Apache-2.0（2026-12-03 统一授权裁定，LICENSE 文件随交付同步）」，徽章亦为 Apache-2.0（来源：`output/DataInsight/README.md`）。说法 B：旧根 README 写「私有仓，专有软件，未开放任何使用、修改或分发授权（无 LICENSE 文件）」（来源：归档 `README.md`）。本工作树根目录**没有 `LICENSE` 文件**（2026-12-03 现读 `ls LICENSE` 无此文件）。影响：README「许可证」节与徽章按说法 A 写；若交付不随附 LICENSE 全文，需改回「未声明」。核实：确认统一授权裁定文件与 LICENSE 是否随交付包放置。**2026-12-04 已解决**：按《许可证同步操作卡》补 `LICENSE`（Apache-2.0 全文，201 行）并同步 `web/package.json` 的 `license` 字段；README 两版措辞同步为「已放置」。
2. **安卓工具链版本**。说法 A：归档 `SYSTEM.md` §5 写「Gradle 8.10.2 + AGP 8.7.2 + Kotlin 2.0.21 + Compose BOM」。说法 B：`memory/INDEX.md`（原文）与 README 徽章写「Gradle 9.8.1 + AGP 9.4.1 + Kotlin 2.5.0 + Compose BOM 2026.11.01」。权威现读：`android/gradle/libs.versions.toml` 为 agp 9.4.1 / kotlin 2.5.0 / composeBom 2026.11.01；`android/app/build.gradle` versionName 1.2.0 / versionCode 3。影响：新 `ARCHITECTURE.md` §7 按说法 B 写；归档 SYSTEM 的旧版本串已陈旧。核实：确认 Gradle wrapper 版本（本树无 `gradle-wrapper.properties`）。
3. **`gates.js` 门禁道数**。说法 A：归档 `OPERATIONS.md` §3 命令表写「一键闸门（现十二项）」。说法 B：同文 §2.1/§3.1.1 写「十七道」，`stepx/test/gates.js` 现读 17 个 `run(` 调用。影响：新 `OPERATIONS.md` / `TESTING.md` 按 17 写；归档 §3 行为历史快照。核实：以 `gates.js` 代码与末行 `N/N` 为准。
4. **`di-gate.cmd` 步序**。说法 A：归档 `OPERATIONS.md` §3.1.1 写「装载解析 → payload 标记核对 → detekt → JVM → assembleDebug → 真机回归」。说法 B：同文 §3 命令表与 README 写「装载解析 → 文档判据 → detekt/lint → JVM → 构建 → 真机回归」，并注明批 CU 已退役 payload 标记核对。影响：新文档按说法 B 写。核实：`android/di-gate.cmd` 实际步序。
5. **`insight_*` 条数**。说法 A：`memory/M3-conventions.md` C-008 写「宿主 12 条」。说法 B：2026-12-03 现读 `ls stepx/abilities/insight_*.js | wc -l` = 14；归档 `SYSTEM.md` 亦写 2026-11-12 为 14 份。影响：新 `USAGE.md` 按 14 列清单，`CONTRIBUTING.md` 索引照录 C-008 原文（未改约定）。核实：确认 C-008 是否应更新条数或改为「条数现取」。
6. **归档纪律与 M3-C-003 冲突**。说法 A：M3-C-003「过期、重复、无效文档直接删除，不建立归档」。说法 B：维护手册 §8.2「归档非删除」，本轮据此把旧 docs 整树移入 `records/archive-2026-12-03-doc-restructure/`。影响：本轮按手册归档；与项目既有约定相反。核实：由所有者拍板后续口径（保留归档或按 C-003 删除）。
7. **文档数量口径**。说法 A：`records/HANDOFF-2026-11-24.md` 写「文档已收束为 26 份单一权威」。说法 B：本轮合并后日常 8 份 + MIGRATION + 2 份 README；旧树 23 份 Markdown（现读归档计数）。影响：HANDOFF 的 26 是历史快照，不回改；新文档不写总量。核实：确认「26」的分母（是否含 memory 与 README）。
8. **绝对路径与 C-013**。说法 A：M3-C-013 禁止文档写死机器绝对路径。说法 B：归档 `OPERATIONS.md` 与 `android/emulator/README.md` 仍含 `<本机用户目录>\…` 本机路径；`android/di-gate.cmd` 顶部三行写死本机。影响：新文档一律用「取用方式」（`ANDROID_TOOLCHAIN` / `$HOME/toolchain`），组件契约原文未改。核实：组件契约与脚本是否应改占位符。
9. **报告历史上限**。说法 A：归档 `SYSTEM.md` §8 写「报告历史最近 20 份」。说法 B：`DECISIONS.md` D-067 写「取消硬上限：20 份只提醒、不淘汰」。影响：新 `USAGE.md` 按说法 B 写。核实：`platform/ReportArchive.kt` 现行为。
10. **快照类读数**。`ci-probe` 的 45/463/230（2026-11-04）与 HANDOFF 的 108/1022（当前树）是不同批次读数；本轮不抄任何一方，统一改为「末行现取」。核实：以当场命令为准。
11. **M3 约定首行指针过期**。`memory/M3-conventions.md` 开头仍写「编号速查在 `memory/INDEX.md` 第四节与 `docs/08-memory/INDEX.md`」；合并后 `memory/INDEX.md` 已是薄指针、`docs/08-memory/` 不存在（来源：`memory/M3-conventions.md` 第 15 行）。影响：只是行内代码指引，不影响判据；约定原文属唯一权威，本轮未改。核实：是否把指针改为 `docs/INDEX.md` §5 与 `docs/CONTRIBUTING.md` §2。

## 5. 验证结果

### 5.1 结构

- 8 份日常文档 + MIGRATION + `records/INDEX.md` + 双语 README 均 H1 唯一、无跳级；`doc-criteria c9` 通过（**116 个标题**，现取）。
- 每份日常文档有 8 字段元信息块：`doc-criteria c6` **12 份全部齐全**；`c7` 复核期限格式合法。
- 表格形状：`doc-criteria c4` **41 张表**逐行列数与表头一致。
- 目录与锚点：`c1`（射程 1 份：本 MIGRATION）与 `c2`（6 个锚点）通过。
- `doc-criteria` 整体：**9/10 条通过，c5 记 NOT_RUN**；退出码 1。扫描面下限仍红（文档数 **12 < 25**、标题数 **116 < 200**），c5 因合并后不再有 `NN-` 编号类目录而无对象；二者均属合并导致的**判据锚点过期**（手册 §7.1 要求结构变更后重指），未放宽任何判据。

### 5.2 链接

- 日常文档（`README.md`、`README.en.md`、`docs/*.md`、`memory/`）：`doc-criteria c3` 判 **113 条相对链接全部可达**；`c8` 123 条链接文字无泛化词。
- `records/` 历史链接按目录级豁免：已在 `records/INDEX.md` 顶部声明「历史链接基于旧结构，不保证可达」。
- 双语互链存在：`README.md` ↔ `README.en.md`；两版 H2 均为 10 节且顺序一致（合并时逐节核对）。
- 指向 `docs/03-decisions/DECISIONS.md`、`docs/06-operations/OPERATIONS.md`、`docs/05-troubleshooting/TROUBLESHOOTING.md`、`docs/01-overview/README.md`、`docs/07-tasks/ROADMAP-2026-11-13.md`、`memory/INDEX.md` 的旧链接已全部重写为 `docs/…` 或 `records/…`。

### 5.3 事实抽检（≥5 处）

| # | 抽检项 | 文档写法 | 源码/现读 |
|---|---|---|---|
| 1 | 契约闸门道数 | 「十七道」 | `stepx/test/gates.js` 17 个 `run(`；末行 `17/17` |
| 2 | 协议错误码 | 8 值表 | `stepx/lib/error-code.js` 的 `ERROR_CODES` 8 键 |
| 3 | 导入上限 | 10000 行 / 25MB / 512 列 | `stepx/abilities/insight_import_file.js`（`MAX_FILE_BYTES` / 行数上限） |
| 4 | 导出清理 | 保留 40 份、超 24 小时删 | `stepx/abilities/insight_export_file.js` 的 `KEEP_FILES=40`、`CORRUPT_AGE_MS=24h` |
| 5 | 模拟器 TTL | 租约 180s | `android/app/src/main/java/zcx/datainsight/platform/amoo/AmooLease.kt` 的 `TTL_MS = 180_000L` |
| 6 | PDF 页上限 | 200 页 | `android/app/src/main/java/zcx/datainsight/platform/ReportPdfLayout.kt` 的 `MaxPages = 200` |
| 7 | 版本号 | 1.2.0 / versionCode 3 | `android/app/build.gradle` |
| 8 | 能力条数 | 14 条 `insight_*` | `ls stepx/abilities/insight_*.js` 现读 14 |

### 5.4 门禁

- `node stepx/test/gates.js`（只读、未改代码）：**16/17 通过，1 道真红**，退出码 1。
- 红项：`persist-check.js`（71 项通过 / 1 项失败，末行 `== 结果：持久化门禁 71 项通过 / 1 项失败 ✘ ==`）。失败断言：`"描述当前状态"的 6 个表面全在场`，缺席 `docs/02-architecture/SYSTEM.md`、`docs/06-operations/OPERATIONS.md`（`stepx/test/persist-check.js:251-267` 的 `currentSurfaces` 仍锚定旧路径）。
- 归因：**文档结构判据的锚点过期**，不是代码或合并内容错误——两份旧文档已按合并方案移入归档，正文分别并入 `docs/ARCHITECTURE.md` 与 `docs/OPERATIONS.md`。按「不放宽判据」的要求，本轮**未修改 `persist-check.js`、未保留旧路径桩**；修复方式是后续把该断言的两个路径重指到 `docs/ARCHITECTURE.md` / `docs/OPERATIONS.md`（属代码改动，需另行授权）。
- **2026-12-03 合入 master 后复验**：`persist-check.js` 的两处路径已随 `a41ce45` 重指为 `docs/ARCHITECTURE.md` / `docs/OPERATIONS.md`，`node stepx/test/gates.js` 现读 **17/17**（上方 16/17 是重指前的中途读数）。`doc-criteria` 在合入时把 CRLF 归一化接进读取处（整树 CRLF 工作树下标题/元信息不再整体落空，判据未放宽）；c5、扫描面下限与 §5.5 的 4 支 selftest 旧靶点仍是已登记的锚点过期。**2026-12-04 重指完成**：c5 改查 `docs/INDEX.md` 与 `records/INDEX.md` 登记面，扫描面下限按新结构重定为 12/80/120，4 支自检靶点改打 MIGRATION/INDEX 现行写法；`doc-criteria` **10/10**、`--selftest` **14/14**、`gates.js` **17/17**。
- `doc-criteria` 的失败项（c5 NOT_RUN 与扫描面下限）同样属判据锚点过期，已如实登记在 §5.1 与 `docs/INDEX.md` §7，未绕过、未放宽。

### 5.5 未验项

- 真机 / 模拟器 / 真模型 / CI 结论未在本轮执行（无授权）；相关数字一律给现取命令。
- `records/` 内全部原文的历史链接未逐条核验（豁免声明已给出）。
- `android/emulator/README.md`、`stepx/README.md` 等组件契约未重写，仅登记。
- `node android/doc-criteria.mjs --selftest` 未跑：静态检查显示其注入靶有 4 支锚定合并前的写法（c1/c2 打 `README.md` 的目录项与锚点链接；c6/c7 打 `docs/INDEX.md` 的 `所有者：` / `复核期限：` 顶格行），这些写法在合并后的 README/INDEX 中已不存在，预计注入不改变原文而判 FAIL。修复方式是重指靶点（属代码改动），本轮未跑也未放宽。**2026-12-04 已重指并跑通 14/14**（c1/c2 改打 MIGRATION 的目录与锚点；c6/c7 改打 INDEX 元信息块的引用块写法；c5 改在 `docs/` 根放未登记探针件）。

## 6. 回滚方式

- 本轮在独立工作树执行，**未提交、未推送、未改代码**；回滚 = 丢弃工作树或整树还原。
- 文件级还原：把 `records/archive-2026-12-03-doc-restructure/` 内各文件按 `docs/` 原路径拷回（归档内保留完整原树），删除新增的 `docs/*.md`、`records/` 与 `README.en.md`，并把 `memory/INDEX.md` 从 `records/memory/INDEX.md` 复原。
- 原件未删除：旧 docs 全树、`memory/INDEX.md` 原文均在归档/`records/`；`memory/M3-conventions.md` 从未移动。
- 恢复后重跑 `node android/doc-criteria.mjs` 与 `node stepx/test/gates.js` 核对。