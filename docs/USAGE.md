# DataInsight 使用指南

> **元信息（手册 §6.1 八字段；本包合并版）**
> **创建日期**：2026-10-25（本版重整：2026-12-03）
> **当前状态**：维护中
> **权威范围**：PC 控制台与安卓端使用流程、能力清单与调用方式、结果与退出码解读、限制与 FAQ
> **不是权威**：安装构建与出包（`OPERATIONS.md`）、参数默认值与能力描述（`stepx/abilities/*` 声明与 `stepx/README.md` 能力表）、故障根因（`TROUBLESHOOTING.md`）
> **所有者**：宿主工程维护会话（单人项目 · 角色名）
> **复核期限**：2026-12-31（常用层 30 天）
> **主导模式**：操作指南
> **上次复核**：2026-12-03

## 1. 前置与启动

- 环境：Windows；Node 22+；`stepx/` 零依赖，无需 `npm install`。
- 启动控制台：

```powershell
# Windows PowerShell，仓库根目录
node stepx/server.js
# 浏览器打开 http://127.0.0.1:7788/console/
```

- 成功标志：能力目录出现；`GET /health` 返回 `ok`，能力条数与 `/search` 一致。
- 端口被占用时用 `STEPX_PORT` 覆盖；非法值退回默认，不静默换端口。

## 2. PC 控制台动线

1. **选能力**：目录按 `displayName`（中文名）显示，可搜 method / 描述 / `keywords`。
2. **填参**：表单由能力 `inputSchema` 自动生成；新增能力不需要改前端。表单旁「示例」按钮填一份小样例。
3. **执行**：`POST /exec` 返回 `{ok,result}` 或 `{ok:false,error,code}`（HTTP 状态码恒 200）。
4. **读结果**：按返回形状自动选三视图——JSON / 表格 / 图表；行类结果按能力声明的 `columnList` 摊平；证据行可「回查」到原始行号。
5. **动线连续**：上一步产出的 `datasetId` 自动成为下一步输入；「找回数据」可从数据集清单里采用一份。
6. **状态条**：顶栏按 `/health` 的 `store` / `knowledge` / 模型块显示存储实况、知识包数量与模型通道；旧进程缺块时如实显示「存储状态未知」。
7. **窄屏**：≤760px 为单栏 + 顶部切换条，一次只在屏一块面板。

## 3. 能力清单（14 条 `insight_*`）

> method / 中文名 / 落位是能力声明的一部分；**完整契约口径（返回键、边界、错误）以 `stepx/README.md` 能力表与 `stepx/abilities/*` 声明为准**。条数现取：`ls stepx/abilities/insight_*.js | wc -l`。

| method | 中文名 | 落位 | 用途 |
|---|---|---|---|
| `insight_import_table` | 导入表格 | `builtin` | 导入 CSV/TSV 文本，返回数据集编号（内容 sha256，幂等） |
| `insight_import_file` | 从文件导入表格 | `builtin` | 从本机文件导入 xlsx/xlsm、csv/tsv/txt、json、ods/fods、docx、html、md |
| `insight_export_file` | 导出为文件 | `builtin` | 导出 md/html/docx/xlsx/csv/tsv/json 真文件，只返回文件名 |
| `insight_list_datasets` | 数据集清单 | `builtin` | 列出并检索本机数据集，带存储实况 |
| `insight_delete_dataset` | 删除数据集 | `builtin` | 删除数据集（危险操作，需 `confirm:true`） |
| `insight_get_column_profile` | 列画像 | `catalog` | 均值/样本量/分位数/高频值 |
| `insight_get_group_aggregate` | 分组聚合 | `catalog` | 文本维度 × 数值指标分组聚合 |
| `insight_get_cross_tab` | 交叉分析 | `catalog` | 两个文本维度交叉成格子 + 行均 |
| `insight_get_group_trend` | 趋势分析 | `catalog` | 分组月度走势：滚动基线 + 连续走弱段 |
| `insight_scan_anomalies` | 异常扫描 | `catalog` | 时序突变 / 结构突变 / 时间缺口 / 序列塌陷 / 疑似主键重复 / 负值 |
| `insight_filter_rows` | 数据行筛选 | `catalog` | 多条件 AND 筛选，row 保留原始行号 |
| `insight_list_rows` | 数据行浏览 | `catalog` | 原始行分页（row=数据行号，溯源用） |
| `insight_export_table` | 导出表格 | `builtin` | 数据集还原为 CSV/TSV 文本 |
| `insight_summarize_dataset` | 数据概览 | `catalog` | 行/列/有效行/密度 + 每列画像 |

插件能力命名空间 `stragent_*`：`stragent_generate_report`（出报告）与 `stragent_ask_followup`（追问）。`builtin` 能力不在能力目录单列，入口在安卓端数据集页与报告页；控制台照旧摆在目录里。

## 4. 导入导出的边界

| 项 | 限制 / 行为 |
|---|---|
| 导入行数 | 单次最多 10000 行；超了如实截断并写 `notes` |
| 导入文件大小 | 读之前先量大小，上限 25MB |
| 导入列数 | 上限 512；超了如实截断 |
| 路径 | `path` 只收相对路径；绝对路径 / 盘符 / `..` / 越出工作目录四类拒绝 |
| 拒绝格式 | xls / et / numbers 点名说原因并引导「另存为 xlsx / csv」；PDF 按文字层提取，扫描件需先 OCR |
| 幂等 | 同一份文件/同一张表重导回同一 `datasetId`（内容 sha256） |
| 导出格式 | md / html / docx / xlsx / csv / tsv / json 真文件；docx / xlsx 可被本方解析器回读 |
| 导出清理 | 只清理自己产出的 `di-` 前缀：保留最近 40 份、超过 24 小时即删 |
| 绝对路径 | 导出回执只回文件名，绝不回绝对路径 |
| PDF | 导入由安卓端 PDFBox 提取文字层；导出由安卓 `PdfDocument` 生成，200 页上限后引导改导 Markdown / Word |

## 5. 结果解读

### 5.1 调用信封与错误码

- 成功：`{ok:true, result}`；失败：`{ok:false, error, code}`；`error` 必须是非空中文可读串。
- `code` 是协议级注册表（8 值），调用方按 code 决定是否重试：

| code | 含义 | 是否重试 |
|---|---|---|
| `not_yet` | 接口在、实现不在（本版不提供） | 不重试，如实显示「不提供」 |
| `unknown_method` | method 未经 `/search` 发现 | 不重试（调用方错误） |
| `invalid_params` | 参数校验/确认闸门不通过 | 不重试（调用方错误） |
| `timeout` | 超过能力声明的 timeout | 不自动重试，按最坏耗时处理 |
| `unauthorized` | 回环鉴权没过（缺令牌/签名不符/重放） | 接线问题，不是能力失败 |
| `needs_login` | 需要用户凭据但没有 | 问用户，不重试 |
| `model_unavailable` | 有凭据但模型通道不通（过期/配额/网络） | 可稍后重试，但必须可见 |
| `capability_failed` | 能力跑过了但失败 | 详情看 `error` 中文 |

### 5.2 统计口径的必读项

- 占比必须带分母：聚合结果 `share` 的分母写在 `denominator` 字段；`avg` 或含负值时 `share=null`。
- 列画像 `count` 是实际参与统计样本数；口径在 `caliber`。
- 交叉表 `rows`/`datasetRows` 说清参与统计行数；行数不足门槛的格子不评选「行均最高」但仍列出。
- 趋势基线按日历月回推（至少 6 个月）；只报低于基线的连续段（≥3 期）。
- 异常扫描确定性计算（两次逐字相同）；阈值自适应（MAD 与 IQR 取大者 ×2.5）；每条带 `evidenceRows`；时序突变另带 `attribution` 多维归因；最多 12 条且每类保底 1 条。
- 月度只认 1900–2099 且必须带年份；纯数字年份列会被推断为数值列、不能做维度（写成「1882年」）。
- 时间一律给文本（`YYYY-MM-DD HH:mm`），不给数值时间戳。

### 5.3 智能体报告

- 三步：选数据 → 分析设定（行业 / 报告种类 / 详尽程度，来自出报告能力的 enum 声明）→ 开始分析。
- 最终响应只展示报告正文；执行体、调用轨迹、口径、提示词指纹（`promptSpec{id,version,sha256,renderedSha256}`）、思考与调试信息默认折叠保留，可逐项展开核对。
- 报告采用专业、严谨、客观的书面表达；证据不足时说明数据缺口与限制，不输出第一人称、主观评价或推理过程。
- 追问复用上一轮证据：返回带 `reused`；算过的不说没算，没算过的如实说没算。
- 报告历史：本机保存「正文 + 折叠辅助信息」，20 份只提醒、不淘汰（D-067）；预览、复制、分享与导出只带正文。

## 6. 安卓客户端

- 三个页签：**概览**（本机数据、分析与产出现状）、**分析**（数据集清单、导入、分析聊天、报告与追问、历史）、**设置**（模型服务商配置、运行诊断、权限体检）。
- 数据落应用私有 `files/datasets/`（`DatasetSandbox`）；旧 `files/data/` 只作一次性迁移来源。
- 导入 PDF、DOC、XLSX/XLSM、PPT/PPTX、TXT、CSV/TSV、JSON、ODS、HTML、Markdown 与粘贴文本；纯表格、纯正文、混合材料统一进入报告生成。图片 OCR 仍须预览确认，原图留私有目录。
- 模型服务商在设置页配置，Key 经 AndroidKeyStore 加密保存；分析页自动列出已配置且就绪的后端模型，由用户选择本轮执行体。未就绪来源只说明缺项，不静默替换。
- 删除即时生效、盘上文件同步消失，不代管回收站。
- 诊断包：设置 → 运行诊断 → 导出诊断包；七项白名单、先脱敏后落盘、最多 10 份，回执写明抹掉几条凭据。
- 共享机器上开回环鉴权：`STEPX_HOST_TOKEN=sign`；`/health` 与 `/console/` 不受影响。

## 7. 门禁结论怎么读

- `node stepx/test/gates.js` 退出码：**0** 全通过；**1** 真红；**2** 未采到证（不作数）。末行 `== 结果：N/N 通过，0 道不作数 ==` 的 N 现取，不抄。
- 「门禁全绿」不等于「交付面全验过」：真机 / 模拟器 / JVM / detekt / 跨仓 / 真模型 / 出包审计 / 冻结 `web/` / 浏览器对比度都不在默认入口里。
- `android\di-gate.cmd <SERIAL>` 六步：装载解析 → 文档判据 → detekt/lint → JVM 单测 → `assembleDebug` → 真机回归；条数以末行 `== 汇总：N / N 通过 ==` 现取。

## 8. FAQ

| 问题 | 回答 |
|---|---|
| 控制台打不开 / 端口被占 | 先看是否已有实例；`netstat -ano \| grep 7788` 找监听者；改 `STEPX_PORT` 或停旧进程 |
| 改了代码但结果没变 | 服务 require 缓存与旧进程：重建 `insight-lib.cjs` 后必须重启；验收一律自起自停 |
| 报告说「无模型推理」 | 模型后端默认关；这是规则替身的如实标注，不是缺陷 |
| 能力搜不到 | 检查能力的 `keywords` 是否包含你输入的中文名（界面显示的名字必须搜得到） |
| 删除后能恢复吗 | 不能；删除即时生效，回执只报 `removedKind` / `fileRemoved` |
| 为什么 PDF 不能从引擎导出 | PDF 归宿主 `PdfDocument`（中文字体与分页）；引擎收到 `pdf` 一律拒收 |