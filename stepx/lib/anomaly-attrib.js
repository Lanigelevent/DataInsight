/* =============================================================================
 * anomaly-attrib.js —— 异常扫描的**多维归因**扩展层（D3-D-030）
 *
 * 为什么单独一个文件：底座 scanAnomalies（web 冻结产物）的归因只看**一个**维度列
 * （自动挑的第一个合格文本列）：「2024-06 +197%，主要来自东店」——但「东店里是
 * 什么卖爆了」答不了，突变由门店之外的维度主导时更是整层无话可说（实测证据见
 * D-030 背景）。改底座会违反 D-015「检测算法一行不改」，所以归因扩展独立成模块：
 * 闸门（stepx/test/console-check.js）能拿样本直接求值，能力层只做映射。
 *
 * 五条口径（D-030，都写在实现里，不靠人记）：
 *   1) 合格维度列 = 底座挑维度启发式的全集（文本列 / 非标识 / 非时间列 / 非指标列 /
 *      基数 2–24）。不是第二套口径——同一组判定条件，底座取第一个，这里枚举全部。
 *   2) 归因算式与底座 attribute 逐字同构：Δ = 当月 − 前月（缺组按 0），
 *      share = |Δ| / Σ|Δ|，按降幅取 top-3；行级聚合与底座 monthlySeries 同款——
 *      月份或指标值解析不出的行**整行跳过**，维度标签 trim 后为空不进桶；
 *      数值先 round2 再相减（底座 byGroup 就是先 round2 再归因）。
 *   3) 同源性靠对账钉死：对 coverage.dimension 那列重算的 contributors 必须与
 *      底座 findings[].contributors 逐字一致（闸门断言）。monthKey ≡ monthOf、
 *      聚合口径若有一处分歧，这条对账先红。
 *   4) 期间身份从「重建的月度序列」来而不是按日历月减一：底座比较的是**序列相邻
 *      两期**（中间可能隔月，缺口检测就是干这个的），日历月减一会把前一期认错。
 *   5) 不设新阈值、不设维度数上限：归因是描述性聚合不是检测，如实全出。
 * ========================================================================== */
'use strict';

const lib = require('./insight-lib.cjs');
const { monthKey, parseNumber, summarize, looksLikeIdColumn } = lib;

const round2 = (value) => Math.round(value * 100) / 100;

/** 合格维度列全集：文本列、非标识、非时间列、非指标列、基数 2–24（底座启发式全集） */
function eligibleDimIndexes(dataset, stats, dateIndex, valueIndex) {
  const indexes = [];
  dataset.columns.forEach((name, index) => {
    if (index === dateIndex || index === valueIndex) return;
    if (dataset.columnTypes[index] !== 'text') return;
    if (looksLikeIdColumn(name)) return;
    const distinct = stats.find((stat) => stat.name === name)?.distinct ?? 0;
    if (distinct >= 2 && distinct <= 24) indexes.push(index);
  });
  return indexes;
}

/**
 * 多维归因：对 findings 里每条 shift 发现，按每个合格维度列各算一份贡献度归因。
 * 返回与 findings 等长的数组：shift 为 `{column, topShare, contributors}[]`
 * （按 topShare 降序；该期没有任何可归因的维度值时为空数组），其余 kind 一律 []。
 */
function attributeMultiDim(dataset, findings) {
  const out = (findings || []).map(() => []);

  // 时间列 / 指标列的选定：逐字复刻 scanAnomalies 的内联逻辑（monthKey ≡ monthOf）
  const stats = summarize(dataset);
  const numeric = stats.filter((stat) => stat.type === 'number' && !looksLikeIdColumn(stat.name));
  const dateIndex = dataset.columns.findIndex((_name, index) => {
    if (dataset.columnTypes[index] !== 'text') return false;
    return dataset.rows.some((row) => monthKey(row[index] ?? '') !== undefined);
  });
  const valueIndex = dataset.columns.findIndex(
    (name) => numeric.find((stat) => stat.name === name) !== undefined,
  );
  if (dateIndex < 0 || valueIndex < 0) return out;
  const dimIndexes = eligibleDimIndexes(dataset, stats, dateIndex, valueIndex);
  if (dimIndexes.length === 0) return out;

  // shift 比较的是序列相邻两期：按底座同款口径重建「有哪些月」的序列拿前一期身份
  const months = [];
  const monthSeen = new Set();
  for (const row of dataset.rows) {
    const month = monthKey(row[dateIndex] ?? '');
    if (month === undefined || monthSeen.has(month)) continue;
    monthSeen.add(month);
    months.push(month);
  }
  months.sort();
  const monthPos = new Map(months.map((month, i) => [month, i]));

  const shifts = [];
  (findings || []).forEach((finding, fi) => {
    if (!finding || finding.kind !== 'shift') return;
    const i = monthPos.get(finding.period);
    if (i === undefined || i === 0) return; // 序列里找不到该期 / 已是首期：对不上就不给
    shifts.push({ fi, prevMonth: months[i - 1], curMonth: months[i] });
  });
  if (shifts.length === 0) return out;

  const needed = new Set();
  for (const s of shifts) {
    needed.add(s.prevMonth);
    needed.add(s.curMonth);
  }

  // 一次遍历：acc[di] = Map(month -> Map(label -> 累计原始值))。
  // 整行跳过 / 空标签不进桶的口径与底座 monthlySeries 逐字同款。
  const acc = dimIndexes.map(() => new Map());
  for (const row of dataset.rows) {
    const month = monthKey(row[dateIndex] ?? '');
    if (month === undefined || !needed.has(month)) continue;
    const value = parseNumber(row[valueIndex] ?? '');
    if (value === undefined) continue;
    for (let di = 0; di < dimIndexes.length; di += 1) {
      const label = (row[dimIndexes[di]] ?? '').trim();
      if (label === '') continue;
      const byMonth = acc[di];
      const byLabel = byMonth.get(month);
      if (byLabel) byLabel.set(label, (byLabel.get(label) ?? 0) + value);
      else byMonth.set(month, new Map([[label, value]]));
    }
  }

  for (const { fi, prevMonth, curMonth } of shifts) {
    const dims = [];
    for (let di = 0; di < dimIndexes.length; di += 1) {
      const beforeMap = acc[di].get(prevMonth);
      const afterMap = acc[di].get(curMonth);
      if (!beforeMap && !afterMap) continue;
      const labels = new Set([...(beforeMap?.keys() ?? []), ...(afterMap?.keys() ?? [])]);
      const deltas = [...labels].map((label) => ({
        label,
        delta: round2(afterMap?.get(label) ?? 0) - round2(beforeMap?.get(label) ?? 0),
      }));
      const total = deltas.reduce((sum, item) => sum + Math.abs(item.delta), 0);
      if (total === 0) continue; // 与底座 attribute 一致：全 0 归因为空
      const contributors = deltas
        .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
        .slice(0, 3)
        .map((item) => ({ label: item.label, delta: item.delta, share: Math.abs(item.delta) / total }));
      dims.push({ column: dataset.columns[dimIndexes[di]], topShare: contributors[0].share, contributors });
    }
    dims.sort((a, b) => b.topShare - a.topShare);
    out[fi] = dims;
  }
  return out;
}

module.exports = { attributeMultiDim, eligibleDimIndexes };
