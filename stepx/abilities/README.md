# stepx/abilities — 能力目录

本目录存放「宿主↔插件契约」下的能力实现。**两类产品/示例能力 + 一类插件替身刻意分开**，避免产品能力被示例夹具或插件替身污染命名空间：

## 1. 产品能力（`insight_*`，宿主直接服务）

| 文件 | method | 说明 |
|---|---|---|
| `insight_import_table.js` | `insight_import_table` | 导入 CSV/TSV 为数据集（幂等，返回 `ds_` 前缀 id） |
| `insight_list_datasets.js` | `insight_list_datasets` | 本机数据集盘点/找回（只读、不改 LRU 记账，带 `store` 存储实况） |
| `insight_get_column_profile.js` | `insight_get_column_profile` | 单列 / 全列画像（count/missing/均值/分位数/distinct 等） |
| `insight_get_group_aggregate.js` | `insight_get_group_aggregate` | 分组聚合（sum/avg + 占比/分母口径） |
| `insight_get_cross_tab.js` | `insight_get_cross_tab` | 维度交叉 + 行均（两维格子、行均、行数门槛口径） |
| `insight_get_group_trend.js` | `insight_get_group_trend` | 分组月度走势（日历月滚动基线 + 连续走弱段） |
| `insight_scan_anomalies.js` | `insight_scan_anomalies` | 异常自动扫描（六类确定性检测 + 自适应阈值 + 归因 + `evidenceRows`） |
| `insight_filter_rows.js` | `insight_filter_rows` | 按条件筛选行（多条件 AND，`matched` 为真实命中总数） |
| `insight_list_rows.js` | `insight_list_rows` | 行级溯源（行号、分页、上限 50） |
| `insight_export_table.js` | `insight_export_table` | 导出 CSV/TSV（自动引号转义） |
| `insight_summarize_dataset.js` | `insight_summarize_dataset` | 一页式数据集概要 |
| `insight_delete_dataset.js` | `insight_delete_dataset` | 删除一份数据集（**危险操作**：声明 `confirmRequired`，运行时 + 能力两层按声明拦截；同步删盘上文件） |

这 12 条 `insight_*` 是**宿主自身的产品能力契约**（冻结 web/ 参考实现的基线 + 本仓 mock 实现），在宿主侧 `发布后不可改名`。`str-agent` 是独立插件仓（现形态 JVM 插件库 + 无头 MCP 桥，D3-D-009）**自主拥有 `stragent_*` 命名空间**（互不复用契约名），宿主运行时按插件 manifest 声明的 method 分发，二者并存、互不耦合——插件侧契约见下方 `_str_agent_dev/` 与 `host/manifests/str-agent.json`。

## 2. 插件开发替身（`_str_agent_dev/`，仅本地运行时自测）

`str-agent` 是独立插件仓（现形态：JVM 插件库 + 无头 MCP 桥进程，`com.stragent`）。为让宿主运行时在**无插件进程**时也能按插件的 `stragent_*` 线协议真实执行（证明模型可跑通），这里放 4 个 DEV 替身，逻辑均委托给宿主对应的 `insight_*` 实现（口径单一事实源）：

| 文件 | method | 委托口径 |
|---|---|---|
| `stragent_import_table.js` | `stragent_import_table` | `insight_import_table` |
| `stragent_get_column_profile.js` | `stragent_get_column_profile` | `insight_get_column_profile` |
| `stragent_get_group_aggregate.js` | `stragent_get_group_aggregate` | `insight_get_group_aggregate` |
| `stragent_list_rows.js` | `stragent_list_rows` | `insight_list_rows` |

这些替身**不是产品能力**：因置于 `_` 前缀目录，不会被 `server.js` / `validate.js` 当作宿主产品能力扫描；仅由 `host/registry.js` 经 `host/manifests/str-agent.json` 的 `ref` 显式加载，用于 `host-check.js` 端到端自检。接入真实插件后，宿主改走 `transport.type:"mcp"` 通道（stdio/http 接线），本目录替身仅作无插件进程时的兜底。

## 3. 示例夹具（`examples/`，仅用于契约协议自测）

`examples/` 下是通用协议测试夹具，**不属产品能力**，仅供本地 mock 与 `test/checklist.js` 验证协议行为：

- `demo_delete_file.js` — 危险操作二次确认（缺 `confirm=true` 拒绝）
- `demo_list_items.js` — 分页 / 大结果截断 / 枚举越界
- `demo_slow_echo.js` — 超时边界（声明 1s，内部延迟 1.2s）
- `yourmodule_get_status.js` — 最小可用样例（无参）

## 4. 模板

- `_template.js`（下划线前缀，**不参与加载**）— 编写新能力的脚手架，复制后改名即可。

## 加载规则

`server.js` 与 `contract/validate.js` 均**递归**扫描本目录（含子目录），但跳过 `_` 前缀的文件与目录。因此：

- 产品能力放根目录，示例放 `examples/`，插件替身放 `_str_agent_dev/`；
- 产品能力与示例运行时会被加载与校验；`_str_agent_dev/` 的替身仅供宿主运行时按 manifest 的 `ref` 显式加载（不参与宿主产品能力扫描）；
- 新增产品能力直接丢一个 `.js`（非 `_` 前缀）即可，保存即热加载，无需改宿主代码。
