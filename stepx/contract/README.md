# STEPX Neo · 宿主↔插件接入契约（DataInsight 预留接口）

> 定位：在「万物皆插件」架构下，`str-agent`（Android 主工程）是**可随时接入本项目的插件**；`DataInsight` 是**宿主（host）**。本目录定义宿主与插件之间的**权威契约边界**——即本项目为插件预留的接入接口。
>
> 本契约不修改冻结的 `web/`（其 `capability.json` 与 `src/shared/bridge` 已隐含能力/插件模型），而是把接口落成可机器校验的 Schema + 规范，使 `str-agent` 上线前即可自检是否符合。

## 1. 三层接口模型

```
┌─────────────────────────── DataInsight（宿主） ───────────────────────────┐
│                                                                           │
│  web/ (Web 参考实现，冻结)                                                │
│    ├─ capability.json ............ "includes": { "plugins": [],           │
│    │                                 "connectors": [] }  ← 插件注册槽位  │
│    └─ src/shared/bridge/types.ts .. 原生能力桥类型（插件运行的底层 SDK）  │
│                                                                           │
│  stepx/ (可开发 · 契约测试环境)                                            │
│    ├─ server.js ............... 能力协议 mock（/search → /exec → /health）│
│    ├─ abilities/*.js .......... 能力声明（契约单元，见 §2）               │
│    └─ contract/  ← 本目录                                                     │
│        ├─ ability.schema.json ............ 单个能力声明契约               │
│        ├─ plugin-manifest.schema.json ..... 插件注册清单契约             │
│        ├─ sample-plugin-manifest.str-agent.json ... str-agent 接入样例   │
│        └─ validate.js ..................... 零依赖校验器（证明接口可满足）│
└───────────────────────────────────────────────────────────────────────────┘
        ▲ 经原生桥 / http / MCP 接入
┌─────── str-agent（插件 · 独立仓） ───────┐
│  MCP 桥（127.0.0.1:7787/mcp，JSON-RPC）  │ ← 真实插件通道（tools/list + tools/call）
│  StrAgentAbilityService (ACTION_EXEC)    │ ← Android 原生能力入口（进程内）
│  复用 ToolRegistry / PluginManifest      │
└─────────────────────────────────────────┘
```

**关键结论**：宿主侧接口已经存在（`capability.json` 的 `plugins` 槽位 + `bridge` 原生桥 + `stepx` 的 search/exec 协议）。所谓「预留接口」= 把这套接口**正式化、可校验**——本目录即承担此职责，且不触碰冻结代码。

## 2. 能力声明契约（ability.schema.json）

每个能力是一个对象，由 `abilities/*.js` 的 `module.exports` 提供（可导出单对象或数组）。字段：

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `method` | string | `^[a-z][a-z0-9]*(_[a-z0-9]+)+$` | `<模块>_<动作>_<对象>`，全小写；**全局唯一；发布后不可改名**（否则破坏调用方契约） |
| `description` | string | 非空 | §3.6 四要素：做什么 / 场景 / 参数与缺省 / 返回 |
| `keywords` | string[] | 可选但**强烈建议** | **调用方会用的自然语言发现词**（如「溯源」「概要」「交叉」）。宿主检索在 `method + description + keywords` 上匹配——发现词要显式声明，否则只能靠描述措辞碰巧命中（不可测，M3-C-015） |
| `inputSchema` | object | `type:"object"` + `properties` + `required[]` | 「作用/缺省处理/例值」三段式；多余参数宿主侧**忽略而非报错** |
| `timeout` | number | `> 0` | 秒；最坏耗时声明，档位 15/30/60/150；超时后平台判失败且不重试 |
| `execType` | enum | `LOCAL`/`REMOTE`/`CLOUD` | 涉及本机硬件/文件/系统设置的必须 `LOCAL` |
| `confirmRequired` | boolean | 可选 | 向后兼容位：`true` 等价于 `riskLevel:"medium"`。新能力请直接写 `riskLevel` |
| `riskLevel` | enum | 可选 | `low`/`medium`/`high`（D5-T-197 三级风险体系）。low=不需确认；medium=需 confirm=true；high=需 confirm=true 且 confirmId 匹配资源标识参数。优先于 `confirmRequired` |
| `idKey` | string | 可选 | `riskLevel=high` 时指明哪个参数是资源标识（confirmId 必须与之匹配）；缺省取第一个 string 类型参数 |
| `exec` | function | 可选 | mock 阶段不写 → 宿主回 `{status:'mock'}`；抛 `Error('中文')` → `{ok:false,error}` |

完整 JSON Schema 见 [`ability.schema.json`](./ability.schema.json)。

## 3. 能力协议（宿主↔插件运行时）

协议与 `stepx/server.js` 完全一致（宿主侧能力与 `local` 通道插件须实现同款语义）：

1. **两段式**：先 `POST /search {query}` 发现能力，再 `POST /exec {method, params}` 执行。**不得跳步或臆造 method 名**。
2. **成功** `{ok:true, result}`；**契约层失败** `{ok:false, error:"可读中文"}`；二者均回 **HTTP 200**。
3. 仅当请求体本身不可解析才回 **4xx**（传输层问题）。
4. 批量能力必须分页 + 返回总量字段 `{total, returned, items}`。
5. 危险操作（`riskLevel=medium/high` 或 `confirmRequired:true`）无确认标记必须拒绝。`high` 还要求 `confirmId` 匹配资源编号。
6. `GET /health` 探活。
7. **失败可带机器可判的 `code`**（可选字段，D3-D-043）：`{ok:false, error:"可读中文", code:"needs_login"}`。
   取值固定为这套登记表，**出现表外的值即判红**：

   | `code` | 含义 | 谁发出 |
   |---|---|---|
   | `not_yet` | 接口在、实现不在（本版不提供） | 预留：如「应用作为被调方」那条方向的能力 |
   | `unknown_method` | method 未经 `/search` 发现 | 宿主 `execAny` |
   | `invalid_params` | 参数校验/确认闸门/缺 `method` 不通过 | 宿主 `execAny` |
   | `timeout` | 超过能力声明的 `timeout` | 宿主 `withTimeout` |
   | `unauthorized` | 设备内回环鉴权没过（缺令牌/签名不符/重放） | 宿主鉴权层（回 **HTTP 401**） |
   | `needs_login` | 需要用户凭据但没有（如未登录模型后端） | 模型通道 |
   | `model_unavailable` | 有凭据但模型这条路不通（401/过期/配额/网络） | 模型通道 |

   三条口径：
   - **`error` 仍是可读中文且必须存在**——`code` 是加给机器看的补充，不是替换。老调用方只读 `error` 一个字都不用改（向后兼容）。
   - **`code` 是协议级概念，不写进 `ability.schema.json`、也不经 `publicShape` 声明**。理由与体检⑤同源：逐能力声明要把同一套值写进真身（MCP）清单与替身能力文件两处，而「两处各写一套 ⇒ 真身可达时界面悄悄换一副样子」正是⑤要防的缺陷形状。界面要显示"本版不提供"，**从调用结果里的 `code` 得知**，不靠预声明。
   - **同一触发条件在两条通道上必须回同一个 `code`**（`checklist.js` 有这条一致性判据）。否则插件可达与否会改变调用方看到的失败种类，而调用方无从判断该重试还是该问用户。
   - 错误文案**不得含凭据**（令牌、cookie、API Key）：拿到一条错误串等于拿到凭据的事不允许发生。

> **4xx 的两个例外（诚实记录）**：规则 3 原本只允许"请求体不可解析"回 4xx。现在多一个：
> **鉴权不过回 401**（`{ok:false, error, code:"unauthorized"}`）。它不是契约层失败而是**传输层被拒**——
> 请求根本没被执行，用 200 表达会把"没权限"混进"跑过了但失败"里，调用方无法区分该重试还是该放弃。
> `GET /health` 与 `GET /console` 不在保护面内（脚手架靠 /health 自证进程身份，见 D5-T-013）。

> **例外（诚实记录）**：`str-agent` 插件的真实通道是 **MCP Streamable HTTP**（JSON-RPC 2.0 的 `tools/list` + `tools/call`），
> 不是本节的 STEPX 两段式。宿主已为此新增 `transport.type:"mcp"` 通道并做语义对齐：
> 上层的「先发现后执行、参数校验、超时判死线、失败回可读中文错误」在两条通道上保持一致（D3-D-008）。
> MCP 通道的原始协议形状以插件仓 `McpBridge.kt` 为准。

## 4. 插件注册契约（plugin-manifest.schema.json）

插件向宿主 `capability.json.includes.plugins` 槽位登记时，须满足本清单形状：

| 字段 | 约束 | 说明 |
|---|---|---|
| `pluginId` | `<模块>_<…>` 规则 | 全局唯一，建议与能力 method 的 `<模块>` 段一致 |
| `name` / `version` | `版本` 三段式 `x.y.z` | 展示名 + 语义版本（宿主据此判兼容） |
| `host` | 固定 `"DataInsight"` | 面向宿主 |
| `transport` | `type:"local"\|"http"\|"mcp"` | `local`=进程内按 `abilities[].ref` 载入实现（宿主实现 / DEV 替身）；`http`=经 `baseUrl` 调 STEPX 两段式服务（`/search`+`/exec`）；`mcp`=经 MCP 协议调**真实插件**，两种接线见下 |
| `abilities[]` | 非空，每项含 `method` | 插件提供的能力清单；`local` 通道另需 `ref`（进程内实现文件），`mcp` 通道不需要（实现在插件侧，由插件 `tools/list` 发现） |

**`mcp` 通道的两种接线**（`transport.mode`）：
| mode | 字段 | 形态 |
|---|---|---|
| `http`（默认） | `baseUrl` + `mcpPath`（可选）+ `tokenEnv`（可选） | 独立长驻服务（如 `http://127.0.0.1:7787/mcp`），Bearer token 只从环境变量读 |
| `stdio` | 启动方式二选一：**`pluginManifest`**（读插件自带清单）或 `command` + `args`（宿主自己写） | 宿主一条命令拉起插件进程，进程随宿主生死，**不做 Bearer**（进程边界即信任边界）——这是插件的真实形态 |

两种接线都可用 `transport.discoveryTimeoutMs` 收紧**发现阶段**的等待（缺省 8000ms，宿主一律夹进
`[50, 60000]`）：对端接了请求却不回时，到点取消本轮请求、只收尾本轮拉起的插件进程，并把原因上抛——
清单里没有任何写法能表达"无限等待"。执行阶段的超时不看这一项，看 `abilities[].timeout`。

**读插件自带清单（推荐）**：`transport.pluginManifest` 指向插件仓的 `.zcode-plugin/plugin.json`，
宿主从其 `mcpServers` 段取启动规格（`command`/`args`/`env`），并解析占位符：
`${*_ROOT}` → 插件根目录（路径推导）；`${其他大写名}` → **环境变量**（如 `${STR_AGENT_PLUGIN_MANIFEST}` → 清单路径）。
好处：**启动契约归插件所有**——插件改了启动方式，宿主自动跟随，两仓不必各抄一份命令。

**能力级依赖**：`abilities[].requiresEnv` 声明该能力需要的环境变量（如 agent 工具需要模型 Key 的
`STRAGENT_API_KEY`）。宿主在**调用前**检查，缺失即返回可读错误——不去打扰插件，也不假装成功；
密钥只从环境注入，宿主不落盘、不代管。

**结果规范化**：`abilities[].resultPolicy`（`maxChars` / `overflowHint`）——agent 类能力（报告/追问）
返回长文本时，由宿主统一截断并附指引（如「全文已由插件保存，可用 `stragent_ask_followup` 继续追问」），
守住「扁平 JSON」约定，不把大 blob 塞进能力返回值。

**真身与替身（同一 pluginId 多清单）**：`host/manifests/` 里可以有同一 `pluginId` 的两份清单——
真身（`transport.type:"mcp"`）与替身（`transport.type:"local"`，进程内 DEV 替身）。宿主按通道偏好
**mcp > http > local** 逐个尝试，第一个装载成功的即用；全失败则**警告并跳过该插件**——
插件是可选组件，宿主其余能力照常可用（D3-D-011）。

完整 JSON Schema 见 [`plugin-manifest.schema.json`](./plugin-manifest.schema.json)；str-agent 接入样例见
[`sample-plugin-manifest.str-agent.json`](./sample-plugin-manifest.str-agent.json)（`local` 通道）、
[`sample-plugin-manifest.str-agent-mcp.json`](./sample-plugin-manifest.str-agent-mcp.json)（`mcp` + http 通道）与
[`sample-plugin-manifest.str-agent-agent-tools.json`](./sample-plugin-manifest.str-agent-agent-tools.json)（**opt-in 含 agent 工具**）。

## 5. str-agent 如何接入（对接清单）

1. 在 `str-agent` 内实现能力（当前 4 条：`stragent_import_table` / `stragent_get_column_profile` / `stragent_get_group_aggregate` / `stragent_list_rows`）——**命名空间由 str-agent 自主拥有**（互不复用宿主 `insight_*` 命名），统计口径与 `stepx/abilities/insight_*.js` 对齐。
2. 暴露接入通道，宿主侧三种都支持：
   - **接线 A · stdio（推荐，插件的真实形态）**：插件以无头 MCP 桥进程形态提供能力，宿主一条命令拉起它。启动方式建议由宿主**读插件自带清单**（`transport.pluginManifest` 指向 `.zcode-plugin/plugin.json`）——启动契约归插件所有，插件改了宿主自动跟随。
   - **接线 B · http**：插件作为独立长驻服务起 MCP 桥（`http://127.0.0.1:7787/mcp`，Bearer 鉴权）。宿主按 `transport.type:"mcp"` + `mode:"http"` 接入，token 从 `tokenEnv` 指向的环境变量读（**不入库**）。
   - **接线 C · local（无插件进程时的协议替身）**：本仓 `host/manifests/str-agent.json` 声明 `transport.type:"local"`，`abilities[].ref` 指向 `abilities/_str_agent_dev/` 的 DEV 替身（委托宿主 `insight_*` 口径），让宿主在无插件时也能按 `stragent_*` 线协议真实执行。
3. 提供一份满足 §4 的插件清单，登记进宿主生产态登记源（仓库根 `DataInsight.capability.json` 的 `includes.plugins` 槽位）。
4. 接入前用本目录 `validate.js` 自检；跨仓能力声明是否漂移用 `stepx/test/contract-drift.js <str-agent 仓路径>` 检查：
   ```cmd
   node stepx/contract/validate.js
   node stepx/test/contract-drift.js <str-agent 仓路径>
   ```

## 6. 校验

```cmd
node stepx/contract/validate.js
```

校验器零依赖，断言 `abilities/*.js` 是否符合 `ability.schema.json`、`sample-plugin-manifest.*.json` 是否符合 `plugin-manifest.schema.json`，全部通过退出码 0。配合 `stepx/test/checklist.js`（§8.4 契约清单）共同作为插件接入前的契约闸门。

## 7. 约束与边界

- 本目录**不引入任何第三方依赖**（stepx 全栈铁律「无依赖」）；完整 JSON Schema 可在允许依赖时由 ajv 直接消费。
- **不修改冻结的 `web/`**：`capability.json` 与 `bridge/types.ts` 仅作为接口溯源，不在本仓库改动。
- 本契约是「预留接口」的**最小权威定义**；能力的真实统计口径以 `stepx/abilities/insight_*.js`（复用 `insight-lib.cjs`）为唯一事实源。
