# DataInsight 架构说明

> **元信息（手册 §6.1 八字段；本包合并版）**
> **创建日期**：2026-10-25（本版重整：2026-12-03）
> **当前状态**：维护中
> **权威范围**：定位、术语、分层与组件职责、数据流与控制流、跨仓协议要点、外部依赖、部署拓扑、硬约束、已知架构局限
> **不是权威**：参数默认值与实现细节（源码是唯一权威）、决策论证（`DECISIONS.md` 与 `records/DECISIONS.md`）、待办（`records/ROADMAP-2026-11-13.md`）、会变的计数与版本（按 `docs/INDEX.md` §5 现取）
> **所有者**：宿主工程维护会话（单人项目 · 角色名）
> **复核期限**：2026-12-31（常用层 30 天 / 专题层 90 天）
> **主导模式**：解释
> **上次复核**：2026-12-29（升级方案文档校正）

## 1. 定位与边界

DataInsight 是一个**宿主（host）工程**：提供可扩展的数据分析能力平台，采用「万物皆插件」架构——宿主只提供运行时与契约，能力既可自带（参考实现），也可由外部插件（`str-agent`）即插即用接入。前身是单体项目 `shudu`（产品代号「数读」），现拆为两个独立仓：

- **DataInsight（本仓）**：宿主工程 + Web 参考实现（2026-12-25 按 C-007 解冻治理）+ stepx 契约/运行时测试环境 + 安卓原生客户端。
- **str-agent**：独立插件仓（JVM 插件库 + 无头 MCP 桥进程，见 D-009），本仓不修改它。

**适用**：宿主↔插件契约定义、校验、注册/分发；宿主自带 `insight_*` 能力开发；插件接入模型验证与端到端自检；安卓端分析产品形态。

**不适用 / 禁止**：破坏 `web/` 统计口径/纯函数契约（2026-12-25 起 `web/` 已按 C-007 解冻，修改须带测试与构建门禁）；在 `stepx/` 引入第三方 npm 依赖（M3-C-006）；直接改动 `str-agent` 仓（D-001）；未经单独授权 `git push`（M3-C-009）；把模拟器当生产器件、把规则替身称为模型推理。

**主要读者**：宿主开发者（维护 stepx 运行时、契约与自带能力）；插件开发者（实现 manifest + 能力接入）；接手的新会话（仅靠文档与记忆重建上下文）。

## 2. 术语表

| 术语 | 含义 |
|---|---|
| 宿主（host） | DataInsight 本身，提供插件运行时与契约，不含业务实现细节 |
| 插件（plugin） | 按 plugin-manifest 注册的外部能力包，如 `str-agent` |
| 能力（ability） | 单个可调用功能单元，method 名唯一，如 `insight_import_table` |
| 契约（contract） | 宿主↔插件的能力声明与插件清单 schema，机器可校验 |
| STEPX Neo | 线协议：两段式 `POST /search → /exec`，信封 `{ok,result}` / `{ok:false,error}`，HTTP 状态码恒 200 |
| `web/` 治理（2026-12-25 解冻） | 原 shudu 目录，`web/src/shared/lib` 仍是统计口径事实源。**2026-12-25 用户决定**：追认 `27e3036` 安全加固并解除字节级冻结，允许安全/性能/UX 改动；须保持统计口径/纯函数契约兼容，并跑 `cd web && node tests/run.mjs`、`tsc --noEmit`、`node scripts/build.mjs --client` |
| 生产态登记 | 把插件 id 写入宿主权威登记源（仓库根 `DataInsight.capability.json` 的 `includes.plugins` 槽位，D-007） |
| 插件通道 | `local`（进程内）/ `http`（STEPX 两段式）/ `mcp`（stdio 或 http 两种接线，D-008/D-009） |
| 规则替身 | 按声明挑能力、自己填参的确定性实现，**不调模型、不假装是模型**（D-035） |
| 智能体档案 | 插件清单 `agents[]` 声明的 `id/name/tools/systemPrompt/maxSteps/reportMethod/followupMethod` 等，客户端只读声明 |
| 事实账本 | 安卓进程内由各能力返回汇总出的可溯源事实集合，报告要点与质量从它派生 |

## 3. 系统总体分层

```text
DataInsight（宿主仓）
├─ DataInsight.capability.json   生产态插件登记权威源（includes.plugins 槽位）
├─ web/                          参考实现与统计口径事实源（原 shudu；2026-12-25 按 C-007 解冻，改动须带测试/构建门禁）
├─ stepx/                        可开发区：Node 零依赖能力服务器与契约测试环境
│   ├─ server.js                 127.0.0.1:7788，STEPX Neo 协议；同源提供 /console/
│   ├─ host/                     HostRegistry：插件注册、跨插件分发、智能体档案、窄口 ctx
│   ├─ abilities/                insight_* 产品能力 + _str_agent_dev 规则替身 + examples 夹具
│   ├─ contract/                 ability.schema.json / plugin-manifest.schema.json / validate.js
│   ├─ lib/                      统计实现（entry.ts→esbuild）、agent-runtime、prompt-*、security 等
│   ├─ prompts/                  版本化提示词资产 stragent-report.prompty
│   ├─ knowledge/                领域知识包（PC 侧门禁夹具，不随包发货）
│   ├─ console/                  零依赖控制台（声明驱动表单、形状驱动图表/表格）
│   └─ test/                     十八道自足门禁（gates.js 聚合）
├─ android/                      Gradle + Compose 原生客户端、模拟器、设备工具链
├─ docs/ · records/ · memory/    文档、记录、长期记忆
└─ .gitea/workflows/gates.yml    Gitea Actions CI
```

## 4. 组件职责与边界

| 模块 | 职责 | 边界 / 禁区 |
|---|---|---|
| `web/` | Web 参考实现与统计口径事实源 | 按 C-007 解冻治理：可改安全/性能/UX，须保统计口径/纯函数契约兼容并跑 Web 测试/类型/构建；`capability.json` 形状只读不写入 |
| `stepx/server.js` | 单机能力 HTTP 服务；`execAny`/`describeAny` 把宿主与插件能力并成一个能力面 | 不引第三方依赖；能力互相调用最多 4 层（`MAX_CALL_DEPTH`），成环给明确失败 |
| `stepx/host/registry.js` | `HostRegistry`：注册插件、按 manifest 跨插件 search/exec、交出 `agents[]` 档案、装配窄口 `ctx`（`call`/`describe`/`agents`/`transport`） | 只读能力登记文件不写；零依赖；不给插件任何宿主内部对象 |
| `stepx/abilities/insight_*` | 产品能力，复用 `lib/` 真实统计；每条自报 `displayName` 与 `surface`（catalog/builtin/agent） | 发布后 method 名不可改名（M3-C-008）；中文名必须写进 `keywords` 并可被 `/search` 命中 |
| `stepx/abilities/_str_agent_dev/` | 4 条数据契约委托 + 2 条 agent 工具（`stragent_generate_report`/`stragent_ask_followup`）的规则替身 | `_` 前缀不参与产品能力扫描，仅供端到端验证 |
| `stepx/abilities/examples/` | demo_*/yourmodule_* 协议夹具 | 不计入产品能力口径 |
| `stepx/contract/` | 契约 schema + 手写零依赖校验器 | 不得引入 ajv 等第三方库 |
| `stepx/lib/agent-runtime.js` | 规则式智能体运行时：按档案工具面自己挑能力、填参、汇总中文报告；追问复用上一轮（进程内 `ANALYSIS_CACHE`，键 `datasetId::agentId`） | 纯逻辑零 I/O；能力调用靠注入 `call`，提示词靠注入 `promptAsset`；只填 schema 声明过的参数 |
| `stepx/lib/prompt-template.js` | 提示词严格子集解析与渲染：平铺 frontmatter、只认 `{{name}}`、单趟替换、`tagJson` 转义 | 零依赖、不执行模板表达式；不实现 Jinja/Handlebars/`${file:...}` |
| `stepx/lib/prompt-spec.js` | 提示词资产唯一 IO 点：固定读 `prompts/stragent-report.prompty`，交 `{id,version,format,template,sha256}` | 不接受路径参数、不读环境变量（多一个加载入口就是多一个 RCE/任意读入口） |
| `stepx/lib/knowledge-pack.js` | 领域知识包装载与选择：随包 + 用户目录，按行业/报告种类/列名挑本轮可用项 | 装载宽容、选择点名；正文逐行转义；上限写死（单包 2400 字 / 一轮 3 份 / 注入 1500 字），超限进 `rejected` |
| `stepx/lib/agent-loop.js` | 模型驱动执行体：一轮一个 JSON 动作、工具白名单、`finish` 收口、修复 ≤2、步数预算、可取消、工具结果 6000 字截断、逐数溯源审计 | 只在模型后端已开且已登录时接管；否则回落规则替身并回带 `engine.fallbackReason`，不静默降级 |
| `stepx/lib/model-studio.js` | Studio 模型通道：手写最小 WS 客户端、会话/项目幂等、增量发送 | Node 内置 WebSocket 发不出 `Cookie` 头（T-057），故自实现帧；401 → `model_unavailable`，错误串不含 cookie |
| `stepx/lib/model-usage.js` | 模型用量台账：按天 `model-usage-<日期>.jsonl`，字段 `channel/provider/model/ok/code/tokens/ms/ttft` | 不读 Key、不记正文；`null`（没报）与 `0`（真花 0）分开；留 14 天只剪自己前缀 |
| `stepx/lib/host-security.js` | 回环鉴权：Bearer + `X-Ts`/`X-Nonce`/`X-Sig`（HMAC-SHA256 over `ts\nnonce\nrawBody`）+ ±60s 窗口 + nonce 一次；POST 边界校验 Host 回环 / Origin 同源 / `application/json` | 缺省与非法 `STEPX_HOST_TOKEN` 均按 `sign`（仅显式 `off` 关闭）；比较走 `crypto.timingSafeEqual`；rawBody 在 JSON.parse 之前取 |
| `stepx/lib/host-audit.js` | 不记请求体的调用审计：`{ts,method,ok,code,ms,peer}` 逐行落盘 | 审计不记 body 是硬约束（签名材料就在 body 里）；拒绝也记 |
| `stepx/lib/diagnostics.js` | `/health` 指标块 + 七项白名单诊断包，先脱敏后落盘 | 白名单在前、黑名单只作脱敏输入；最多留 10 份 |
| `stepx/lib/runtime-shared.js` | `typeOf`/`validateParams`/`confirmGate`/`publicShape` 等共用判定 | `publicShape` 是能力对外形状唯一权威，默认值必须在出口落地（D-036） |
| `stepx/lib/error-code.js` | 协议级 `error.code` 注册表（8 值） | 新增 code 必须同批改 `contract/README.md` §3；真身/替身同码 |
| `stepx/lib/mcp-client.js` | MCP Streamable HTTP（JSON-RPC 2.0）零依赖客户端：`tools/list` + `tools/call` | token 只从环境变量读；协议形状以插件仓 `McpBridge.kt` 为准 |

### 4.1 P2 分层边界（2026-12-10 · P2.1）

> 目标：把 `AppViewModel` 的编排职责与存储实现分开；`domain` 纯 Kotlin，`data` 只做委托，`ui` 只做渲染。既有 `platform/dataset`、`agent`、`session` 等实现层保持原位（C-C：不搬走被钉文件）。

**包布局**（新增在 `platform/` 之下：C-B 要求新代码落在 detekt 零容忍范围）：

```text
zcx/datainsight/platform/
├── domain/
│   ├── model/        实体与值对象（纯 data class，零 Android、零 IO）
│   ├── repository/   Repository 接口（不泄漏 IO 细节）
│   └── usecase/      UseCase（数据集 / 访问鉴权 / 导出 / 模型通道 / 分析运行）
├── data/             Repository 实现（只委托 DatasetSandbox / FilePrefsStore / CredentialStore / ReportArchive / SessionStore）
├── dataset/ agent/ session/ ...   既有实现层保持原位
zcx/datainsight/ui/  Compose（保持原位）
zcx/datainsight/AppViewModel*.kt   编排层，文件保留
```

**依赖方向**：`ui` → `AppViewModel`（编排）→ `domain.usecase` → `domain.repository` ← `data` → 既有 `platform/*` 实现。`domain` 不依赖 `data`、`ui`、Android；`data` 不改既有实现本体，只做适配与委托。

**硬规则**：

1. `domain` 零 Android（`android.*`/`androidx.*`）、零 IO（`java.io`/`java.nio`/文件/网络）；只放纯数据与纯函数/接口。
2. `data` 不复制逻辑，不建第二套存储；凭据值仍只走 `CredentialStore`，`domain` 只带状态与元数据。
3. 既有文件路径不动（C-C）；新增只加包与文件。
4. detekt 扫描面已含 `platform/`（C-B），新包自动受 `maxIssues: 0` 约束；UI 层扩面见 §3 表。
5. 每域一个 UseCase，先写 Characterization Test 再搬逻辑；判据红默认是重构缺陷，不改判据迁就（P2.5）。

**P2.1 对账记录（2026-12-10 实测）**：

| 判据 | 结果 | 命令 |
|---|---|---|
| 齐备性（C-C） | 121/121 正向通过；未移动任何既有路径；空包探针为临时文件，验证后删除 | `node android/ci-probe.mjs --no-mutations` |
| detekt 范围（C-B） | 新包内探针文件被扫到；首轮抓到「文件名单一顶层声明 / 末尾换行」两条，修正后 `maxIssues: 0` 绿 | `gradle -p android :app:detekt --no-daemon` |
| vendor | 121/121 内含 vendor 判据；无新增 vendor 件 | 同上 |
| 设备判据台账 | 175 条登记 / 期望集 132 / 历史 107 条全部追回 | `node android/judgment-registry.mjs --validate` |

**P2.5 分域顺序**：数据集 → 访问鉴权 → 导出 → 模型通道 → 分析运行。

### 4.2 P2.6 续点：分析运行协调器与域控制器（已执行；≤800 待 P2.8 装配收口）

> 现状（2026-12-29 晚 G-4/清理后 `wc -l` 现读）：`AppViewModel.kt` 754 行（自 4,573；未用 import 清理后首次达到 ≤800 目标）；`AppUiState.kt` 1,069 行；`AnalysisRunCoordinator.kt` 931 行。已抽出的协作件：
> `AnalysisRunPort`（核心调用）、`ReportPublisher`（发布序列）、`SessionRecorder`（会话补记）、`AnalysisRequestFactory`（请求构建）、
> `AnalysisRunCoordinator`（分析/追问状态机）与 11 个域控制器 + UsageUiState（`presentation/`，合计 5,142 行）：
> Access 708 / Action 628 / Archives 308 / Dataset 856 / Export 496 / LocalModel 240 / Ocr 305 /
> RunSupport 141 / Selection 296 / Studio 369 / Text 785 / UsageUiState 10。
> 11 个控制器现均有 FakeHost 直测（2026-12-29 晚补齐 Access/Archives/Dataset/Export/LocalModel/RunSupport/Selection/Studio 8 套，与既有 Action/Ocr/Text 共 11 套控制器测试）。

**当前 Host 接口面**（各控制器 `Host`，由 `AppViewModel` 实现）：`AnalysisRunCoordinator.Host`（state/scope/runIdentity/activeClient/runPort/reportPublisher/agentDir + 运行与追问动作）、`AccessHost`（state/scope/app/accessPrefs/用例/凭据槽/沙箱）、`DatasetHost`（state/scope/app/prefs/沙箱/样例流/用例 + 迁移与导入回调）、`ActionHost`（state/scope/app/沙箱/执行器/本地件 + 迁移与脱敏回调）、`ExportHost`（state/scope/app/沙箱/执行器 + 渲染与保存回调）、`TextHost`（state/scope/app/沙箱/取消位/模型动作/回合窗）、`StudioHost`（state/scope/本地件/接入快照/客户端/回合窗）、`SelectionHost` 与 `RunSupportHost`（共享状态 + 数据集/材料读口）。

**迁移步骤**：

1. ~~先搬 `runInProcessAnalysis`（逐字搬，不改语义），VM 只保留一行委托~~ **已执行 2026-12-10**；
2. ~~再搬 `runInProcessFollowup`（同样逐字）~~ **已执行 2026-12-10**（Host 增 `beginFollowupRun` / `readSession` / `stopFollowupIfCancelled` / `recordFollowupMessages` / `verifyFollowupArchived` / `usageWindowLine`）；
3. ~~判据源同步：把协调器加入各 facet 的 `vm` 取数面，逐条迁移 `run-identity` / `report-view-contract` / `report-archive` / `inprocess-device-debt` / `followup-stream-local` / `engine-retirement-ledger` / `record-focus-chrome` 的 body/锚点/变异~~ **已执行 2026-12-10**（另含 `followup-history` / `model-window-scope` / `evidence-session-persistence` / `data-action-executor`；退役账 consumer 锚点同步指向协调器）；
4. ~~按域把 12 个 `AppViewModel*` 扩展件抽成控制器并删除原文件（Access/Action/Archives/Dataset/Export/LocalModel/Ocr/RunSupport/Selection/Studio/Text），`AppUiState` 独立~~ **已执行 2026-12-10**（每域判据/变异路径与 body 取数面同步迁移）；
5. 每步跑全量 JVM 单测 + detekt、`gates` 17/17、`probe` 121/121、全量变异 1093/1093。

**风险**：取消位、会话创建、动作台账、流式回调、迟到结果 `settle`；任何一条语义变化都必须先有 Characterization Test。四步迁移后并清理未用 import 后 `AppViewModel.kt` 为 754 行（2026-12-29 晚现读，首次进入 ≤800 目标）。

## 5. 核心数据流与控制流

**能力调用（STEPX Neo 两阶段）**

1. `POST /search {query}` → `{ok, results, agents, plugins}`。`results` 是宿主能力 + 插件能力并成的同一面（宿主在前、插件在后），每条带 `displayName` 与 `surface`；检索面 = `method` + `description` + `keywords`。
2. `POST /exec {method, params}` → `execAny` 先查宿主能力表，未命中再查 `HostRegistry`；返回 `{ok,result}`（插件来源带 `pluginId`）或 `{ok:false,error}`；HTTP 状态码恒 200。插件能力拿到的 `ctx.call` 指向同一个 `execAny`，嵌套超过 4 层给明确中文错误。
3. `GET /health` → 服务自身实况：能力面计数（`abilities` / `hostAbilities` / `pluginAbilities` / `agents`）、进程身份（`pid` / `startedAt` / `dataDir`）、存储实况（`store`）、知识包数量与目录（`knowledge`）、模型与用量块。它不是能力，不参与 `/search`。

**智能体分析流（用户三步，能力自动串）**

1. **选数据**：挑一份已导入数据集（`datasetId`）。
2. **档案**：`/search` 的 `agents[]` 由 `loadCatalog` 从插件清单声明中定下来；客户端只读声明展示「分析由谁完成 / 类别 / 自带工具」。
3. **分析设定**：出报告能力的 `inputSchema` 若声明 enum 参数（当前三轴 `industry`/`reportType`/`detail`），客户端通用渲染；真身没声明就不显示。
4. **出报告**：调 `reportMethod`；引擎按版本化资产渲染提示词（`prompt`），用 `ctx.call` 按档案工具面逐个调能力，汇总 `{report, prompt, promptSpec, brief, sections, calls[], failed}`；调用轨迹如实交出，失败写进正文。规则替身不消费提示词（提示词是交给模型实现的契约）。
5. **追问**：调 `followupMethod`，命中 `ANALYSIS_CACHE` 就复用上一轮数据并带 `reused` 说明；重算时沿用本轮 `brief` 并写明。

**插件接入流**

- 插件提供 `plugin-manifest.json`（`pluginId` + `abilities[]`，可声明 `agents[]`）；`local` 通道需 `ref` 指向实现文件，`mcp` 通道由 `tools/list` 发现。
- `registerAll()` 加载优先级：① `web/capability.json.includes.plugins`（空槽位）→ ② 仓库根 `DataInsight.capability.json` → ③ `host/manifests/*.json`。
- 同一 `pluginId` 可有多份清单（真身 MCP + 替身 local）：按 `mcp > http > local` 逐个尝试，首个成功即用；全部失败警告并跳过，宿主其余能力不受影响。
- `mcp` 通道只暴露清单声明的能力；清单声明了插件没暴露的能力直接报错，不静默降级。

| `transport.type` | 能力实现来源 | 适用 |
|---|---|---|
| `local` | `abilities[].ref` 指向的能力文件 | 宿主自带 / DEV 替身 |
| `http` | `baseUrl` + `/search`、`/exec` | 远程或模拟服务 |
| `mcp` | 插件 `tools/list`（映射为同构能力对象） | 真实插件（str-agent） |

- `mcp` 两种接线：`http`（`baseUrl` + `mcpPath`，Bearer 从 `tokenEnv` 读）；`stdio`（`command` + `args` 或 `pluginManifest`，进程随宿主生死，不做 Bearer）。

## 6. 跨仓协议要点

### 6.1 str-agent 接入口径（原文 `records/archive-2026-12-03-doc-restructure/02-architecture/agent-contract-v1.md`）

- **接法**：进程内（D-062），本仓不走 MCP 工具面；App 直接调 `StrAgentPlugin.generateInsight / askFollowup` 与 core 确定性函数。宿主侧端口 `llm / prefs / kv / pluginDir / progressListener / bodyListener / checkpointDir` 均已接线。
- **报告映射**：`InsightResult` 在 `platform/agent/ReportView.kt` 唯一映射；`engineId/engineFallback/engineFallbackReason` 必须到达界面；`gateFailed/gateIssues/gateRevisions` 与 verify 档位并列不折档；`sources/usedWeb/webFailed` 首期 `useWeb=false`；`agentPlan/agentFindings/agentCharts/agentTrace` 恒空。
- **分析设定映射**：`analysis.industry`（47 个 id）、`analysis.reportType`、`analysis.style`、`analysis.depth`、`analysis.requirements`、`analysis.audience`；旧档六档中文映射 `通用/金融/医疗/零售/制造/教育` ⇒ `general/finance/healthcare/ecommerce/manufacturing/education`。
- **本地模型简略报告策略**：选中本机模型时，报告类型/详尽程度锁定为一页纸执行摘要（`executive`）与简要（`brief`）、文风 `executive`、引擎 `classic`，界面只呈现唯一取值；宿主门禁启用本地宽松档（未溯源数字 ≤2、写作审计/篇幅/截断只记提示，算术/关系/字段错误与材料不完整仍失败），详见 records/local-brief-report-2026-12-27.md。
- **执行体 slug**：`classic` / `deterministic` / `channel:openai|studio|amoo` / `fallback:<原因>`，界面按 slug 出中文，三条通道互不冒充。
- **溯源档位**：`verifyReport` → `passed` / `failed` / `skipped`；`checked==0` 不许报通过（C-040）。
- **列角色**：str-agent 无同名参数 ⇒ 缺口；答复前只作用于本仓事实账本，不传给模型（EX-06 用户确认环节已补）。
- **14 条 `insight_*` 处置**（`T-INSIGHT-GAP-1`）：7 条仍由引擎供数据（`import_table/import_file/list_datasets/delete_dataset/get_column_profile/list_rows/export_table`），其余收进事实账本或 App 侧实现；逐条现读账在 `records/CHANGELOG.md` 批 CS-a。
- **版本与兼容性（2027-01-01 pin 收口）**：组合构建 pin 为 `a96e279…`，base 为 str-agent 1.4.2 master `c839043…`；顺序叠加十三枚补丁——稳定异常扫描公共接口、报告证据简报/文本复核总结硬化、质量门禁校准、断点续传与抖动韧性、要点 map 增量落盘、map fail-fast、取消语义、综述分章有界并发 2、质量残差修复（Q-CARD-01/02）、分节聚合阈值 12→24、第二刀（阈值 24→36 + 合并关键事实与结论节 + 语义审查跳过开关）、分章标题规范化（各节统一 `## <title>` 并清重复井号残渣）、本地简略快路径 Q-2（`analysis.localBrief=1` 时 400 字单发 + 精简 map 提示与独立 `textpoints.brief.` 缓存命名空间）。补丁在 1.4.2 上 3-way 重建，所有补丁触及的生产文件与 v3 最终内容逐字一致。Android 进程内已接 `report / followup / review / editorial`，报告引擎从上游 registry 动态发现并可在聊天设置选择；`mcp-bridge` 不作为 App 运行面。PC MCP 出厂清单暴露完整 52 条工具（新增独立文档审阅与意图路由），`contract-drift.js` 对账完整工具面，真实 `HostMain --transport stdio` E2E 已进 `android-build` CI。

### 6.2 AMOO 通道与租约（原文 `records/archive-2026-12-03-doc-restructure/02-architecture/amoo-*.md`）

- **通道画像**：AMOO（`com.stepos.ailauncher`）无第三方可用 SDK ⇒ 只能无障碍 UI 自动化；一轮问答串行、前台独占 14–60s；遮罩 `TYPE_ACCESSIBILITY_OVERLAY`；`CHUNK_CHARS=1200`；`POLL_MS=1200`、`ANSWER_TIMEOUT_MS=120000`；`MESSAGE_CHARS=2600`、`TOTAL_CHARS=7600`；读树只拿到可见部分，本仓加滚动分段读全；无 token 数、无流式，`totalTokens` 估算并标注。
- **错误码**：`AMOO_UNAVAILABLE / NO_WINDOW / AMOO_NOT_VISIBLE / NO_INPUT / NO_SEND_BUTTON / NO_DRAWER_TRIGGER / DRAWER_NOT_OPEN / NO_NEW_CHAT / NEW_CHAT_NOT_READY / INPUT_BUSY / TYPE_FAILED / TAP_FAILED / SEND_NOT_CONFIRMED / ANSWER_TIMEOUT / NEEDS_ACCESSIBILITY / A11Y_RECONNECTING`，另有 `AMOO_BUSY`。
- **同机互斥租约 v1（D-064）**：双方各暴露 ContentProvider（authority `zcx.datainsight.amoo-lease` / `com.plutrol.relay.amoo-lease`），一行四列 `holder / since / expiresAt / turnId`；TTL **180s**，每完成子步骤续约；`since` 早者胜、相等按包名字典序；查询失败不走“对方空闲”，走兜底：前台非己非 AMOO ⇒ `DEVICE_BUSY`，输入框有草稿 ⇒ `INPUT_BUSY`，屏上有非己方遮罩 ⇒ `DEVICE_BUSY`；一律拒跑不抢。

## 7. 外部依赖与集成点

| 依赖 / 接口 | 类型 | 说明 |
|---|---|---|
| `web/node_modules/esbuild` | 构建依赖 | 仅 `stepx/lib/build.mjs` 打包 `insight-lib.cjs` 用；运行时不需 |
| Node.js 22+ | 运行 / 构建 | 取 PATH 的 `node`；CI 上 PATH 无 node 时按 `NODE_DIR` 回退，两处都取不到判红 |
| JDK 17 / Gradle 9.8.1 / Android SDK | 安卓工具链 | 仅出包与设备验收需要；版本目录 `android/gradle/libs.versions.toml`（AGP 9.4.1 / Kotlin 2.5.0 / Compose BOM 2026.12.00）；工具链用 `ANDROID_TOOLCHAIN`（缺省 `$HOME/toolchain`）定位，禁写死绝对路径 |
| str-agent 插件 | 外部插件 | 命名空间 `stragent_*`；真实形态 JVM 无头 MCP 桥；出包要求 `DI_STR_AGENT_DIR` 指向与 `android/upstream-pin.json` 一致的干净副本 |
| Gitea（内网） | CI / 远端 | `runs/{id}/jobs` 与 `jobs/{id}/logs` 取结论；`in_progress` 不是通过 |

## 8. 部署与运行拓扑

- **PC 开发面**：`stepx/server.js` 监听 `127.0.0.1:7788`，同源提供 `/console/`；端口可用 `STEPX_PORT` 覆盖。HTTP 门禁各自取空闲端口，只测自己 spawn 的进程（T-013）。
- **生产落位（现行）**：`android/` 原生 Compose 客户端（Material 3、无 WebView）+ 进程内 Kotlin/str-agent core；设备内 Node 运行面已退役，APK 不再随包解压引擎。数据集权威是应用私有 `DatasetSandbox`（`files/datasets/`），会话落 `files/sessions/`，旧 `files/data/` 只作一次性迁移来源。
- **数据与安全边界**：数据集 / 会话 / 报告历史（每报告一文件 `files/reports/`，旧 `report.history` prefs 只作迁移来源）/ Studio 协议 / 用户自备 Key 均在本机应用私有目录；Key 经 AndroidKeyStore AES-GCM 保护，Studio 会话 cookie 同样经独立 alias 的 Keystore 加封（旧明文会话首次读取自动迁移），盘上只存密文。远端 API / Studio / AMOO 外发前必须通过 `EgressConsentGate`：展示脱敏预览（接收方、脱敏命中数、是否含样本行、内容节选）并由用户同意；同意键绑定数据集摘要 + 接收方 + 通道 + 样本范围 + 预览摘要。复制 / 分享 / 加密分享与文件导出统一经 `ReportSanitizer` 脱敏（G-4）；Web 参考实现的模型 Key 只存 sessionStorage、不写 localStorage（G-3）；`insight_import_file` 只读 cwd 的 `inbox/` 并拒绝凭据/密钥/审计文件（I-4）；导出包使用私有 release key 签名（非 debuggable），审计额外核对 v2/v3 签名与证书指纹；出包同时产出 SBOM 与 SLSA 来源证明。E2E 加密分享链接为 AES-256-GCM + PBKDF2-HMAC-SHA256，v2 将标题作为 GCM AAD 绑定（改标题即解密失败，v1 旧链接兼容）；ZIP/DOCX 辅助读取走 `SafeZip` 预算与 `SafeXml` 禁 DOCTYPE/外部实体；CSV/TSV 导出对公式前缀做中和。AI 护栏另设离线红队门禁（`stepx/test/ai-redteam-check.js`，第 18 道）与风险登记册（`records/ai-risk-register-2026-12-25.md`）；来源证明可选本地密钥签名验证。`stepx/server.js` 是开发/契约控制台，不是手机分析运行面。
- **客户端信息架构**：底部三页签 **概览 / 分析 / 设置**；概览是只读仪表盘，数据集清单、导入、分析聊天、报告与追问都在「分析」页；设置承载模型服务商配置、运行诊断与权限体检。报告跑完自动滚到报告卡。
- **统一材料入口**：`LocalMaterialImport` 将 PDF、DOC、XLSX/XLSM、PPT/PPTX 与既有表格/正文解析器汇成 `LocalMaterial(table, prose, notes)`；纯表格、纯正文、混合材料都以 `Dataset(rows + text)` 进入同一报告链。ZIP 材料读取有条目数、单条目与总解压体积上限。
- **报告出口契约**：`ReportExport.markdown` 只返回正文；执行口径、要点、质量、图、提示词、轨迹与诊断保存到 `auxiliary`，界面与历史默认折叠。复制、分享、文件导出只取正文，辅助信息仍可恢复。
- **模型配置**：设置页按 Plutrol 式服务商目录配置多个后端，Key 继续走 `CredentialStore`/AndroidKeyStore；分析页只消费已配置来源的就绪模型，未就绪项如实说明，不静默换通道。
- **控制台排版口径**：高度唯一权威是 `.workbench` 的定高行；`≤760px` 单栏 + 切换条，窄不窄由渲染层网格轨道数决定，断点像素只在 `app.css`；显隐走 `hidden` 属性。

### 8.1 设计语言与无障碍基线（2026-12-26 扩展：M3 Expressive / 自适应）

- **统一 token**：Android `ui/Theme.kt` 集中定义明/暗 M3 颜色角色（`#005BBB` 品牌主色保留；补齐 `inversePrimary`、`surfaceTint`、`scrim`、`surfaceBright/Dim`、primary/secondary/tertiary Fixed 角色）、完整排版阶梯（数字/KPI 相关样式启用 `tnum` 等宽数字）、圆角（10/14/18/22/28dp）与 4dp 间距网格（`AppSpacing`）；`tnum` 覆盖 10 种数字样式。Web `src/shared/styles/tokens.css` 仍是 Web 唯一色值来源（成对满足 4.5:1）。新增颜色/间距先改 token，不在页面硬编码；OCR 预览待确认高亮已收进 `AppExtraColors.ocrUncertain`。
- **图标体系**：全站唯一图标来源 `ui/AppIcons.kt`（Material Symbols Rounded，Apache-2.0；77 枚按需单路径 SVG 转 Compose `ImageVector`，不打包图标字体/整库）；`material-icons-extended` 依赖已移除。导航/数据/模型/报告/备份/遥测/用量/错误/空态图标统一 20/24dp 尺寸与主题 tint，纯装饰图标 `contentDescription = null`，交互图标由调用方提供语义。
- **空态与引导插画**：Open Doodles（CC0，4 张）转双层矢量（墨线层 `onSurface` + 强调色层 `primary`）由 `ui/Doodles.kt` 动态着色，覆盖首次无数据、清单读失败、引导欢迎、用量空态、报告历史空态与会话历史空态；`EmptyState` 保持文字标题/说明/主 CTA 路径，不把插画作为唯一信息来源，装饰插画不进入无障碍树。
- **图表与数据可视化**：8 色分类色板经对比度与色盲审计更换——明/暗每个色对 `surface` 与 `surfaceContainerLow` 对比度 ≥3:1，正常视觉最小 ΔE ≥20，protan/deutan/tritan（Machado 2009）最小 ΔE 分别 ≥8（浅色）/ ≥15（暗色）；证据见 `ChartPaletteAccessibilityTest`。图表不靠颜色单独承载信息：条形图每行直接标注标签+数值并配 4 种形状标记（圆/方/菱形/三角），折线用虚线网格、描边端点与首尾文本标签；少画/负值/超限说明保留在 `ChartView` 图下。表格数值列右对齐并使用 `tnum`，缺失与 0 由原始单元格文本区分。
- **Expressive 动效与形状**：`DataInsightTheme` 使用 `MaterialExpressiveTheme` + `MotionScheme.expressive()`；`MotionPolicy` 检测系统关闭动画时切换 `ReducedMotionScheme`（全部 `snap()`）并把 `AppMotion` 令牌归零；按压/展开/选中缩放走 `motionSpringOrSnap`（正常 `spring`，减少动效 `snap`），页面切换使用统一强调缓动 `ExpressiveEasing`。圆角/强调按钮/加载改用 M3 Expressive `LoadingIndicator`（引导页初始化）。组件保留「数据工具可读性优先」，不做装饰性 morph/高饱和堆叠。
- **自适应布局**：不依赖未缓存于本机的 `material3-adaptive`；使用 `window-core` 1.5.1 的官方 `WindowSizeClass.compute` + Compose `LocalWindowInfo.containerSize`（`ui/AppWindow.kt`，由主题注入 `LocalAppWindowSize`），替换 `LocalConfiguration.screenWidthDp` 的布局读取（Datasets 页既有的横屏矮屏闸保留以守住 `compact-landscape` 走查锚点）。断点口径：`<600dp` Compact 底部导航；`≥600dp` Medium 侧边 `NavigationRail`；`≥840dp` Expanded 概览/设置双栏、聊天列表-详情双栏（`ChatWideLayout`）；矮屏 `<480dp` 维持紧凑列表。二级页与引导页保持隐藏一级导航。
- **信息架构**：一级三页签「概览 / 分析 / 设置」，遵循 Overview-first；分析是「导入 → 目标/设定 → 报告 → 追问」的单向动线，空态必须给唯一下一步；高级设置渐进披露。
- **视觉气质**：克制蓝 + 中性灰的专业数据工具；卡片以 tonal surface 与细边框分层，避免高饱和装饰；只读仪表盘/报告卡/证据口径保持「证据可核对、失败可恢复」的信任层级（分析要点带语气图标 + 文本标签，质量三态 pass/gap/unchecked 文字优先）。
- **无障碍**：交互目标不小于 48dp，保留系统字体缩放与颜色对比，图标提供 `contentDescription`，尊重系统深色主题与减少动效；对比度测试覆盖主题角色对（≥4.5:1）、导出格式对话框与图特色板；Compose 渲染测试与 Web 对比度/触控测试共同守门。
- **视觉回归基线**：Roborazzi/JVM 截图覆盖 `overview`、`datasets_empty`/`datasets_list`/`datasets_error`、`chat_report`/`chat_report_chart`/`chat_wide`、`settings`/`settings_dark_wide`/`settings_backup_telemetry`、`usage`/`usage_empty`、`onboarding`、`chart_bar`/`chart_line`、`overview_wide`；截图用例集中在 `VisualBaselineScreenshotTest` 与 `SettingsScreenshotTest`，证据归档 `records/evidence/visual-design-2026-12-26/`。真机目视/可用性走查仍按设备授权窗口单独挂账，不把 Robolectric 断言冒充真机验收。

## 9. 关键设计约束与既定边界

**硬约束**：`stepx/` 全栈零第三方依赖（C-006）；`web/src/shared/lib` 统计口径与纯函数契约须与 `stepx/` 兼容（C-007，2026-12-25 解冻后改动须跑 Web 测试/类型检查/构建）；宿主 `insight_*` 与插件 `stragent_*` 命名空间隔离；`insight_*` method 发布后不可改名（C-008）；能力参数校验只认 type/enum/required，多余参数忽略而非报错；界面落位由能力自报 `displayName`/`surface`，宿主与客户端只读声明；提示词只有一条加载通路，转义只挡结构越界不挡语义影响。

| 既定取舍 | 依据 | 禁止行为 |
|---|---|---|
| `web/` 按 C-007 治理；stepx 零第三方依赖 | C-006/C-007、D-003 | 无测试/无对拍地改统计口径、安装框架替换 stepx 运行时；esbuild 例外不扩张 |
| 原生 Compose、零 WebView；设备内进程内分析 | D-031/D-032 + CT-1-f | 改回 WebView，或把设备内 Node 重新塞回 APK |
| targetSdk 34；通知运行时权限；回归保持设备醒着 | 拍板 9 / D-033 | 绕过运行时权限、默认常驻保活、把模拟器当生产器件 |
| 已发布 `insight_*` 名称锁定 | C-008 | 重命名或把独立插件语义强行合并进宿主 |
| 真身优先、替身兜底，降级可见 | D-008/D-011/D-048 | 给真身补冒名的替身档案 |
| Studio 默认关闭，登录与开关独立 | D-041/D-045 | 自动登录、偷偷开模型、把规则输出称为模型推理 |
| 档案 `tools` 是权威；`maxSteps` 只能收窄宿主预算 | D-047 | 用 `focus` 反定义白名单、为长报告自动抬预算 |
| 报告历史保存正文与折叠辅助信息，20 份只提醒不淘汰 | D-051、D-067 | 把提示词/诊断混进正文；或删除辅助信息而非折叠 |
| 质量 pass/gap/unchecked；及时性无业务阈值 | `stepx/lib/quality.js` | 没证据就报正常、用任意阈值把及时性判绿 |
| 趋势报告无逐期序列不伪画折线；负值图跳过 | D-051、`agent-runtime.js` | 用最近一期多个分组点连成“时间趋势” |
| 数据明文落应用私有目录；坏件隔离不删；测试目录隔离 | D-021、C-020/C-021/C-029 | 清理真实数据取代测试隔离 |
| detekt 覆盖 `platform/` + `ui/screens` + `presentation/` + `cap/` + 根编排件，静态 probe 与设备实测分层 | `android/di-gate.cmd`、`docs/OPERATIONS.md` | 把静态通过写成 UI 通过 |
| 凭据零落盘、零打印；Key 进过对话即视为已暴露 | C-060、`records/ROADMAP-2026-11-13.md` T-AGENT-3 | 把凭据写进代码/日志/报告/诊断包 |
| 崩溃/遥测默认关闭且显式 opt-in；只入本机队列，白名单字段 + 脱敏截断，关闭清空，远端仅 HTTPS/本机回环 | `platform/TelemetryPolicy.kt`、`TelemetryQueue.kt`、`Telemetry.kt` | 默认开启上报；把数据集/提示词/回答/凭据写入遥测；未同意时联网 |

## 10. 已知架构性局限（诚实记录）

- **L-2**：`web/capability.json.includes.plugins` 仍为空数组，仅作形状参考；写入生产登记仍走仓库根 `DataInsight.capability.json`（C-007 解冻不改变此项）。
- **L-3（非缺口）**：宿主 `insight_*`（分析面）与插件 `stragent_*`（数据契约 + agent 工具）是两套独立能力面，不需要镜像；条数现取 `ls stepx/abilities/insight_*.js | wc -l`。真身 agent 工具需要模型 Key，宿主侧显式 opt-in。
- **L-4**：`_str_agent_dev/` 仍是协议替身，不是插件真实实现；真身 agent 工具只对到「缺 Key 短路报可读错误」这一层，**没有拿真模型 Key 跑过一份真报告**；替身报告与真身模型驱动的措辞/结构不保证一致。
- **L-6**：年份列写成纯数字会被推断为数值列、不能做维度（写成「1882年」）；月度只认 1900–2099 且必须带年份，宁可少报不给错值。
- **L-8**：异常扫描三条门槛——≥4 个月度点且每月行中位数 ≥20，不足整体跳过并写 `warnings`；导入超 10000 行截断，只扫已导入行；单次最多 12 条发现，非穷举。
- **L-10**：智能体档案只在 `local` 替身清单里声明；真身 MCP 清单没有 `agents` 段 ⇒ 真身可达时智能体模块会空掉。宿主不替插件补档案，正确解法是跨仓协调。
- **L-11**：提示词“被执行”尚未取证——默认执行体是规则替身，不读提示词；能证明资产可复现、结构完整、注入边界成立，**不能证明**「提示词更好 ⇒ 报告更好」。
- **L-20**：Studio 真站点协议已取证（真手机号 + 验证码登录、脱敏诊断包）；「粘贴登录态」那一条仍未取证；2026-12-21 真机替身链实测 HTTP 状态与站点模型目录可达，但 WS 回合（`auto` / `step-5` / `deepseek-flash[1m]`）三次均 90 秒超时、无 terminal frame——**不能证明外部模型链可完成真实报告**（`records/studio-chain-proxy-2026-12-21.md`）。
- **L-21**：SSE 流式 UI 已接线，真机未验（逐字渲染、滚动与返回键行为未观测）。
- **L-22**：模型通道真流式与本地模型真机路径已验；Studio 真站点 WS 回合仍未验（见 L-20 实测边界）；`/exec/stream` 增量以 `provisional:true` 发出、`done.result` 是唯一落点。
- **L-23 / L-24 / L-25**：真机未回归现行判据集（模拟器绿不替代真机）；模型路径引用编号未做；新 UI 判据没有设备侧逐条漂移对照。
- **L-26**：批 L 两件能力只证到离线层——模型用量台账设置页几行与 `DATAINSIGHT_USAGE_DIR` 注入真机未看；领域知识包内容质量无客观尺子；打包范围新增 `knowledge` 时 APK 与源码不再配对（未出包是本批边界）。
- **已关闭**：L-1（D-007 登记源提升）、L-5（D-009 真实插件端到端）、L-7（D-013 筛选行）、L-9（D-022 数据集可发现）、L-19（D-047 档案自述清单）。

## 11. 工作流全景

```mermaid
flowchart TD
  subgraph DEV[开发与事实源]
    A[既定决策与 D7 任务] --> B[声明驱动实现]
    B --> C[离线契约与 JVM 门禁]
  end
  subgraph USER[用户分析链路]
    D[导入并选数据] --> E[档案与三轴设定]
    E --> F[规则替身或模型循环]
    F --> G[证据 · 审计 · 报告]
    G --> H[历史 · 分享 · 追问]
  end
  subgraph HOST[运行安全]
    I[回环鉴权与审计] --> F
    J[插件发现与显式降级] --> F
    K[Studio 登录与外发边界] --> F
  end
  subgraph RELEASE[验收到交付]
    L[隔离设备与测试数据] --> M[源码与包指纹]
    M --> N[模拟器与真机证据]
    N --> O[授权提交 · 推送 · CI · 分发]
  end
  B -.-> D
  C -.-> M
  G -.-> N
```

**跨流程依赖**：设备命令的硬前置是隔离与许可；新包验证的硬前置是全四组指纹一致；真插件端到端不阻塞替身候选版，但未验证真身功能必须在发布说明中排除；CI 模拟器是可选资源工程，不是本地正确性的硬依赖。