# STEPX Neo 能力契约测试环境（Windows 侧 · 第一段）

> **元信息（手册 §6.1 八字段；本仓另沿用「文档类别」一行，不删历史字段）**
> **不是权威**：宿主实现细节（D2）、决策理由（D3）；**能力表那一族是 `capability-audit.js` 的读取源**，改表头或列序会直接把体检判红（D5-T-043 / D5-T-190 踩过两次）
> **所有者**：宿主工程维护会话（单人项目 · 角色名，不写个人昵称）
> **复核期限**：2026-12-12（常用层 30 天 / 专题层 90 天；到期只提醒不阻断，规则见 `docs/INDEX.md`）
> **主导模式**：参考
> **上次复核**：2026-11-12

> 本目录属于 **DataInsight** 独立项目。原产品代号 `shudu`（数读）单体已拆分为 **DataInsight**（宿主，本仓）+ **str-agent**（独立插件仓；现形态 JVM 插件库 + 无头 MCP 桥，见 D3-D-009）；str-agent 通过 `contract/` 定义的宿主↔插件契约随时接入。本环境是 DataInsight 能力契约的本地 mock 测试场。

对应《STEPX Neo 本机应用开发对接文档》§8.1：**脱真机的本地 mock 契约环境**。
后续面向 STEPX Neo 的能力开发先在这里过契约，再进 §8.2 模拟器、§8.3 真机。

## 目录

```
stepx/
├── server.js          mock 能力服务器（无依赖，127.0.0.1:7788，端口可用 STEPX_PORT 换）+ 同源提供宿主控制台 /console/
│                      **能力面只有一个**（D3-D-034）：abilities/ 的宿主能力 + host/manifests/ 的插件能力在 /search、/exec 上同构
│                      **批 G 新增端点**：`POST /exec/stream`（SSE 流式执行，text/event-stream）、`POST /sessions`（会话管理 9 种 action）、`POST /plugin-config`（插件配置 7 种 action）
├── host/             宿主侧插件注册/分发运行时（「万物皆插件」宿主端落地）
│   ├── registry.js   HostRegistry：动态注册插件 + search/exec 分发 + `listAgents()`（智能体档案来自插件清单）+ `buildContext()`（给插件能力的窄接口：call / describe / agents / transport）；**MCP 加载是一个事务**（EX-10：取目录 → 缺声明工具一致性校验 → 能力映射整段进同一个 `try`，客户端所有权只在**全部成功之后**移交 `stdioClients`——登记点即移交点；失败分支 `await close()` 并把清理结论**并进归因**而不是咽下去）
│   └── manifests/    宿主侧插件注册目录（丢一份 plugin-manifest 即自动发现注册）；`str-agent.json` 另声明 **agents 段**（4 份智能体档案）
├── abilities/         能力声明区：一个 .js 一个能力，保存即热加载
│   ├── _template.js   声明模板（§10），_ 开头不加载
│   ├── _str_agent_dev/ 插件 DEV 替身（`stragent_*` 6 条：4 条基础动作 + **2 条智能体工具** `stragent_generate_report` / `stragent_ask_followup`）
│   ├── demo_*.js      §8.4 各测试目的的夹具能力（超时/分页/危险操作）
│   └── insight_*.js   DataInsight 首批 **14** 条能力（走真实 web/ 统计代码；批 F 增 `insight_import_file` / `insight_export_file`，D3-D-053）
│                      每条能力自报 **`displayName`（中文名）** 与 **`surface`（界面落位）**（D3-D-034）：界面照声明渲染，不从 method 名猜中文
├── console/           宿主控制台（界面）：schema 驱动表单 + 动线引导 + 口径置顶 + 证据行一键回查 + 结果行「用它」+ 形状驱动图形与表格 + 顶栏状态条 + 窄屏单栏切换
│   ├── index.html     语义结构（skip-link / aria-live / label 绑定 / 单栏档的切换条容器 `#paneSwitch`）
│   ├── app.css        monochrome 单色主题（色值与 web/ token 同，形态为裸 CSS 可用颜色，见 D5-T-008）+ 响应式 + 降低动效；**高度只有一个权威＝容器的定高行**，面板不猜顶栏多高（D5-T-020 / C-024）；**断点像素也只写在这里**（JS 问渲染层"现在几列"，D3-D-026）
│   ├── app.js         状态 / schema 驱动表单 / 执行 / 结果渲染 / 动线 / 单栏切换应用（不出现任何能力名字面量，也不出现像素断点）
│   ├── hints.js       按能力提示层（csv 文本域、filters 条件构建器）+ 动线定义 + 取行声明 CONSOLE_ROW_LOOKUP + 成图阈值 CONSOLE_CHART + 采用列声明 CONSOLE_ADOPT + 状态条措辞与阈值 CONSOLE_STATUS + 危险动作声明 CONSOLE_REMOVE + 单栏栏位声明 CONSOLE_PANES
│   ├── chart.js       图形层**纯判据 + 渲染**（条形/折线/热力，形状驱动、零依赖 SVG）
│   ├── sort.js        表格层**纯逻辑**（比较规则 + 数值显示口径，无 DOM）
│   ├── adopt.js       「把结果行采用为当前数据集」的**纯判据**（只认键的形状，无 DOM）
│   ├── status.js      顶栏状态条**纯判据**（按 /health.store 与 /health.knowledge 的形状决定说哪几句、什么级别，无 DOM）
│   ├── remove.js      危险动作**纯判据**（算不算删除 / 删的是不是当前那份 / 危不危险，只认声明与形状，无 DOM）
│   ├── panes.js       窄屏单栏切换**纯判据**（声明合法性 / 窄不窄**只看渲染出的轨道数** / 动线该跳哪栏 / 键盘环游 / 面板身份，无 DOM，D3-D-026）
│   └── text.js        服务端文案的**纯解析**（`**强调**` → token，不解析 HTML）
├── lib/              DataInsight 纯逻辑切片：entry.ts → esbuild → insight-lib.cjs
│   ├── agent-runtime.js 智能体**自主分析运行时**（纯逻辑 + 注入式调用：挑列角色 → 按声明填参 → 汇成中文报告 + 调用轨迹 + 提示词指纹 + 质量四维 + 报告图表数据；追问复用上一轮，D3-D-035 / D3-D-039 / D3-D-051）
│   ├── quality.js     数据质量四维纯判据（完整性 / 唯一性 / 有效性 / 及时性；有证据才判 pass/gap，没证据一律 unchecked 并写原因，D3-D-051）
│   ├── prompt-template.js 提示词资产的**严格子集**解析与渲染（平铺 frontmatter + 只认 `{{name}}`、单趟替换不二次渲染、JSON 编码 + 尖括号转义、sha256；零依赖，D3-D-039）
│   ├── prompt-spec.js 提示词资产的**唯一 IO 点**（固定读 `prompts/stragent-report.prompty`，不接受路径参数、不读环境变量；LF 归一化 + 解析 + 资产 sha256 + 缓存）
│   ├── agent-loop.js 模型驱动的**循环执行体**（零 I/O；`chat`/`call`/`describe` 全靠注入：一轮一个 JSON、工具白名单、`<tool_result>` 回填、修复 ≤2、步数预算、取消、6000 字截断、finish 前逐数溯源审计；D3-D-041 / T-AGENT-2）
│   ├── model-studio.js Step Studio 模型通道（零依赖：内置 `fetch` + 手写最小 WS 客户端——Node 的内置 WebSocket 带不了 cookie；cookie 轮换、项目池 LRU、只发增量、`fn:invoke` 解析与 XML tool_call 拒绝；默认关，D3-D-041）；**连不上时红可归因**（EX-10 / **D7 T-OBS-1**：HTTP 与 WS 两条路共用同一把尺，只附白名单 `cause.code` + 清洗后的 `host:port`，**不附 URL query / userinfo / headers / body**，也不加业务重试）
│   ├── host-security.js 回环鉴权的**判据纯函数**（`off/token/sign` 三档、HMAC 签名串 `ts\nnonce\nrawBody`、±60s 窗口、nonce 去重、错误文案不含凭据；D3-D-042）
│   ├── host-audit.js 引擎审计（一行一条 `{ts,method,ok,code,ms,peer}`，**不记请求体**、写盘失败不拖垮 /exec、目录随 `DATAINSIGHT_AUDIT_DIR`；D3-D-042）
│   ├── model-usage.js **模型用量台账**（批 L-1，D3-D-054）：按天一份 `model-usage-<日期>.jsonl`，字段是白名单那一圈（`channel/provider/model/ok/code/tokens/ms/ttft`）——**provider 只留 host:port、不读 Key、不记正文**；`null` 与 `0` 分开（服务商没报 usage 就是没报，不折成"没花钱"）；指标从盘上算（`usageSummary()`），重启不清零；写不进去只记 `lastError`；留 14 天且只剪自己前缀的文件；开关 `DATAINSIGHT_MODEL_USAGE=0`
│   ├── knowledge-pack.js **领域知识包装载与选择**（批 L-3，D3-D-054）：随包 `knowledge/*.md` + 用户目录（`DATAINSIGHT_KNOWLEDGE_DIR`，同 id 时用户目录赢并留顶替记录）；头部扫描与提示词资产同一出处（`parseFrontmatter`，不复制第二份扫描器）；装载宽容、**选择时点名**（行业轴名写错的包会说"行业轴里没有这一档"而不是永远不命中）；上限写死在代码里（3 份 / 1500 字 / 单包 2400 字），超了如实进 `rejected` 不截断冒充收下
│   ├── model-roles.js **模型角色三档的唯一出处**（批 M-6，D7-T-MIKA-4）：主 / 看图 / 轻量 各带 `env` 名、消费者、`channelFallback`；**只有 主** 允许回落到通道模型（别档拿主模型顶上＝替用户猜，自证会把借来的那枚报成"这一档通了"）；没配 = `effective: null`，空白值折成"没写"；**没有消费者的档必须带 `pending` 说清谁在等它**（看图等 T-MIKA-2）；`rolesSummary()` 只交布尔与计数——免鉴权的 /health 不摊开模型名
│   ├── model-verify.js **模型接入自证的编排**（批 M-6）：列目录 → 至多 **3** 个候选（写死在 `MAX_CANDIDATES`，不是可调参数）→ 逐候选最小试调用 → 逐候选报因。三态互斥：`passed` / `failed` / `unverified`，"没能验"（通道没开、没给 transport、返回里没有可判定的结论）既不许混进"没过"也不许冒领"过了"（C-040）；`source:'none'` 说成"服务商不提供清单端点"，**不等于"没有模型"**；原因出模块前过 `lib/real-model` 那份 `redactCredential`（不自己抄第二套 Key 正则）；零依赖零 I/O，`transport` 由调用方注入 ⇒ 门禁里用假服务商跑真逻辑，一次网络都不发
│   ├── diagnostics.js 诊断包（七项硬编码白名单 + 先脱敏后落盘 + 保留 10 份 + `manifest.redacted` 如实标注；D3-D-044 / C-029）
│   ├── error-code.js 失败原因的**唯一登记表**（`not_yet/unknown_method/invalid_params/timeout/unauthorized/needs_login/model_unavailable/capability_failed`；协议级、不逐能力声明，D3-D-043）+ 同文件的**传输归因唯一一份**（EX-10：`TRANSPORT_CAUSE_CODES` 白名单 + `transportCauseCode`（顺 `cause` 链最多三层、记住已访问对象防自引用死循环）+ `transportTarget`（**只交 `host:port`**）+ `transportDetail`（取不到就回空串——**宁可不给归因也不给一个没洗过的 URL**）；新增可外显的机器码改这一份，不在调用点各自拼字符串）
│   ├── mcp-client.js MCP Streamable HTTP 零依赖客户端（tools/list + tools/call）+ stdio 客户端；**发现阶段截止有限**（EX-10：`discoveryDeadlineMs` 缺省 8s、夹进 `[50, 60000]`、非数/0/负/`Infinity` 落回默认 ⇒"无限等待"这个形状写不出来；HTTP 用同一个 `AbortController` 贯穿建连 + 读 body，stdio 到点 reject 并摘本轮 `pending`；**只覆盖发现，`tools/call` 不套**）；`close()` 回**四态 + pid**（`exited/killed/unconfirmed/absent`，`GRACEFUL_EXIT_MS=2000` / `KILL_CONFIRM_MS=1000`），只关本轮自己拉起的那一个，**绝不遍历同名进程**
│   ├── desc-shape.js 描述里 `返回 {…}` 的**纯解析**（顶层承诺键清单，供门禁逐键核对真实返回）
│   ├── zip.js        **零依赖 zip 读写**（批 F，D3-D-053）：读走中央目录取条目（stored / deflate），**不落盘解包** ⇒ 没有 zip-slip 这一面，条目数 / 单条 / 总量三道上限防压缩炸弹；写一律先 deflate、压不小就存原样、文件名按 UTF-8 标记。xlsx / ods / docx 的读与 docx / xlsx 的写都走这一份
│   ├── table-formats.js **多格式表格解析**（零依赖，批 F）：表格文本 csv / tsv / txt（分隔符探测 + UTF-8 / UTF-16 BOM / GB18030 兜底）、json（对象数组 / 二维数组 / `rows|data|records|items` 包裹）、电子表格 xlsx / xlsm、LibreOffice ods / fods、文档表格 docx、网页与笔记 html / htm、md / markdown；**不做的四类**（xls / WPS .et / Numbers / PDF 内嵌表格 / PPTX 内嵌表格）抛**可操作的引导**而不是假装解析；10000 行 / 512 列上限超了如实截断并写进 notes
│   ├── table-serialize.js 数据集序列化（CSV / TSV / JSON）的**唯一来源**（`insight_export_table` 与 `insight_export_file` 都从这里取，免得两边在引号与换行上分叉）；数字列里的单元格在 JSON 里给 number、其余给字符串、空单元格给空串
│   ├── report-export.js **报告多格式输出**（零依赖，批 F）：Markdown → HTML / DOCX / XLSX、数据 → CSV / TSV / JSON，docx / xlsx = `zip.js` + XML；**PDF 故意不在这里**（中文字体与分页依赖 Android 的 `PdfDocument`，纯 Node 要么带字体文件、要么把中文交给阅读器碰运气）
│   ├── dataset-build.js 数据集装配层（粘贴导入与文件导入共用：列类型推断、datasetId=内容 sha256、行数截断与 notes 口径一处写）
│   ├── datasets.js   数据集存储：文件后端 + 进程内缓存（D3-D-021，一个数据集一个 json）
│   ├── session-store.js **会话存储**（批 G，Tier 1-1）：文件后端 + 进程内缓存，9 种 action（create/get/list/addMessage/setReport/rename/archive/remove/status），LRU 淘汰，容量 50（`DATAINSIGHT_MAX_SESSIONS`），ID 格式 `sess_` + 12 hex
│   ├── plugin-config.js **插件配置存储**（批 G，Tier 2-3）：单 JSON 文件后端，7 种 action（get/set/setMany/delete/clear/list/status），键名校验，三级容量上限（值 64KB / 插件 256KB / 总量 2MB）
│   ├── streaming-markdown.js **流式 Markdown 修复**（批 G，Tier 1-2）：`repairStreamingMarkdown()` 纯函数，修复未闭合的代码块/行内代码/粗体/斜体/链接/表格行；`withCursor()`/`stripCursor()` 管理流式光标
│   ├── share-crypto.js **E2E 加密分享**（批 G，Tier 2-1）：AES-256-GCM + PBKDF2-HMAC-SHA256（100k 次迭代），`encryptShare`/`decryptShare`/`buildShareUrl`/`parseShareUrl`，口令不进入链接
│   └── runtime-shared.js **运行时共享判据**（批 G，Tier 2-2）：`confirmGate()` 三级风险确认（low/medium/high）+ `riskLevelOf()` 辅助；`publicShape()` 出口面
├── prompts/          版本化提示词资产（`stragent-report.prompty` v1.4.0：输入声明 + 结构化区块 task / analysis_settings / **reference_knowledge**（批 L-3 新增）/ dataset / untrusted_data_boundary / capabilities / method / citation_contract / output_contract / discipline + 证据纪律；随 payload 进设备，D3-D-039 / D3-D-054）
├── knowledge/        **领域知识包**（批 L-3，D3-D-054；批 M-5 扩到六档）：纯文本 .md + 头部（id/title/industry/reportType/keywords），随包六份 = `INDUSTRIES` 六档各有专属包（通用那份 `industry: '*'`）；用户自补的同名包顶替出厂那份；同 prompts 一样进 payload 与输入指纹
├── .data/            ← 运行产物：数据集明文落这里（已 gitignore，见 D3-D-021）
└── test/
    ├── checklist.js  §8.4 清单 + DataInsight 能力专项断言 + **承诺↔实现**（每条产品能力真调，声明的返回键逐个核对）
    ├── host-check.js 宿主运行时端到端自检（动态注册 str-agent 插件 + 真实 exec stragent_* + MCP 通道段 + 智能体档案与自主调用段 + **档案自述清单七组**：内置清单自严 / 出口形状（`focus` 深等 `tools`、`focusSource`、JSON 往返后数值位仍在）/ `agentTools()` 三态与去重清理 / 非法值逐个判红且老清单只写 `id/name` 判绿 / `registerPlugin` 真的抛 `/maxSteps/` / schema 的 `maxSteps.maximum` == 从能力源码现取的 `MODEL_MAX_STEPS` / 替身实调 ⊆ `tools ∪ scout`，D3-D-047）
    ├── agent-check.js **智能体链路门禁**（第七道；判据数以脚本末行现取，INDEX §5「禁止手抄静态数字」）：能力面统一（宿主能力与插件能力在 /search、/exec 上同一个面）/ 智能体**自主调用**（用户不手动触发任何能力，调用轨迹逐步可核，报告数字与手算对账）/ 分析设定三轴（缺省与选定、四类报告结构、篇幅递增）/ **提示词资产与注入边界**（资产 sha / `renderedSha256` / 八块结构 / 提纲先行 / 恶意 goal 标签计数 / 单趟渲染）/ 追问**复用上一轮**、且**兜底行的措辞跟着执行体实况走**（替身说不做推理、模型不自称替身、两支都不假装追问调了模型——D5-T-075 同批的缺陷 G） / **降级诚实**（缺列如实写明、未知档案给可读中文错误）/ 档案 focus 声明的能力真实存在 / **档案声明分家**（在 HTTP 线上载荷上判 `tools` 非空、`focus` 逐字等值 `tools`、`focusSource` 标注来源、`kind/systemPrompt/model/temperature/maxSteps` 齐备、`maxSteps` 不超过宿主 `MODEL_MAX_STEPS`——D3-D-047）/ `/health` 能力面计数逐项对账（D3-D-034 / D3-D-035 / D3-D-038 / D3-D-039 / D3-D-047） / **分析快照、质量覆盖与追问同源**（EX-07 第 [8] 节：窄查不抹平宽查、覆盖不足不许判通过并带「已检 / 总量」分母、追问按**那一轮的真实证据**答题且补证说明按执行体分两支、冷启动重跑带上一轮 `goal` 与四个列角色、快照只在进程内且上线形状有判据钉住、缓存上限 8）
    ├── auth-check.js **回环鉴权门禁**（第八道，判据数以脚本末行现取）：off/token/sign 三档、无令牌/错令牌/越窗/签名改一字节/重放逐项被拒、双向变异（摘 `timingSafeEqual`、窗口 `Infinity`、去 nonce 去重、去掉签名换行必红）、Node↔Kotlin 跨运行时对账、审计真落盘（D3-D-042）；EX-10 同批补**源码锚点单入口 + 行尾归一化**那组判据（本机 `core.autocrlf=true` 且无 `.gitattributes` ⇒ 全新克隆是整树 CRLF，跨行锚点必须在**读取处**归一化，见 **M3-C-022 / D5-T-128**）
    ├── loop-check.js **模型循环门禁**（第九道，判据数以脚本末行现取）：脚本化假模型驱动 `agent-loop.js`——正常完成 / 坏 JSON 修复 / 修复两次仍坏→降级 / 白名单外工具→拒 / 步数耗尽 / 取消 / 6000 字截断 / 逐数溯源审计抓出无出处的数字（D3-D-041 / T-AGENT-2）；**EX-05** 把审计换成**位置化 token + 类型化证据**（`12` 不能冒充 `1200`、同值第二次出现不互相抵消、核不了的写法进 `unchecked` 留名、`checked=0 ⇒ skipped`）+ 三把外部尺子（§4.1 基线 / 口径边界表 / 正文等效改写），变异退回旧口径时逐条声明咬红哪几条；**EX-10** 补同那一族行尾归一化判据
    ├── studio-check.js **模型通道门禁**（第十道，判据数以脚本末行现取；**整树 CRLF 仿真树里比 LF 主树多 1 条**——真实 CRLF 工作树上"跨行锚点必须仍命中"那条判据，**有意的数量差**，不是漂移）：离线 mock Studio（HTTP + 最小 WS 帧写入器）——目录真值、cookie 轮换采纳、指纹→项目幂等、LRU 真发 DELETE、只发增量、`parseInvoke`（XML tool_call 判不合规）、401→`model_unavailable` 不静默降级、错误串不含 cookie（D3-D-041）；**能力侧接线**（走 `stragent_generate_report` 打 mock，钉"发出的第一帧逐字含档案 `systemPrompt`""档案没声明的能力不出现在工具目录""`loop.maxSteps` == 档案声明"——D3-D-047）+ 一条 `resolveModelPreference`/`resolveStepBudget` 的 12 例纯函数尺子 + **列角色约束**（EX-06：`rulerRoleConstraints` / `rulerObservedRoles` 两把纯尺子各自先探返回形状，七组真实场景 非法列 / 类型不符 / 部分覆盖 / 模型冲突 / 无该参数能力 / 全部自动 / 回落；`makeExecAny` 记录**真正到达能力**的参数深拷贝，假模型带**会话记忆**）+ **红可归因**（EX-10：夹具把地址交给被测件**之前**先用裸 TCP 复连自证——每次新建恰好一条自证且端口对得上，把"mock 没起来"与"客户端地址错"分成两种红；再打一台只接受连接、不写字节的裸监听端口，数真实连接次数**必须 1 次** ⇒ 不许用重试洗红）+ **执行体台账**（EX-10 / **D5-T-132**：每档声明期望执行体、每笔记 `{group, path, backend, reason}`，红的时候能自己说出"没走模型"）
    ├── studio-login-check.js **Studio 应用内登录门禁**（让闸门数由十一变十二的那一道，167 条 / 1 跳过：`0600` 在 Windows 不适用 ⇒ 打印跳过而不是假装验过）：本地 mock 登录主机（**独立实现**，不借被测模块的传输层）+ 本机 trap 捕获服务十一节——账号规整与业务信封（HTTP 200 但 `code!=="200"` 仍算失败）/ 验证码发送与冷却 / 登录两路验证 / 粘贴登录态与退出（会话 `0600` 原子写、logout 删除并复验不存在）/ 开关与状态（env 显式值优先）/ 真实 `server.js` 的 `/studio/*` 在鉴权门后 / 变异与等效改写 / 静态口径 / 网络失败不静默成功 / **重定向与出访边界**（EX-09：307/308 表单只回同源、cookie 只发给由 `DATAINSIGHT_STUDIO_LOGIN_HOST` + `DATAINSIGHT_STUDIO_BASE` 推出的两个 origin、明文只允许回环、`Set-Cookie` 按这一跳的目的地收、合法跳转不误伤、跳转环有界；**未信任 trap 收到敏感请求 0 笔**）/ **登出的真实结果**（EX-09：注入 EPERM 与"假成功的 rm" ⇒ 删不掉就返回失败并带机器码原因，配置与开关不动）；返回值与错误串查不到 cookie，也查不到会话文件路径；`savedAt` 的**形状钉在引擎侧**（ISO-8601 UTC 串，安卓按它显示「保存时刻」，D5-T-073）。**CI 永不联网**（D3-D-045；跨协议降级只钉在纯函数层——本机 mock 证不了真实域名）
    ├── diag-check.js **运行指标与诊断包门禁**（`gates.js` 末位，61 条）：`/health.calls`/`audit` 随调用变化、七项白名单、脱敏黑名单 + identity 正向对照（金丝雀必须被找到）+ 脏列表直喂（通用词不进替换表）、包内 JSON 全部仍可解析、坏目录→可读 `capability_failed`、保留 10 份（D3-D-044 / C-029）
    ├── format-check.js **多格式输入输出门禁**（第十三道，批 F；判据数以脚本末行现取）：输入侧 11 种格式（csv / tsv / txt / json / xlsx / xlsm / ods / fods / docx / html / md）都解析成**同一张表**、四种延期格式（xls / et / numbers / pdf）**点名说原因并给动作**；输出侧 md / html / docx / xlsx / csv / tsv / json 都落成真文件且 docx / xlsx 能被我方解析器**回读**出同一份内容（"生成了字节"不算"文件能用"）；另有大小 / 行数 / 列数 / zip 条目上限的**负例**、能力层三层路径防线、25MB / 80 / 40 份 / `di-` 前缀四道硬上限、`DATAINSIGHT_OUTBOX_DIR` 注入与只清理自己产出的文件、回归对照（同一份输入两次导出逐字节一致）。**只测行为不 grep 源码**（D5-T-089）
    ├── infra-check.js **平台件判据门禁**（第十四道，批 G；判据数以脚本末行现取）：会话存储 CRUD / LRU 淘汰（归档不参与）/ 落盘与损坏隔离、插件配置 CRUD / 三级容量上限 / 路径穿越拒绝、流式 Markdown 修复的幂等与光标、三级风险闸门（low 放行 / medium 要布尔 confirm / high 还要 confirmId 等于资源号）逐项真跑。这些模块原先只有"D4 里写了一句验证通过"，没有可重跑的判据（批 H 补上，D5-T-202）
    ├── share-crypto-check.js **加密分享门禁**（第十五道，批 G；判据数以脚本末行现取）：AES-256-GCM + PBKDF2-HMAC-SHA256（100k 次 / 盐 16 / IV 12）往返、口令错误与密文篡改必须抛错、`datainsight://share#v=1&d=…&s=…&i=…&t=…` 链接编解码、空输入与随机性；与 Kotlin 侧共用固定矢量（`ShareCryptoTest`）互证
    ├── stream-check.js **流式帧契约门禁**（第十六道，批 I；判据数以脚本末行现取）：`/exec/stream` 的 `chunk = {content, offset, preview}` 逐帧校验（offset 连续、`preview` == 对累计原文的修复结果、`content` 拼接逐字等于 `done.result` 正文）、报告走 `report` / 追问走 `answer`、失败面（未知 method → error 帧带 `code` 且无 done；缺 method → 400 JSON）、**尺子自检**（跳号 / 重复 / 坏 preview / 缺 done 各自判红）、**确定性负向对照**（`97×'x' + '**粗体**收口'` 逐块修复拼出 109 字 vs 原文 105 字）、鉴权同门（token 模式 401/200 与响应体不含令牌）。D5-T-206
    ├── model-verify-check.js **模型接入自证门禁**（第十七道，批 M-6；判据数以脚本末行现取）：三档声明只有一份（顺序 / 只有 主 回落 / 空白折成"没写" / 无消费者的档带得出 pending 话术）；候选上限 3 写死、已配的档优先、同名去重；三态各占一格且含糊判 `unverified`；目录三态措辞互不相同；Key 形态不回显；`/health` 摘要只有布尔与计数、没跑过是 `null`；真起服务问 `/health` 与 `/model-verify`——通道没就绪时**零候选、零外呼**
    ├── console-check.js 控制台契约检查（协议形状与进程身份 / 验收只测自己起的进程（冒名对照，先验对照条件成立）/ 声明可渲染 / 静态资源 / 路径穿越 / 无障碍 / 颜色 token 形态 / 动线连续性 / 证据行回查 / 成图判据 / 表格排序与显示口径 / 文案强调 / 采用列 / 状态条（外部尺子 + 双向变异）/ **布局的高度权威**（静态判 CSS：不猜视口高度、改列数必须同时给定高行）/ **删除动作与隐藏守卫**（`remove.js` 尺子 + 全局 `[hidden]` 守卫只允许一条）/ **窄屏单栏切换**（`panes.js` 34 行外部尺子 + 双向变异；静态扫描 JS 侧不许出现像素断点、切换条显示口径必须长在单列断点里、禁 `.panes-on .panel{display:none}`）/ **浏览器验收器自身**（第 15 类：不启浏览器，把 `browser-check.js` 的场景判据当纯函数逐条求值 + 外部尺子 + 双向变异，CI 里也守得住"界面验收怎么写"）/ **文字对比度**（第 16 类：`contrast-ruler.js` 是唯一一份算式，静态整份扫 `app.css` 的规则块与底色栈，能定底的墨逐对过 AA，静态配不出底的写法走**登记制**（未登记判红、登记过时也判红），四条产品侧变异 + 红→绿方向 + 热力六档单调 + 覆盖条数下限）/ **行类表格形状**（第 17 类：`console/table.js` 纯形状判据——数组单元格按能力声明的 `columnList` 摊成真实列、列类型只跟声明、12 列预算装不下**整列不摊**；`sort.js` 按声明类型走数值序，与服务端 `parseNumber` 两份实现用同一组 20 条样本钉死一致；三条方向①变异 + 等效改写不误伤 + 真实 `/exec` 跨运行时对账 + 写法锚点，D3-D-029）；源码读入统一经 `readSource` 归一化行尾）
    ├── contrast-ruler.js 唯一一份 WCAG 对比率算式（测试侧，零依赖）：sRGB 线性化 → 相对亮度 → 对比率 → AA/大字门槛 + 薄冰带（过了但 <5.0 只报不判红）；底色栈按"越靠前越靠近那行字"合成，认不出就说认不出（null 参与判红，NaN 不许装成通过）。**两处消费**：console-check 第 16 类守写法，browser-check 的 `text-contrast-aa` 验结果（D3-D-028）
    ├── geometry-probe.js 控制台排版量测（按需，不进闸门）：无头浏览器真实视口 → 探针经 /exec 回传矩形 + display/hidden → Node 判重叠/越界/在屏面板数，并跑**点栏 / 动线跟随 / 键盘 ←→** 三组交互帧；无回传即判红；收尾把每档浏览器 profile **重试删到目录确实不存在**（只删一次会被残留子进程写回来，D5-T-025）
    ├── browser-check.js 界面验收一条命令（按需，不进闸门）：10 个场景 = 视口 + 步骤 + 期望的**纯数据**，跑真实渲染后的可见性、交互结果、**整列顺序实测**（`readSeq` + `asc/desc/seq==/has`：`1200` 排在 `15` 前面这种序列缺陷逐格截窗问不出来）与**文字对比度实测**（`text-contrast-aa`：探针回传每处文字的真实墨色与它底下四层底色栈，Node 用 `contrast-ruler.js` 下判——零违规 + 覆盖条数下限，缺墨色/被截断/条数对不上都判红）；判读全在 Node 侧，无浏览器或没有回传 ⇒ 判红退出 1，不静默跳过。**它的判据由 console-check 第 15 类在 CI 里逐条求值**（决策 D3-D-027）
    ├── browser-driver.js 浏览器那一段的**唯一写法**（上面两个工具共用）：四个机器事实 + base64 回传通道 + 只起自己的服务 + 现场删到确实不存在
    ├── persist-check.js 数据集落盘门禁（跨进程读回 / 损坏隔离 / 上限淘汰 / 盘点不改记账 / 关闭态降级 / 口径与隔离 + 变异体自证）
    ├── tmp-store.js   测试隔离：把数据集目录改指临时目录并在退出时删除（跑门禁不留痕）
    ├── harness-server.js 测试脚手架：现取空闲端口起服务，并核对 /health.pid 就是自己 spawn 的孩子（验收只测自己起的进程，D5-T-013）
    ├── mock-mcp-server.js 忠实复刻插件 MCP 桥（HTTP 传输）的本地 mock
    ├── mock-mcp-stdio.js  忠实复刻插件 MCP 桥（stdio 传输）的本地 mock
    ├── real-plugin-check.js 对接真实插件进程的端到端（stdio/http/读插件自带清单）
    ├── gates.js           一键闸门聚合器（**十七道**自足门禁 + 漂移 + 真实插件端到端）
    ├── capability-audit.js 能力面体检（发现词逐条实测 + 描述四要素 + **体检 5b 档案面 `agents[]` 对账**：同 pluginId 多份清单按 11 个自述字段逐字比，分叉走**登记表** `KNOWN_AGENT_DIVERGENCES`，key 取逐字实况 ⇒ 新增未登记红、登记已过时也红；实况配不出对时牙长在六种合成形状上，D3-D-048）
    ├── simulate-app.js    应用级模拟（自动起 mock 服务器，走一遍真实调用方动线）
    ├── contract-drift.js   跨仓契约漂移检查（插件金标 ↔ 宿主面）——**只补插件金标那条腿**（快照过期只有它能发现）；仓内两条腿（样例清单 / 出厂真身清单 ↔ 录制快照）已并入 `contract/validate.js` 的 [4] 节常态执行，CI 里没有 `--plugin` 也照样跑（D3-D-048）
    └── fixtures/           插件真实工具面快照 + 插件清单夹具（plugin-pkg/）+ 两张探针页（`geometry-probe.html` 量矩形，`ui-probe.html` 按场景数据执行步骤并回传原始观察值）
```

## DataInsight 首批能力（第一迭代，全部复用 web/ 真实代码）

每条能力自报**中文名 `displayName`**（界面卡片标题，客户端不从 method 名猜中文）与**落位 `surface`**
（`catalog` 进能力目录 / `builtin` 已收进系统内置功能、不再单列 / `agent` 由智能体模块驱动）——见 D3-D-034。

| method | 中文名 | 落位 | 功能 | 关键契约点 |
|---|---|---|---|---|
| `insight_import_table` | 导入表格 | `builtin` | 导入 CSV/TSV 文本，本地统计，返回数据集编号 | datasetId=内容 sha256（幂等）；最多 10000 行；timeout 30 |
| `insight_import_file` | 从文件导入表格 | `builtin` | 从**本机文件**导入一份表格：xlsx / xlsm、csv / tsv / txt、json、ods / fods、docx、html、md（Excel 可选工作表、Word 取第 N 张表、网页与 Markdown 取第一张表） | `path` 只收**相对路径**（绝对路径 / 盘符 / `..` / 解析后越出工作目录四层拒绝）；读之前先量大小（25MB）；行数 10000 / 列数 512 超了如实截断写 notes；同一份文件幂等同 datasetId；xls / et / numbers / pdf / pptx **点名说原因并引导「另存为 xlsx / csv」**；数据集只记文件名与格式，**不记路径**（批 F，D3-D-053） |
| `insight_export_file` | 导出为文件 | `builtin` | 把分析报告或数据集导出为一份文件（md / html / docx / xlsx / csv / tsv / json 真文件），写到宿主注入的 outbox 目录并**只返回文件名** | 绝不返回绝对路径；只清理自己产出的 `di-` 前缀文件（保留 40 份、超 24 小时）；PDF 不在引擎侧生成（引擎**拒收**并引导走宿主）——中文字体与分页归 Android `PdfDocument`；docx / xlsx 能被本方解析器**回读**（批 F，D3-D-053） |
| `insight_list_datasets` | 数据集清单 | `builtin` | 列出并检索本机已有数据集（清单/盘点/找回/按名称片段与导入时间查找），重启后凭编号接着分析 | 只读、不改「最近使用」记账；带 store 状态（目录/是否落盘/上限/读不出的编号）；limit 上限 50；`total` 是全库口径、`matched` 是命中数（都不受分页影响）；时间条件只收年在前的文本（2026 / 2026-10 / 2026-10-26 14:30），给到年月日之外自动补成整段且含边界 |
| `insight_delete_dataset` | 删除数据集 | `builtin` | 删除数据集（清理数据 / 移除不再需要的表格 / 腾出数据集上限） | **危险操作**：声明 `confirmRequired:true`，`confirm` 必须是布尔 true，否则运行时与能力两层都拒绝且什么都不动；只需 datasetId；同步删盘上文件并当场腾出名额；删不成的（编号不存在 / 文件被占用）点名报错 |
| `insight_get_column_profile` | 列画像 | `catalog` | 列画像：均值/样本量/分位数/高频值 | count=实际参与统计样本数，口径写在结果 caliber 字段 |
| `insight_get_group_aggregate` | 分组聚合 | `catalog` | 文本维度 × 数值指标分组聚合 | share 分母写在 denominator 字段；avg 或含负值时 share=null |
| `insight_get_cross_tab` | 交叉分析 | `catalog` | 两个文本维度交叉成格子 + 行均（合计÷行数） | rows/datasetRows 说清参与统计行数；行数不足门槛的格子不评选「行均最高」但仍列出 |
| `insight_get_group_trend` | 趋势分析 | `catalog` | 分组月度走势：滚动基线 + 连续走弱段 | 基线按**日历月**回推（至少 6 个月才算）；只报低于基线的连续段（≥3 期） |
| `insight_scan_anomalies` | 异常扫描 | `catalog` | 异常自动扫描：时序突变 / 结构突变 / 时间缺口 / 序列塌陷 / 疑似主键重复 / 负值 | 确定性计算（两次扫描逐字相同）；阈值**自适应**（MAD 与 IQR 取大者 ×2.5）；每条发现带 evidenceRows 可回查；时序突变另带 `attribution` **多维归因**（全部合格维度列各归因一遍，主维度那条与单维归因逐字一致，D3-D-030）；未覆盖的原因写进 warnings；最多 12 条且每类保底 1 条 |
| `insight_filter_rows` | 数据行筛选 | `catalog` | 按条件筛选行（取子集） | 多条件 AND；row 是**原始行号**（可回查）；matched 是真实命中总数，不受 limit 影响 |
| `insight_list_rows` | 数据行浏览 | `catalog` | 原始行分页（row=数据行号，溯源用） | limit 上限 50，强制分页 |
| `insight_export_table` | 导出表格 | `builtin` | 把已导入的数据集还原为 CSV/TSV 文本，便于导出存档 | 沿用导入分隔符；自动 CSV 引号转义；返回建议文件名 |
| `insight_summarize_dataset` | 数据概览 | `catalog` | 一页式数据集概览：行/列/有效行/密度 + 每列画像 | 复用 fullStats 与 summarize；最多 50 列 |

**`builtin` 不等于"用户用不到"**：这些能力只是不再单列在能力目录里（界面冗余），入口改由宿主内置功能承担——
安卓端在「数据集」页（粘贴导入、**从文件导入**、删除、每份数据旁的导出）与报告页（**导出为 md / html / word / excel / csv / json / PDF，走系统选择器保存或分享面板**）。控制台一侧不读 `surface`，照旧摆在目录里（D3-D-034 口径 5/6）。

### 插件能力（`stragent_*` · DEV 替身）与智能体工具

| method | 中文名 | 落位 | 说明 |
|---|---|---|---|
| `stragent_import_table` | 智能体·导入表格 | `builtin` | 替身：转调宿主 `insight_import_table` |
| `stragent_get_column_profile` | 智能体·列画像 | `builtin` | 替身：转调宿主列画像 |
| `stragent_get_group_aggregate` | 智能体·分组聚合 | `builtin` | 替身：转调宿主分组聚合 |
| `stragent_list_rows` | 智能体·数据行浏览 | `builtin` | 替身：转调宿主行分页 |
| `stragent_generate_report` | 智能体·分析报告 | **`agent`** | **智能体自主分析**：给它 `datasetId`（必填）+ `agentId` + `goal`（+ 三轴 `industry` / `reportType` / `detail`），它自己挑能力、自己填参、自己汇总成中文报告，并交出逐步**调用轨迹** `steps[]`（method / 中文名 / 成败 / 毫秒 / 摘要）、`calls` / `failed` / `degraded`、提示词原文 `prompt` 与指纹 `promptSpec`，以及 `highlights` / `quality` / `charts`（都由本轮已算出的能力返回派生，D3-D-051） |
| `stragent_ask_followup` | 智能体·继续追问 | **`agent`** | 追问：`datasetId` + `question` 必填，**复用上一轮分析**（`reused:true`）不重算；缓存丢了（引擎重启）退回重算并如实标 `reused:false` |

`surface=agent` 的两条**不进能力目录**——用户是通过智能体主模块用到它们的，单列一遍就等于让用户手动触发（D3-D-035 口径 1/2）。

### 智能体档案（插件清单 `agents` 段 · 宿主与客户端都不写死）

`host/manifests/str-agent.json` 声明 **4 份档案**，每份带 `tools`（**工具面唯一权威**：替身执行序列与模型工具目录都从它走）、`kind`、`systemPrompt`、`maxSteps` 与
`reportMethod` / `followupMethod`；`/search` 随能力清单一并交出 `agents[]`，界面据此渲染「选智能体」模块。
清单里**不手写 `focus`**——出口的 `focus` 由 `tools` 派生（逐字同值）并带 `focusSource:"derived-from-tools"`；两处都写就会出现两个权威（**D3-D-047**）。

| id | 中文名 | tools（声明的工具面 ⇒ 出口派生的调用序列） |
|---|---|---|
| `data_analyst` | 数据分析师 | 列画像 → 数据概览 → 分组聚合 |
| `trend_analyst` | 趋势分析师 | 列画像 → 趋势分析 |
| `anomaly_hunter` | 异常巡检员 | 列画像 → 异常扫描 |
| `quality_inspector` | 数据质量检查员 | 列画像 → 数据概览 |

自主分析的运行时是 `lib/agent-runtime.js`（**纯逻辑 · 注入式调用 · 零依赖**）：先调列画像摸清表结构，
按**参数名**（`PARAM_ROLE`：`dimension`/`metric`/`dateColumn`/…）把列填进各能力自己声明的 `inputSchema`，
再按小节汇成中文报告。**失败如实进轨迹**并在报告里写明原因（`degraded:true`），报告只写算出来的数字与判定、
不编业务结论；报告开头标明执行体（`本地规则替身（无模型推理）` / `真实插件（mcp）`）——接上真插件才是模型撰写。
判据见 `test/agent-check.js`（第七道门禁，判据数以该脚本末行 `全部通过（N 条判据）` 现取）。

**每个声明字段都必须有消费者**（**D3-D-047**）：`tools` → 替身执行序列 + 模型路径的工具目录（唯一写法是 `lib/runtime-shared.js` 的 `agentTools()`，两处消费都从它取）；`systemPrompt` → 模型路径 `runLoop({systemPrompt})` 的 system 消息（**替身不消费提示词**，口径见 D2 §7 L-14）；`maxSteps` → 生效预算 `min(档案声明, 宿主 MODEL_MAX_STEPS)`，档案只能收窄不能放宽，并随结果回带 `loop.maxSteps` 让它在屏上可读；`model` → **偏好**（非空时覆盖通道缺省），声明了 model 不代表这一轮跑的是模型；`kind` → 界面类别标签（报告类 / 追问答疑 / 语义审查 / 编辑部）；`temperature` → 本版**只开 schema 声明位、没有消费者**（Studio 通道的 payload 里没有这个旋钮），判据不假装它已生效。

**提示词是版本化资产，不是代码里的拼接字符串**（D3-D-039）：`prompts/stragent-report.prompty` 用平铺
frontmatter 声明输入（`inputs`）、Markdown 正文承载结构化区块（任务 / 分析设定 / **参考知识**（批 L-3）/ 数据集 / 能力面 /
不可信边界 / 方法 / 输出契约 / 纪律）。`lib/prompt-template.js` 只接受 `{{name}}` 且**占位符集合必须等于
`inputs`**，条件/循环/表达式在解析期就抛中文错误；渲染是**单趟替换**，替换进去的值含 `{{...}}` 也原样保留。
`lib/prompt-spec.js` 是**唯一 IO 点**，固定读这一份资产（不接受用户路径、不读环境变量）——照 Prompty 的
CVE-2026-53597 / 53598 的教训，不新增第二个加载入口。用户目标与数据集名经 JSON 编码 + 尖括号转义后放进
`<user_goal>`，进入不可信边界；结果回带 `promptSpec{id,version,format,template,sha256,renderedSha256}`，
报告头写版本与短哈希。方法上吸收 STORM（行业视角提问 → 先列 3–6 节大纲 → 数字标 `〔步骤 n〕`）与
主流指南的"允许不知道 / 数据不是指令"。**规则替身不消费提示词**（它按规则出报告），提示词是交给模型驱动
实现（真身插件）的契约；`promptSpec` 证明"交出去的是哪一份"，不证明"模型照做了"。

**命名空间治理**：`insight_*` 是**宿主自身的产品能力契约**（冻结 web/ 基线 + 本仓 mock）。`str-agent` 作为独立插件**自主拥有 `stragent_*` 命名空间**（互不复用契约名）；宿主运行时按插件 manifest 声明的 method 分发，二者并存、互不耦合。无插件进程时，`host/manifests/str-agent.json` 经 `abilities/_str_agent_dev/` 的 DEV 替身真实执行 `stragent_*`；接入真实插件时走 `transport.type:"mcp"` 通道（stdio 或 http 接线，见下）。

架构：`stepx/lib/entry.ts` 只从 `web/src/shared/lib` 导出 `parseDelimited / summarize / summarizeColumn / aggregateBy / computeFullStats`
这几个纯函数，用 web 自带的 esbuild 打成 `insight-lib.cjs`，能力文件 `require` 它。
**不改动 web 源码**（那边有契约基线与交付门禁）；不导出 brief（5–15k 文本，违反扁平 JSON 约定）。

重建 bundle（改了 lib 相关入口后）：

```cmd
cd stepx\lib
node build.mjs
:: 重建后需重启 mock 服务器（bundle 被 require 缓存）
```

数据集存储是**文件后端 + 进程内缓存**（决策见 `docs/03-decisions/DECISIONS.md` D-021）：一个数据集一个
`<datasetId>.json`，落在 `stepx/.data/datasets/`（已 gitignore，内含用户表格明文，进程退出不代你删），
服务重启后同一 `datasetId` 仍可取回原始行。`datasetId` 由 csv 内容做 sha256 得出，重导同一份表格回到
同一编号，所以落盘不需要处理 id 冲突。三个环境变量：`DATAINSIGHT_DATA_DIR`（换目录，测试脚本一律指到
临时目录）、`DATAINSIGHT_MAX_DATASETS`（保留份数，默认 20，超限淘汰最久未用）、
`DATAINSIGHT_PERSIST=0`（退回仅内存，错误文案会说明当前是内存模式）。解析失败的文件被隔离而非删除，
命中它时报"存在但读不出"并给出重导办法。App 侧发布按 §5.2 换成应用私有目录，对外接口不变。

## 启动与自检

Node 22+：取 PATH 里的 `node`；CI/runner 上 PATH 无 node 时按 `NODE_DIR` 回退（解析链见 D6 §1）。

```cmd
cd stepx
node server.js
```

跑自动清单（服务器没起会自动拉起）：

```cmd
node test\checklist.js
```

## 宿主运行时（host/）—「万物皆插件」宿主端落地

`server.js` 是 **mock 能力服务器**（把 abilities/ 直接当本地能力）。而 `host/registry.js`
是 **宿主侧插件运行时**：它证明「宿主不写死能力、而是按插件清单动态注册并跨插件分发」的模型
可端到端跑通——这正是 DeepSeek-harness 式「万物皆插件」在 DataInsight 的形态。

- `HostRegistry` 消费 `contract/` 的两个 Schema（手写零依赖子集校验）：
  - `registerPlugin(manifest, impls)`：插件 manifest 须符合 `plugin-manifest.schema`；manifest 声明的
    每条 ability 必须在 `abilities/` 有真实实现（声明与实现一一对应，否则抛错）。
  - `search(query)`：跨所有已注册插件发现能力，交出的是**能力声明的公开形状**（`displayName` / `surface` / `keywords` / `confirmRequired` 都在内，`exec` 实现与来源文件不外露）。
  - `exec(method, params, ctxOverrides?)`：跨插件定位并真实执行（复用 `server.js` 的轻量参数校验 + 超时守卫 +
    标准信封 `{ok,result}`/`{ok:false,error}`，HTTP 无关）；插件能力拿到的 `ctx` 是一份**窄接口**——
    `call(method, params)` 回调能力面 / `describe(method)` 查声明 / `agents` 本插件声明的档案 / `transport` 当前通道。
    智能体能力就是靠 `ctx.call` 自主调用宿主分析能力的（D3-D-035）。
  - `listAgents()`：已注册插件声明的**智能体档案**清单（来自 manifest 的 `agents` 段）。宿主不在代码里写死
    "有哪些智能体"——插件换档案，能力面自动跟着变（D3-D-034 口径 3）。
  - `has(method)` / `describe(method)`：宿主据此把插件能力与宿主能力**并成一个能力面**（`server.js` 的
    `execAny` / `describeAny`）——调用方只认一条通路，看不出这条能力是宿主的还是插件的。
- **只读**读取 `web/capability.json` 的 `includes.plugins` 作为契约形状参考（`registry.declaredPluginIds()`）；冻结 web/ 未写入 plugins，故生产态登记权威源为仓库根的 `DataInsight.capability.json`（同形状，已被 `registerAll()` 加载，当前登记 `str_agent`）。开发期亦可由 `host/manifests/` 演示同一机制。
- **自动发现**：`registry.registerFromManifests()` 扫描 `host/manifests/*.json`，按其中
  `abilities[].ref` 载入真实实现并注册——等价于生产态「宿主读 `capability.json.includes.plugins`
  列出的插件、按各自 manifest 注册」，但 `manifests/` 可写、不触碰冻结的 `web/`。
  把一份 plugin-manifest 丢进 `host/manifests/` 即完成插件接入，无需改宿主代码。
- **三种插件通道**（`manifest.transport.type`）：`local`（进程内 ref 载入实现）/ `http`（STEPX 两段式）/
  `mcp`（**MCP 协议，对接真实插件**）。三者在上层的 search/exec/超时/参数校验语义完全一致，
  差异只在「能力实现从哪来」。`mcp` 通道有两种接线：`mode:"stdio"`（宿主一条命令拉起插件进程，
  进程随宿主生死、无需 token——插件的真实形态）与 `mode:"http"`（独立长驻服务 + Bearer）。
  能力经插件 `tools/list` 发现后映射为与进程内能力同构的对象；
  只暴露清单声明的能力（插件多暴露的工具不自动进宿主面），清单声明了插件没暴露的能力直接报错（D3-D-008 / D-009）。
  注册入口因需网络往返/进程启动而**异步**：`await registry.registerAll()`；`await registry.close()` 收尾（关掉 stdio 子进程）。
- **插件接入语义（D-011）**：同一 `pluginId` 可有多份清单（真身 MCP + 替身 local）→ 注册时按通道偏好 **mcp > http > local** 逐个尝试，**真身优先、替身兜底**；真身不可达（插件没装/清单没配）→ **警告并退到替身**，宿主其余能力不受影响（插件是可选组件）；降级原因会记在诊断输出里。
- 约束：零依赖、不修改冻结 `web/`；MCP 的 Bearer token 只从环境变量（`transport.tokenEnv`）读，不入库。

端到端自检（从 `manifests/` 自动发现 str-agent 插件 + 真实 exec `stragent_*` 导入/列画像/分组聚合/行溯源 + MCP 通道段）：

```cmd
node test\host-check.js
```

跨仓契约漂移检查（比对插件真实金标与宿主能力面；路径随设备而异，从命令行传入）：

```cmd
node test\contract-drift.js <str-agent 仓路径>
```

对接**真实插件进程**的端到端（stdio 接线；插件需先构建出发行包）：

```cmd
node test\real-plugin-check.js <插件发行包 bin 路径>
node test\real-plugin-check.js --plugin-manifest <插件自带清单路径>
```

**一键闸门**（一次跑出全绿结论：**十七道**自足门禁 + 跨仓漂移 + 真实插件端到端）：

```cmd
node test\gates.js
node test\gates.js --plugin <str-agent 仓路径> --plugin-bin <插件发行包 bin 路径>
```

> 十七道 = 契约校验 / 能力口径 / 宿主运行时 / 能力面体检 / 控制台契约 / 数据集落盘 / **智能体链路** / **回环鉴权** / **模型循环** / **模型通道** / **Studio 应用内登录** / **运行指标与诊断包** / **多格式输入输出** / **平台件判据** / **加密分享** / **流式帧契约** / **模型接入自证**。
> 道数不变而腿会变多：**契约校验（validate.js）自 D3-D-048 起多一节 [4] 录制件对账**（快照 ↔ 样例清单 ↔ 出厂真身清单，8 种变异形状自证），**能力面体检自同批起多一节体检 5b 档案面**（`agents[]` 逐字段对账 + 登记表闭合，六种形状自证）。加一节而不是加一道，是因为全线文档与闸门汇总口径都写死"十二道"——**要的是常态执行，不是编号**。**批 F 是这条原则的一次例外，且理由写在明处**：多格式输入与多格式输出是两条**独立的产品面**（读文件进收件箱 / 落文件出 outbox），夹具互不共享（一边要造 xlsx / docx / ods 字节，一边要回读自己写出的 docx / xlsx），放进任何既有门禁都会让那道门禁的主判据与它抢篇幅——所以新增 `format-check.js` 作为第十三道，而不是塞进某一节。**批 G 同理**：会话/插件配置/流式/加密分享是平台件，判据必须能在 JVM/Node 里真跑，所以新增 `infra-check.js`（第十四道）与 `share-crypto-check.js`（第十五道），而不是塞进既有门禁的某一节。**批 I 同理**：`/exec/stream` 的帧契约是传输面自己的协议（原文可拼接 / 修复只对累计文本 / `done` 可落地 / 失败可归因），判据与能力行为不共享夹具，所以新增 `stream-check.js` 作为第十六道。**批 M-6 同理**：模型角色三档与接入自证是一面自己的契约（声明只有一份 / 候选上限写死 / **三态不许并档** / 装配层"没就绪就不发请求"），判据既不共享能力夹具也不与通道场景重迭，所以新增 `model-verify-check.js` 作为第十七道——**道数是现值，不是常青值**：它一变，D6 §2.1、两份 README、D8、memory/INDEX 那几处口径要同批回正（四同步），别让文档停在"十六道"上继续被下一批当尺子。
> 道数**现取末行**，别抄某一日的数：2026-11-12 现跑 **17/17 通过 ✓、0 道不作数**（`gates_exit=0`）；2026-10-31 批 I 那日是 16/16（`android/build/i-gates-1.txt`）；2026-10-27 深夜是 12/12。各道清单的权威 = `stepx/test/gates.js` 里的 `run(` 行 |
> 改过任何"读源码做锚点"的判据之后，再跑一次整树 CRLF 仿真：`node ../android/crlf-probe.mjs`（装配一份"全新克隆 + `core.autocrlf=true`"的树并跑全套 `gates.js`，默认 16/16；三个装配坑——缺 `.gitignore`、探针树必须自成一个 git 仓、`stepx/.data` 不许跟着复制——已固化在脚本里，装配失败用 exit 2 与门禁失败的 exit 1 分开，**别再手工复制树**，**D5-T-133**）。

> CI 已接同一套：`.gitea/workflows/gates.yml`（跨仓两项按 runner 变量开关自动跳过）。

**应用级模拟**（像真实调用方那样用一遍这个应用：发现能力 → 完整分析动线 → 错误路径 → 插件面）：

```cmd
node test\simulate-app.js
node test\simulate-app.js --real-plugin
```

**界面验收（改界面时的默认出口，一条命令，不再手开浏览器）**：

```cmd
node test\browser-check.js --list
node test\browser-check.js narrow-switch delete-clears-chip
set SHOT=1 && node test\browser-check.js
```

十个场景覆盖：单栏点栏 / 动线跟随 / 键盘换栏 / 宽屏不该有切换条 / 删除后不留陈旧编号 / 空态要看得见 / 必填要就地指出 / 失败要看得见 / **文字对比度实测** / **点表头排序实测**（声明为数的列按数值序、空值恒末尾、同值稳定、第三态回返回顺序、`aria-sort` 只落被点那列；点能力目录只许 `clickName` 按名开头——目录条目是"方法名+描述"，按包含会选中描述里提到那个名字的另一条能力，D5-T-030）。判读全在 Node 侧，探针页只回传原始观察值。**改界面的验收口径 = 往 `CASES` 里加一条场景数据**（视口 + 步骤 + 期望），而不是加工具代码。无浏览器或没有回传 ⇒ 判红并以退出码 1 结束，不静默跳过。

**改颜色之前先问尺子**：动 `console/app.css` 里任何一处 `color` / `background`，先跑 `node test\console-check.js`（第 16 类静态盘整份样式表，CI 每次都跑），再跑 `node test\browser-check.js text-contrast-aa`（实测真实渲染）。两处都吃同一份 `test/contrast-ruler.js`——产品代码里出现第二份对比度算式直接判红（D3-D-028）。"看起来挺清楚"不算结论：本轮就是靠这把尺子量出上下文行 **2.86:1**（一帧 308 处文字里 105 处）与热力第 4 档白字 **4.30:1**，而此前所有闸门都是绿的。

**控制台排版量测**（改版面/断点/滚动之后跑一遍；它要真浏览器，所以不进 `gates.js`——闸门那边守写法，这里验结果）：

```cmd
node test\geometry-probe.js
node test\geometry-probe.js 900x700 760x700
set SHOT=1 && node test\geometry-probe.js
```

> 两个工具都自起自停（核对 `/health.pid` 是自己 spawn 的孩子）、数据集落进临时目录并在退出时删除，探针页只在运行期间存在于 `console/` 下、跑完即删；量排版默认五视口全绿退出 0，**某个视口没回传也判红**（取不到 ≠ 没问题）。浏览器可执行文件用 `DATAINSIGHT_BROWSER` 指定，默认找本机 Edge/Chrome。浏览器那一段的写法只有 `test/browser-driver.js` 一份——四个机器事实见 D6 §2.6（`--dump-dom` 返回 0 字节、Git Bash 直调 `msedge.exe` 静默不出图、每档要全新 profile、主进程退出 ≠ 现场干净）。

> 宿主落位已确定：`web/capability.json.includes.plugins` 保留为冻结契约的形状参考（不写入）；生产态插件登记权威源为仓库根的 `DataInsight.capability.json`（与 capability 槽位同形状，已被 `registerAll()` 加载，当前登记 `str_agent`）。无需解冻 web/。命名空间上，str-agent 自主拥有 `stragent_*`，宿主运行时按 manifest 声明的 method 分发，不与宿主 `insight_*` 耦合。

## 契约速览（§3）

- 两段式：先 `POST /search {query}` 发现，再 `POST /exec {method, params}` 执行，不得跳步或臆造 method 名
- 成功 `{ok:true, result}`；失败 `{ok:false, error:"可读中文"}`；契约层失败也回 HTTP 200
- **能力面只有一个**（D3-D-034）：`/search` 的 `results[]` 里宿主能力（`insight_*`）与插件能力（`stragent_*`）同构并列，
  `/exec` 走同一条分发；调用方不必为插件写特例，插件换实现（真身 MCP ↔ 替身 local）调用方一行不改
- `/search` 另带 `agents[]`（插件清单声明的**智能体档案**：id/name/summary/tools/focus/reportMethod/followupMethod + kind/systemPrompt/model/temperature/maxSteps；`focus` 由 `tools` 派生并带 `focusSource`，未声明的新字段交空值——宿主不替插件把档案补齐，D3-D-047）与 `plugins[]`（已注册插件）；
  每条能力另带 `displayName`（面向用户的中文名）与 `surface`（界面落位 `catalog`/`builtin`/`agent`，缺省 `catalog`）。
  **返回体加键不破坏契约**（与"多余参数忽略"同理，旧调用方忽略未知键即可）
- `/health` 的 `abilities` 是能力面**总数**（宿主 + 插件），另给 `hostAbilities` / `pluginAbilities` / `agents` 分项
- 多余参数忽略不报错；`type/enum/required` 违反返回结构化中文错误
- 批量能力必须分页 + 总量字段（`{total, returned, items}`）
- 危险操作必须显式确认标记：能力声明 `confirmRequired: true` ⇒ 运行时（`/exec` 与插件分发）在派发前按声明拦截，能力内部再自护一层；**按声明拦、不按方法名**（夹具 `demo_delete_file` 未声明故行为不变，即反证；产品侧真身 `insight_delete_dataset`）

## 新增能力的流程

1. 复制 `abilities/_template.js`，改文件名（去掉 `_` 前缀）
2. 填四要素：`method`（`模块_动作_对象`，全局唯一、发布后不可改）、`description`（§3.6 四要素：做什么/场景/参数与缺省/返回）、`inputSchema`（参数描述用「作用/缺省处理/例值」三段式）、`timeout`（按最坏耗时）
3. 再声明**给人看的两件事**（D3-D-034）：`displayName`（中文名，界面卡片标题；不写就等于把标题让给方法名）与 `keywords`（发现词，检索面 = method + description + keywords）；只有"数据进出类基础动作"或"智能体自己用的工具"才需要改 `surface`（缺省 `catalog` 即进能力目录）
4. 保存即热加载；`timeout` 判死线、分页上限、确认标记都在 mock 侧先行验证
5. `node test\checklist.js` 全绿后，再跑 `node test\gates.js`（十七道）；智能体相关改动另跑 `node test\agent-check.js`。之后进 §8.2 模拟器验证

## 覆盖与不覆盖

`checklist.js` 自动覆盖 §8.4 中的：空参数、多余参数、错误类型、必填缺失、枚举越界、
超时边界、并发调用、大结果截断、危险操作无确认拒绝、发现检索命中；
外加 DataInsight 专项断言（条数随能力增长，现取 `checklist.js` 末行）：导入口径、幂等
datasetId、count/missing 口径（手工验算
均值 860 = 4300/5）、占比分母（2000/4300）、avg 模式 share=null、行号溯源、
分页上限、未知数据集、空表/类型错误拒绝，以及维度交叉 6 条（格子值与行数、
全体行均 4300÷5=860、行数不足门槛不评选行均最高、自动挑选第二维度、
limit 截断不改变真实格子数、维度/指标类型错与维度重复被拒）。断言用的是手工算出的精确值，
统计代码一旦回归这些数会立刻红。

最后一类是**承诺↔实现**：每条 `insight_*` 产品能力各真调一次，把描述里 `返回 {…}`
声明的顶层键逐个对到真实返回上（解析在 `lib/desc-shape.js`，只取第一层、`?` 算可选）。
描述解析不出承诺键、或 `/search` 里出现没进核对表的新能力，都直接判失败——否则这张网会
"全绿"只是因为没人承诺过任何东西。判据自身也带反证（实现少给一个键、描述多塞一个键，
都必须报出来）。上线第一跑就抓到 `insight_summarize_dataset` 许 `datasetId` 给 `dataset`
（详见 D5-T-015）。

不覆盖（依赖真机/权限/中继通道，留给 §8.2/§8.3 人工过）：
权限缺失文案、电脑离线降级。

## 边界与约定

- 本服务只绑 `127.0.0.1`；不产生任何公网可达地址（§7 第 5 条）
- 目录内**不放**密钥、真实 IP、账户信息（§7 第 2 条）
- 与 `../web` 工程相互独立：不要在 web 源码里引用本环境地址
  （web 有交付门禁，扫到假 URL 会拦），也不要把 DataInsight 的源码塞进本目录。
  若 DataInsight 之后要声明能力，能力文件同样写在 `abilities/`，随 App 侧再发布。
