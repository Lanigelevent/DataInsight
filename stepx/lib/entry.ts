/* DataInsight 纯逻辑切片：只导出 stepx 能力服务器用到的函数。
 *
 * 依赖方向：stepx → web 单向，且**不改动 web 源码**（那边有契约基线、
 * 交付门禁与文档契约，任何改动都要在它自己的测试体系里过）。
 * 入口刻意收窄：不导出 dataset-brief（5–15k 文本 blob，不符合能力契约
 * 「扁平 JSON」的要求），不导出任何持久化函数（storage/idb 只是被动
 * 进入依赖图，能力侧绝不调用）。
 *
 * 重建 bundle：node build.mjs（用 web 自带的 esbuild，stepx 零依赖）
 */
export { parseDelimited, parseNumber } from '../../web/src/shared/lib/csv'
export {
  computeFullStats,
  summarize,
  summarizeColumn,
  aggregateBy,
  looksLikeIdColumn,
  type Dataset,
} from '../../web/src/shared/lib/dataset'
/* 维度交叉 + 行均（insight_get_cross_tab 的底座）：
 * cross-tab.ts 只 import csv/dataset 的纯函数，不拉 brief / 存储依赖，
 * 与 dataset.ts 同属「单向从 web 取纯函数」的既有边界。 */
export {
  crossTabulateWithYield,
  pickSecondDimension,
  CROSS_TOP_N,
  MIN_ROWS_FOR_YIELD,
} from '../../web/src/shared/lib/cross-tab'
/* 分组月度走势（insight_get_group_trend 的底座）：
 * 「这个组是长期如此，还是某一段时间变差」——滚动 12 期基线 + 连续走弱段。
 * 只依赖 group-yoy 的 monthKey/shiftMonth（纯日期推算），不拉 brief / 存储依赖。 */
export {
  groupTrend,
  BASELINE_WINDOW,
  MIN_BASELINE_MONTHS,
  RUN_THRESHOLD,
  MIN_RUN,
  GROUP_TREND_LIMIT,
} from '../../web/src/shared/lib/group-trend'
/* 日期列自动识别（在 group-yoy 里，group-trend 只消费它的 monthKey/shiftMonth）
 * monthKey 另被 stepx/lib/anomaly-attrib.js（D-030 多维归因扩展层）消费：
 * anomaly-scan 内部的 monthOf 与它是逐字符相同的两份拷贝（web 冻结拿不到内部版，
 * 见 D3-D-030——主维度对账钉住"重复的是同一件事"）。 */
export { monthKey, findMonthIndex } from '../../web/src/shared/lib/group-yoy'
/* 数据异常自动扫描（insight_scan_anomalies 的底座）：
 * 六类确定性检测——时序突变 / 结构突变 / 时间缺口 / 序列塌陷 / 疑似主键重复 / 负值。
 * 无随机、无时钟、无模型：同一数据集两次扫描结果逐字相同，因此每个断言值都能手算。
 * 只 import csv/dataset 的纯函数（parseNumber / summarize / looksLikeIdColumn），
 * 不拉 brief / 存储依赖，与 cross-tab、group-trend 同属「单向取纯函数」的既有边界。 */
export {
  scanAnomalies,
  type AnomalyScan,
  type AnomalyFinding,
} from '../../web/src/shared/lib/anomaly-scan'
