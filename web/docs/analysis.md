# 分析口径（与代码常量钉死）

本文档是「文档陈述 ↔ 代码事实」契约的 analysis 侧。改这些阈值时，两边必须一起改，
否则 tests/suites/docs-consistency-entry.ts 会红。

## 分组走势（src/shared/lib/group-trend.ts）

- 连续走势判定：**至少 3 期**同向（代码 `MIN_RUN = 3`）。
- 偏离判定：该组落在整体之外 **≥30%** 才算"拖累"或"领先"（代码 `RUN_THRESHOLD = 0.3`）。
- 基线窗口：走势基线取**前 12 个日历月**（代码 `BASELINE_WINDOW = 12`）。
- 基线最少覆盖：**至少 6 个月**才有资格当基线（代码 `MIN_BASELINE_MONTHS = 6`），
  覆盖不足时不算走势，只报事实。

## 分组同比（src/shared/lib/group-yoy.ts）

- 拖累/领先的行数门槛：`MIN_ROWS_FOR_CHANGE` = 3 行。某组 `rows < 3` 行时不判变化
  （样本不足要排除，宁可不猜）。这个常量曾经声明了却没人读——现在代码用它，
  文档写它，契约核对两边相等。

## 行均与交叉（src/shared/lib/cross-tab.ts）

- 行均（该组均值 vs 全体均值成对给出）要求 **≥5 行**才算有效组
  （代码 `MIN_ROWS_FOR_YIELD = 5`）。

## 其他工作表摘要（src/app/components/ExtraSheetsBlock.tsx）

- 附加工作表的列清单上限 **≤6** 列（源码 `MAX_LISTED_COLUMNS = 6`）：
  一张工作表在摘要里最多点名 6 列，其余收进计数，不逐列灌进 prompt。
