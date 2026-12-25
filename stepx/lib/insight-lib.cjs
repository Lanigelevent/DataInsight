var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// stepx/lib/entry.ts
var entry_exports = {};
__export(entry_exports, {
  BASELINE_WINDOW: () => BASELINE_WINDOW,
  CROSS_TOP_N: () => CROSS_TOP_N,
  GROUP_TREND_LIMIT: () => GROUP_TREND_LIMIT,
  MIN_BASELINE_MONTHS: () => MIN_BASELINE_MONTHS,
  MIN_ROWS_FOR_YIELD: () => MIN_ROWS_FOR_YIELD,
  MIN_RUN: () => MIN_RUN,
  RUN_THRESHOLD: () => RUN_THRESHOLD,
  aggregateBy: () => aggregateBy,
  computeFullStats: () => computeFullStats,
  crossTabulateWithYield: () => crossTabulateWithYield,
  findMonthIndex: () => findMonthIndex,
  groupTrend: () => groupTrend,
  looksLikeIdColumn: () => looksLikeIdColumn,
  monthKey: () => monthKey,
  parseDelimited: () => parseDelimited,
  parseNumber: () => parseNumber,
  pickSecondDimension: () => pickSecondDimension,
  scanAnomalies: () => scanAnomalies,
  summarize: () => summarize,
  summarizeColumn: () => summarizeColumn
});
module.exports = __toCommonJS(entry_exports);

// web/src/shared/lib/csv.ts
var DELIMITER_CANDIDATES = [",", "	", ";", "|"];
function isFieldStart(current) {
  if (current === "") return true;
  const last = current[current.length - 1];
  return DELIMITER_CANDIDATES.includes(last);
}
function splitLine(line, delimiter) {
  const cells = [];
  let current = "";
  let inQuotes = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (inQuotes) {
      if (char === '"') {
        if (line[index + 1] === '"') {
          current += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += char;
      }
      continue;
    }
    if (char === '"' && current === "") {
      inQuotes = true;
      continue;
    }
    if (char === delimiter) {
      cells.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  cells.push(current);
  return cells.map((cell) => cell.trim());
}
function splitLogicalLines(text) {
  const lines = [];
  let current = "";
  let inQuotes = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (inQuotes) {
      current += char;
      if (char === '"') {
        if (text[index + 1] === '"') {
          current += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      }
      continue;
    }
    if (char === '"' && isFieldStart(current)) {
      inQuotes = true;
      current += char;
      continue;
    }
    if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      lines.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  lines.push(current);
  return lines;
}
function detectDelimiter(lines) {
  const sample = lines.find((line) => line.trim() !== "") ?? "";
  let best = ",";
  let bestCount = 0;
  for (const candidate of DELIMITER_CANDIDATES) {
    const stripped = sample.replace(/"[^"]*"/g, "");
    const count = stripped.split(candidate).length - 1;
    if (count > bestCount) {
      best = candidate;
      bestCount = count;
    }
  }
  return best;
}
function parseNumber(raw) {
  const text = raw.trim().replace(/%$/, "").replace(/\s/g, "");
  if (text === "") return void 0;
  const normalized = /^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(text) ? text.replace(/,/g, "") : text;
  const value = Number(normalized);
  return Number.isFinite(value) ? value : void 0;
}
function inferType(values) {
  let total = 0;
  let numeric = 0;
  for (const value of values) {
    if (value.trim() === "") continue;
    total += 1;
    if (parseNumber(value) !== void 0) numeric += 1;
  }
  return total > 0 && numeric / total >= 0.85 ? "number" : "text";
}
var MAX_ROWS = 1e4;
function parseDelimited(text) {
  const withoutBom = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  const lines = splitLogicalLines(withoutBom).filter((line) => line.trim() !== "");
  if (lines.length === 0) {
    throw new Error("\u6CA1\u6709\u89E3\u6790\u5230\u4EFB\u4F55\u6570\u636E\u884C");
  }
  const delimiter = detectDelimiter(lines);
  const header = splitLine(lines[0], delimiter);
  if (header.every((cell) => cell === "")) {
    throw new Error("\u7B2C\u4E00\u884C\u4E0D\u50CF\u8868\u5934\uFF1A\u8BF7\u68C0\u67E5\u5206\u9694\u7B26\u662F\u5426\u6B63\u786E");
  }
  const used = /* @__PURE__ */ new Set();
  const columns = header.map((name, index) => {
    const base = name === "" ? `\u5217${index + 1}` : name;
    if (!used.has(base)) {
      used.add(base);
      return base;
    }
    let suffix = 2;
    while (used.has(`${base}_${suffix}`)) suffix += 1;
    const unique = `${base}_${suffix}`;
    used.add(unique);
    return unique;
  });
  const totalRows = lines.length - 1;
  const truncated = totalRows > MAX_ROWS;
  const bodyLines = truncated ? lines.slice(1, MAX_ROWS + 1) : lines.slice(1);
  const rows = bodyLines.map((line) => {
    const cells = splitLine(line, delimiter);
    const row = columns.map((_, index) => cells[index] ?? "");
    return row;
  });
  const columnTypes = columns.map(
    (_, columnIndex) => inferType(rows.map((row) => row[columnIndex] ?? ""))
  );
  return { columns, rows, columnTypes, delimiter, truncated, totalRows };
}

// web/src/shared/lib/idb.ts
function memoryStore() {
  const map = /* @__PURE__ */ new Map();
  return {
    async get(key) {
      return map.get(key);
    },
    async put(key, value) {
      map.set(key, value);
    },
    async remove(key) {
      map.delete(key);
    },
    async keys() {
      return [...map.keys()];
    }
  };
}
var fallback = memoryStore();

// web/src/shared/lib/chapter-draft.ts
var KEY_PREFIX = "chapter-draft.";
var FULL_PREFIX = "app." + KEY_PREFIX;

// web/src/shared/lib/dataset.ts
function medianOf(sorted) {
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}
var toNumber = parseNumber;
function quantileOf(sorted, q) {
  if (sorted.length === 0) return NaN;
  const position = (sorted.length - 1) * q;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower];
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}
function summarizeColumn(dataset, columnIndex) {
  const name = dataset.columns[columnIndex];
  const type = dataset.columnTypes[columnIndex];
  const values = dataset.rows.map((row) => (row[columnIndex] ?? "").trim());
  const nonEmpty = values.filter((value) => value !== "");
  const stat = {
    name,
    type,
    count: nonEmpty.length,
    missing: values.length - nonEmpty.length
  };
  if (type === "number") {
    const numbers = nonEmpty.map((value) => toNumber(value)).filter((value) => value !== void 0).sort((a, b) => a - b);
    stat.count = numbers.length;
    stat.missing = values.length - numbers.length;
    if (numbers.length > 0) {
      stat.min = numbers[0];
      stat.max = numbers[numbers.length - 1];
      stat.sum = numbers.reduce((total, value) => total + value, 0);
      stat.mean = stat.sum / numbers.length;
      stat.median = medianOf(numbers);
      stat.p25 = quantileOf(numbers, 0.25);
      stat.p75 = quantileOf(numbers, 0.75);
    }
  } else {
    const counter = /* @__PURE__ */ new Map();
    for (const value of nonEmpty) counter.set(value, (counter.get(value) ?? 0) + 1);
    stat.distinct = counter.size;
    stat.topValues = [...counter.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([value, count]) => ({ value, count }));
  }
  return stat;
}
function summarize(dataset) {
  return dataset.columns.map((_, index) => summarizeColumn(dataset, index));
}
var ID_LIKE_WORD = /^(id|ids|no|nos|num|nums|number|code|index|idx|key|uuid|guid|sn|序号|编号|代码|单号|账号)$/i;
var FILLER_NAME = /^(列\d+|\d+)$/;
var DATE_LIKE = /^\d{1,4}[/\-.]\d{1,2}([/\-.]\d{1,4})?([ T]\d{1,2}:\d{2}(:\d{2})?)?$/;
function columnWords(name) {
  return name.trim().replace(/([a-z0-9])([A-Z])/g, "$1 $2").split(/[\s_.\-·]+/).filter((word) => word !== "");
}
var CHINESE_ID_WORD = /编号|序号|代码|单号|账号/;
var MAX_MBG_GROUPS = 8;
var MAX_MBG_MONTHS = 48;
function computeFullStats(dataset) {
  const totalRows = dataset.rows.length;
  const totalColumns = dataset.columns.length;
  const totalCells = totalRows * totalColumns;
  const columnNonEmpty = new Array(totalColumns).fill(0);
  let validRows = 0;
  let validCells = 0;
  for (const row of dataset.rows) {
    let nonEmpty = 0;
    for (let index = 0; index < totalColumns; index += 1) {
      if ((row[index] ?? "").trim() !== "") {
        nonEmpty += 1;
        columnNonEmpty[index] += 1;
      }
    }
    if (nonEmpty === 0) continue;
    if (nonEmpty === totalColumns && dataset.columns.every((name, index) => (row[index] ?? "").trim() === name)) {
      continue;
    }
    validRows += 1;
    validCells += nonEmpty;
  }
  const MAX_STORED_COLUMN_STATS = 120;
  const allStats = summarize(dataset);
  const useful = allStats.filter((stat) => !looksLikeIdColumn(stat.name));
  const columns = allStats.length <= MAX_STORED_COLUMN_STATS ? allStats : useful.slice(0, MAX_STORED_COLUMN_STATS);
  const defaults = pickDefaultColumns(dataset);
  let grouped;
  if (dataset.columnTypes[defaults.category] === "text" && dataset.columnTypes[defaults.value] === "number" && defaults.category !== defaults.value) {
    const items = aggregateBy(dataset, defaults.category, defaults.value, "sum", 10);
    if (items.length >= 2) {
      grouped = {
        dimension: dataset.columns[defaults.category],
        metric: dataset.columns[defaults.value],
        items: items.map((item) => ({
          label: item.label,
          value: item.value,
          share: Number.isFinite(item.share) ? item.share : NaN,
          count: item.count
        }))
      };
    }
  }
  let monthly;
  let monthlyByGroup;
  const dateIndex = dataset.columnTypes.findIndex(
    (type, index) => type === "text" && looksLikeDateColumn(dataset, index)
  );
  if (dateIndex >= 0) {
    const series = buildSeries(dataset, dateIndex, defaults.value);
    if (series.length >= 3) {
      monthly = {
        metric: dataset.columns[defaults.value],
        // count 是该月**参与统计的行数**，不是 1。写死 1 会让下游的
        // "每月样本量下限"判据失效——它会以为每个月都有数据，
        // 于是把 2 行的月份与 300 行的月份同等对待（实测踩过）。
        points: series.slice(-36).map((point) => ({
          label: point.x,
          sum: point.y,
          count: monthRowCount(dataset, dateIndex, point.x)
        }))
      };
      monthlyByGroup = buildMonthlyByGroup(dataset, dateIndex, defaults);
    }
  }
  let correlations;
  const pairs = correlate(dataset).slice(0, 5);
  if (pairs.length > 0) {
    correlations = pairs.map((item) => ({ a: item.a, b: item.b, r: item.r, n: item.n }));
  }
  const extremes = computeExtremes(
    dataset,
    dataset.columnTypes[defaults.category] === "text" ? defaults.category : -1,
    dateIndex
  );
  return {
    validRows,
    totalRows,
    density: totalCells === 0 ? 0 : validCells / totalCells,
    columns,
    grouped,
    monthly,
    monthlyByGroup,
    correlations,
    extremes
  };
}
function buildMonthlyByGroup(dataset, dateIndex, defaults) {
  const valueIndex = defaults.value;
  if (valueIndex < 0 || dataset.columnTypes[valueIndex] !== "number") return void 0;
  const groupIndex = defaults.category >= 0 && defaults.category !== dateIndex && defaults.category !== valueIndex ? defaults.category : dataset.columns.findIndex((name, index) => {
    if (index === dateIndex || index === valueIndex) return false;
    if (dataset.columnTypes[index] !== "text") return false;
    if (looksLikeIdColumn(name)) return false;
    const distinct = distinctOf(dataset, index);
    return distinct >= 2 && distinct <= 24;
  });
  if (groupIndex < 0) return void 0;
  const monthOfRow = (raw) => {
    const text = raw.trim();
    if (text === "") return void 0;
    const iso = /^((?:19|20)\d{2})[-/.](\d{1,2})/.exec(text);
    if (iso) {
      const mon = Number(iso[2]);
      if (mon >= 1 && mon <= 12) return `${iso[1]}-${String(mon).padStart(2, "0")}`;
    }
    const us = /^(\d{1,2})[-/](\d{1,2})[-/]((?:19|20)\d{2})/.exec(text);
    if (us) {
      const mon = Number(us[1]);
      if (mon >= 1 && mon <= 12) return `${us[3]}-${String(mon).padStart(2, "0")}`;
    }
    return void 0;
  };
  const cells = /* @__PURE__ */ new Map();
  const groupTotal = /* @__PURE__ */ new Map();
  const monthCount = /* @__PURE__ */ new Map();
  for (const row of dataset.rows) {
    const month = monthOfRow(row[dateIndex] ?? "");
    if (month === void 0) continue;
    const value = parseNumber(row[valueIndex] ?? "");
    if (value === void 0) continue;
    const group = (row[groupIndex] ?? "").trim();
    if (group === "") continue;
    const byGroup = cells.get(month) ?? /* @__PURE__ */ new Map();
    byGroup.set(group, (byGroup.get(group) ?? 0) + value);
    cells.set(month, byGroup);
    groupTotal.set(group, (groupTotal.get(group) ?? 0) + value);
    monthCount.set(month, (monthCount.get(month) ?? 0) + 1);
  }
  if (cells.size < 3) return void 0;
  const groups = [...groupTotal.entries()].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, MAX_MBG_GROUPS).map(([label]) => label);
  const months = [...cells.keys()].sort().slice(-MAX_MBG_MONTHS);
  const round2 = (value) => Math.round(value * 100) / 100;
  return {
    dimension: dataset.columns[groupIndex],
    metric: dataset.columns[valueIndex],
    groups,
    points: months.map((month) => {
      const byGroup = cells.get(month) ?? /* @__PURE__ */ new Map();
      return {
        label: month,
        cells: groups.map((label) => round2(byGroup.get(label) ?? 0)),
        count: monthCount.get(month) ?? 0
      };
    })
  };
}
function distinctOf(dataset, index) {
  const seen = /* @__PURE__ */ new Set();
  const limit = Math.min(dataset.rows.length, 500);
  for (let r = 0; r < limit; r += 1) {
    const value = (dataset.rows[r][index] ?? "").trim();
    if (value !== "") seen.add(value);
  }
  return seen.size;
}
function monthRowCount(dataset, dateIndex, month) {
  let count = 0;
  for (const row of dataset.rows) {
    const text = (row[dateIndex] ?? "").trim();
    const iso = /^((?:19|20)\d{2})[-/.](\d{1,2})/.exec(text);
    const us = /^(\d{1,2})[-/](\d{1,2})[-/]((?:19|20)\d{2})/.exec(text);
    const key = iso ? `${iso[1]}-${String(Number(iso[2])).padStart(2, "0")}` : us ? `${us[3]}-${String(Number(us[1])).padStart(2, "0")}` : void 0;
    if (key === month) count += 1;
  }
  return count;
}
function looksLikeDateColumn(dataset, index) {
  const DATE = /^(\d{4})[-/.](\d{1,2})(?:[-/.](\d{1,2}))?|[01]?\d[-/.][0-3]?\d[-/.]\d{4}/;
  let checked = 0;
  for (const row of dataset.rows) {
    const raw = (row[index] ?? "").trim();
    if (raw === "") continue;
    if (!DATE.test(raw)) return false;
    checked += 1;
    if (checked >= 20) return true;
  }
  return checked >= 3;
}
function looksLikeIdColumn(name) {
  const trimmed = name.trim();
  if (FILLER_NAME.test(trimmed)) return true;
  if (CHINESE_ID_WORD.test(trimmed)) return true;
  return columnWords(trimmed).some((word) => ID_LIKE_WORD.test(word));
}
function distinctCount(dataset, columnIndex) {
  const seen = /* @__PURE__ */ new Set();
  for (const row of dataset.rows) {
    const value = (row[columnIndex] ?? "").trim();
    if (value !== "") seen.add(value);
  }
  return seen.size;
}
function pickDefaultColumns(dataset) {
  const rowCount = Math.max(dataset.rows.length, 1);
  const numericIndexes = dataset.columnTypes.map((type, index) => type === "number" ? index : -1).filter((index) => index >= 0);
  const textIndexes = dataset.columnTypes.map((type, index) => type === "text" ? index : -1).filter((index) => index >= 0);
  const meaningfulNumber = numericIndexes.find(
    (index) => !looksLikeIdColumn(dataset.columns[index])
  );
  const value = meaningfulNumber ?? numericIndexes[0] ?? 0;
  const upper = Math.min(50, Math.max(2, rowCount));
  const scored = textIndexes.map((index) => {
    const distinct = distinctCount(dataset, index);
    if (distinct < 2 || distinct > upper) return void 0;
    const name = dataset.columns[index];
    if (looksLikeIdColumn(name)) return void 0;
    const nonEmpty = dataset.rows.filter((row) => (row[index] ?? "").trim() !== "").length;
    const score = dimensionScore(name, distinct) + (nonEmpty > rowCount * 0.5 ? 1 : 0);
    return { index, score };
  }).filter((item) => item !== void 0).sort((a, b) => b.score - a.score);
  const groupLikeText = scored[0]?.index;
  const fallback2 = groupLikeText ?? [...numericIndexes, ...textIndexes].find((index) => {
    if (index === value) return false;
    if (looksLikeIdColumn(dataset.columns[index])) return false;
    const distinct = distinctCount(dataset, index);
    return distinct >= 2 && distinct <= upper;
  });
  const category = fallback2 ?? -1;
  const dateLikeText = textIndexes.find((index) => {
    const sample = dataset.rows.find((row) => (row[index] ?? "").trim() !== "");
    return sample !== void 0 && DATE_LIKE.test((sample[index] ?? "").trim());
  });
  const x = dateLikeText ?? category;
  return { category, value, x };
}
var DIMENSION_WORDS = /(region|area|zone|category|segment|channel|product|department|type|group|class|status|grade|level|branch|store|city|province|country|industry|source|platform|device|station|point|site|location|点号|测点|监测|区域|地区|分区|渠道|类别|类型|品类|分组|部门|门店|城市|省份|状态|等级|平台|来源|设备|站点|位置)/i;
function dimensionScore(name, distinct) {
  let score = 0;
  if (distinct >= 3 && distinct <= 40) score += 4;
  else if (distinct > 40) score += 2;
  else score += 1;
  if (DIMENSION_WORDS.test(name)) score += 3;
  return score;
}
function aggregateBy(dataset, categoryIndex, valueIndex, mode, topN = 8) {
  const buckets = /* @__PURE__ */ new Map();
  for (const row of dataset.rows) {
    const label = (row[categoryIndex] ?? "").trim() || "\uFF08\u7A7A\uFF09";
    const value = toNumber(row[valueIndex] ?? "");
    if (value === void 0) continue;
    const bucket = buckets.get(label) ?? { total: 0, count: 0 };
    bucket.total += value;
    bucket.count += 1;
    buckets.set(label, bucket);
  }
  const items = [...buckets.entries()].map(([label, bucket]) => ({
    label,
    value: mode === "sum" ? bucket.total : bucket.total / bucket.count,
    count: bucket.count
  })).sort((a, b) => b.value - a.value);
  const grandTotal = items.reduce((total, item) => total + item.value, 0);
  const shareMeaningful = mode === "sum" && grandTotal > 0 && items.every((item) => item.value >= 0);
  const shareOf = (value) => shareMeaningful ? value / grandTotal : NaN;
  const head = items.slice(0, topN).map((item) => ({ ...item, share: shareOf(item.value) }));
  const rest = items.slice(topN);
  if (rest.length > 0) {
    const restTotal = rest.reduce((total, item) => total + item.value, 0);
    head.push({
      label: `\u5176\u4ED6 ${rest.length} \u9879`,
      value: restTotal,
      share: shareOf(restTotal),
      count: rest.reduce((total, item) => total + item.count, 0)
    });
  }
  return head;
}
var DATE_COLUMN_NAME = /^(\d{4})[-/.](\d{1,2})(?:[-/.](\d{1,2}))?$/;
function locateWideExtremes(dataset, labelIndex, topN = 3) {
  const dateCols = [];
  for (let index = 0; index < dataset.columns.length; index += 1) {
    const match = DATE_COLUMN_NAME.exec(dataset.columns[index].trim());
    if (!match) continue;
    const month = Number(match[2]);
    if (month < 1 || month > 12) continue;
    dateCols.push(index);
  }
  if (dateCols.length < 12) return void 0;
  const found = [];
  for (let row = 0; row < dataset.rows.length; row += 1) {
    const label = labelIndex >= 0 ? (dataset.rows[row][labelIndex] ?? "").trim() : "";
    if (labelIndex >= 0 && label === "") continue;
    for (const col of dateCols) {
      const value = toNumber(dataset.rows[row][col] ?? "");
      if (value === void 0) continue;
      found.push({
        value,
        row: row + 1,
        group: label === "" ? void 0 : label,
        column: dataset.columns[col].trim()
      });
    }
  }
  if (found.length === 0) return void 0;
  const ranked = [...found].sort((a, b) => b.value - a.value);
  return {
    column: `\u5168\u90E8 ${dateCols.length} \u4E2A\u89C2\u6D4B\u5217`,
    max: ranked[0],
    min: ranked[ranked.length - 1],
    top: ranked.slice(0, Math.max(1, topN))
  };
}
function locateExtremes(dataset, valueIndex, groupIndex = -1, dateIndex = -1) {
  const pair = { column: dataset.columns[valueIndex] };
  for (let row = 0; row < dataset.rows.length; row += 1) {
    const value = toNumber(dataset.rows[row][valueIndex] ?? "");
    if (value === void 0) continue;
    const at = () => ({
      value,
      row: row + 1,
      group: groupIndex >= 0 && groupIndex !== valueIndex ? (dataset.rows[row][groupIndex] ?? "").trim() || void 0 : void 0,
      date: dateIndex >= 0 && dateIndex !== valueIndex ? (dataset.rows[row][dateIndex] ?? "").trim() || void 0 : void 0
    });
    if (pair.max === void 0 || value > pair.max.value) pair.max = at();
    if (pair.min === void 0 || value < pair.min.value) pair.min = at();
  }
  return pair;
}
var MAX_STORED_EXTREMES = 6;
function computeExtremes(dataset, groupIndex, dateIndex) {
  const wide = locateWideExtremes(dataset, groupIndex >= 0 ? groupIndex : -1);
  if (wide) return [wide];
  const picked = dataset.columns.map((name, index) => ({ name, index })).filter(
    (item) => dataset.columnTypes[item.index] === "number" && !looksLikeIdColumn(item.name) && item.index !== groupIndex && item.index !== dateIndex
  ).slice(0, MAX_STORED_EXTREMES);
  return picked.map((item) => locateExtremes(dataset, item.index, groupIndex, dateIndex));
}
function buildSeries(dataset, xIndex, yIndex) {
  const buckets = /* @__PURE__ */ new Map();
  for (const row of dataset.rows) {
    const x = (row[xIndex] ?? "").trim() || "\uFF08\u7A7A\uFF09";
    const value = toNumber(row[yIndex] ?? "");
    if (value === void 0) continue;
    const bucket = buckets.get(x) ?? { total: 0, count: 0 };
    bucket.total += value;
    bucket.count += 1;
    buckets.set(x, bucket);
  }
  return [...buckets.entries()].map(([x, bucket]) => ({ x, y: bucket.total / bucket.count }));
}
function strengthOf(r) {
  const abs = Math.abs(r);
  if (abs >= 0.8) return "\u6781\u5F3A";
  if (abs >= 0.6) return "\u5F3A";
  if (abs >= 0.4) return "\u4E2D\u7B49";
  if (abs >= 0.2) return "\u5F31";
  return "\u6781\u5F31";
}
function pearson(samples) {
  const n = samples.length;
  let sumX = 0;
  let sumY = 0;
  for (const [x, y] of samples) {
    sumX += x;
    sumY += y;
  }
  const meanX = sumX / n;
  const meanY = sumY / n;
  let covariance = 0;
  let varianceX = 0;
  let varianceY = 0;
  for (const [x, y] of samples) {
    const dx = x - meanX;
    const dy = y - meanY;
    covariance += dx * dy;
    varianceX += dx * dx;
    varianceY += dy * dy;
  }
  if (varianceX === 0 || varianceY === 0) return void 0;
  const denominator = Math.sqrt(varianceX) * Math.sqrt(varianceY);
  if (!Number.isFinite(denominator) || denominator === 0) return void 0;
  const r = covariance / denominator;
  if (!Number.isFinite(r)) return void 0;
  return Math.max(-1, Math.min(1, r));
}
function correlate(dataset) {
  const numericIndexes = dataset.columns.map((_, index) => index).filter((index) => dataset.columnTypes[index] === "number");
  const pairs = [];
  for (let i = 0; i < numericIndexes.length; i += 1) {
    for (let j = i + 1; j < numericIndexes.length; j += 1) {
      const columnA = numericIndexes[i];
      const columnB = numericIndexes[j];
      const samples = [];
      for (const row of dataset.rows) {
        const x = toNumber(row[columnA] ?? "");
        const y = toNumber(row[columnB] ?? "");
        if (x !== void 0 && y !== void 0) samples.push([x, y]);
      }
      if (samples.length < 3) continue;
      const r = pearson(samples);
      if (r === void 0) continue;
      pairs.push({
        a: dataset.columns[columnA],
        b: dataset.columns[columnB],
        r,
        strength: strengthOf(r),
        n: samples.length
      });
    }
  }
  return pairs.sort((x, y) => Math.abs(y.r) - Math.abs(x.r));
}

// web/src/shared/lib/cross-tab.ts
var CROSS_TOP_N = 6;
var MIN_ROWS_FOR_YIELD = 5;
var SECOND_DIM_MIN = 2;
var SECOND_DIM_MAX = 24;
function pickSecondDimension(dataset, aIndex) {
  for (let index = 0; index < dataset.columns.length; index += 1) {
    if (index === aIndex) continue;
    if (dataset.columnTypes[index] !== "text") continue;
    if (looksLikeIdColumn(dataset.columns[index])) continue;
    const distinct = /* @__PURE__ */ new Set();
    for (const row of dataset.rows) {
      const label = (row[index] ?? "").trim();
      if (label !== "") distinct.add(label);
    }
    if (distinct.size >= SECOND_DIM_MIN && distinct.size <= SECOND_DIM_MAX) return index;
  }
  return -1;
}
function crossTabulateWithYield(dataset, aIndex, bIndex, valueIndex, topN = CROSS_TOP_N) {
  if (aIndex < 0 || bIndex < 0 || valueIndex < 0) return void 0;
  if (aIndex >= dataset.columns.length) return void 0;
  if (bIndex >= dataset.columns.length) return void 0;
  if (valueIndex >= dataset.columns.length) return void 0;
  if (aIndex === bIndex || aIndex === valueIndex || bIndex === valueIndex) return void 0;
  const byA = /* @__PURE__ */ new Map();
  const order = [];
  let totalValue = 0;
  let totalRows = 0;
  for (const row of dataset.rows) {
    const value = parseNumber(row[valueIndex] ?? "");
    if (value === void 0) continue;
    const a = (row[aIndex] ?? "").trim() || "\uFF08\u7A7A\uFF09";
    const b = (row[bIndex] ?? "").trim() || "\uFF08\u7A7A\uFF09";
    let rowCells = byA.get(a);
    if (!rowCells) {
      rowCells = /* @__PURE__ */ new Map();
      byA.set(a, rowCells);
    }
    let cell = rowCells.get(b);
    if (!cell) {
      cell = { a, b, total: 0, count: 0 };
      rowCells.set(b, cell);
      order.push(cell);
    }
    cell.total += value;
    cell.count += 1;
    totalValue += value;
    totalRows += 1;
  }
  if (order.length === 0) return void 0;
  const all = order.map((cell) => ({
    a: cell.a,
    b: cell.b,
    value: cell.total,
    count: cell.count,
    yield: cell.count === 0 ? 0 : cell.total / cell.count
  }));
  const byCount = [...all].sort((x, y) => y.count - x.count);
  const credible = all.filter((cell) => cell.count >= MIN_ROWS_FOR_YIELD);
  const byYield = credible.length > 0 ? credible.reduce((best, cell) => cell.yield > best.yield ? cell : best) : void 0;
  return {
    aColumn: dataset.columns[aIndex],
    bColumn: dataset.columns[bIndex],
    metric: dataset.columns[valueIndex],
    cells: byCount.slice(0, topN),
    baseline: totalRows === 0 ? 0 : totalValue / totalRows,
    busiest: byCount[0],
    bestYield: byYield,
    rows: totalRows
  };
}

// web/src/shared/lib/group-yoy.ts
function monthKey(raw) {
  const text = raw.trim();
  if (text === "") return void 0;
  const iso = /^((?:19|20)\d{2})[-/.年](\d{1,2})/.exec(text);
  if (iso) {
    const mon = Number(iso[2]);
    if (mon >= 1 && mon <= 12) return `${iso[1]}-${String(mon).padStart(2, "0")}`;
  }
  const us = /^(\d{1,2})[-/](\d{1,2})[-/]((?:19|20)\d{2})/.exec(text);
  if (us) {
    const mon = Number(us[1]);
    if (mon >= 1 && mon <= 12) return `${us[3]}-${String(mon).padStart(2, "0")}`;
  }
  return void 0;
}
function shiftMonth(month, delta) {
  const match = /^((?:19|20)\d{2})-(\d{2})$/.exec(month);
  if (match === null) return month;
  const total = Number(match[1]) * 12 + (Number(match[2]) - 1) + delta;
  return `${Math.floor(total / 12)}-${String(total % 12 + 1).padStart(2, "0")}`;
}
function findMonthIndex(dataset) {
  return dataset.columns.findIndex((_name, index) => {
    if (dataset.columnTypes[index] !== "text") return false;
    return dataset.rows.some((row) => monthKey(row[index] ?? "") !== void 0);
  });
}

// web/src/shared/lib/group-trend.ts
var BASELINE_WINDOW = 12;
var MIN_BASELINE_MONTHS = 6;
var RUN_THRESHOLD = 0.3;
var MIN_RUN = 3;
var GROUP_TREND_LIMIT = 3;
function groupTrend(dataset, groupIndex, valueIndex, dateIndex, limit = GROUP_TREND_LIMIT) {
  if (groupIndex < 0 || valueIndex < 0 || dateIndex < 0) return void 0;
  if (groupIndex >= dataset.columns.length) return void 0;
  if (valueIndex >= dataset.columns.length) return void 0;
  if (dateIndex >= dataset.columns.length) return void 0;
  const byGroup = /* @__PURE__ */ new Map();
  for (const row of dataset.rows) {
    const month = monthKey(row[dateIndex] ?? "");
    if (month === void 0) continue;
    const value = parseNumber(row[valueIndex] ?? "");
    if (value === void 0) continue;
    const label = (row[groupIndex] ?? "").trim();
    if (label === "") continue;
    const byMonth = byGroup.get(label) ?? /* @__PURE__ */ new Map();
    byMonth.set(month, (byMonth.get(month) ?? 0) + value);
    byGroup.set(label, byMonth);
  }
  if (byGroup.size === 0) return void 0;
  const points = [];
  for (const [label, byMonth] of byGroup) {
    const months = [...byMonth.keys()].sort();
    const periods = months.length;
    const deviations = [];
    for (const month of months) {
      let sum = 0;
      let covered = 0;
      for (let back = 1; back <= BASELINE_WINDOW; back += 1) {
        const key = shiftMonth(month, -back);
        const value = byMonth.get(key);
        if (value === void 0) continue;
        sum += value;
        covered += 1;
      }
      if (covered < MIN_BASELINE_MONTHS) continue;
      const base = sum / covered;
      if (base === 0) continue;
      deviations.push({ month, value: byMonth.get(month), base, dev: (byMonth.get(month) - base) / Math.abs(base) });
    }
    if (deviations.length === 0) {
      points.push({ label, periods });
      continue;
    }
    let run;
    let runStart = -1;
    const flush = (endIndex) => {
      if (runStart < 0) return;
      const length = endIndex - runStart + 1;
      if (length < MIN_RUN) return;
      const slice = deviations.slice(runStart, endIndex + 1);
      const deviation = slice.reduce((sum, item) => sum + Math.abs(item.dev), 0) / slice.length;
      if (run === void 0 || length > run.months) {
        run = {
          start: deviations[runStart].month,
          end: deviations[endIndex].month,
          months: length,
          direction: "below",
          deviation
        };
      }
    };
    deviations.forEach((item, index) => {
      if (item.dev > -RUN_THRESHOLD) {
        flush(index - 1);
        runStart = -1;
        return;
      }
      if (runStart < 0) runStart = index;
    });
    flush(deviations.length - 1);
    const last = deviations[deviations.length - 1];
    points.push({
      label,
      periods,
      lastMonth: last.month,
      lastValue: last.value,
      deviation: Math.round(last.dev * 100) / 100,
      run
    });
  }
  if (points.length === 0) return void 0;
  points.sort((a, b) => (b.lastValue ?? 0) - (a.lastValue ?? 0));
  return {
    metric: dataset.columns[valueIndex],
    dimension: dataset.columns[groupIndex],
    window: BASELINE_WINDOW,
    threshold: RUN_THRESHOLD,
    points: points.slice(0, limit)
  };
}

// web/src/shared/lib/anomaly-scan.ts
function fmt(value) {
  if (!Number.isFinite(value)) return "-";
  const rounded = Math.round(value * 100) / 100;
  return rounded.toLocaleString("zh-CN");
}
function pct(ratio) {
  const sign = ratio > 0 ? "+" : ratio < 0 ? "\u2212" : "";
  return `${sign}${(Math.abs(ratio) * 100).toFixed(1)}%`;
}
function monthOf(raw) {
  const text = raw.trim();
  if (text === "") return void 0;
  const iso = /^((?:19|20)\d{2})[-/.年](\d{1,2})/.exec(text);
  if (iso) {
    const mon = Number(iso[2]);
    if (mon >= 1 && mon <= 12) return `${iso[1]}-${String(mon).padStart(2, "0")}`;
  }
  const us = /^(\d{1,2})[-/](\d{1,2})[-/]((?:19|20)\d{2})/.exec(text);
  if (us) {
    const mon = Number(us[1]);
    if (mon >= 1 && mon <= 12) return `${us[3]}-${String(mon).padStart(2, "0")}`;
  }
  return void 0;
}
function shiftMonth2(month, delta) {
  const match = /^((?:19|20)\d{2})-(\d{2})$/.exec(month);
  if (match === null) return month;
  const total = Number(match[1]) * 12 + (Number(match[2]) - 1) + delta;
  return `${Math.floor(total / 12)}-${String(total % 12 + 1).padStart(2, "0")}`;
}
function median(values) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}
var AMOUNT_WORD = /金额|额|价|款|收入|成本|利润|数量|销量|库存|余|数|量|值/;
function monthlySeries(dataset, dateIndex, valueIndex, groupIndex) {
  const buckets = /* @__PURE__ */ new Map();
  for (let r = 0; r < dataset.rows.length; r += 1) {
    const row = dataset.rows[r];
    const month = monthOf(row[dateIndex] ?? "");
    if (month === void 0) continue;
    const value = parseNumber(row[valueIndex] ?? "");
    if (value === void 0) continue;
    const point = buckets.get(month) ?? {
      month,
      total: 0,
      count: 0,
      byGroup: /* @__PURE__ */ new Map(),
      rows: []
    };
    point.total += value;
    point.count += 1;
    if (groupIndex >= 0 && groupIndex !== dateIndex) {
      const group = (row[groupIndex] ?? "").trim();
      if (group !== "") point.byGroup.set(group, (point.byGroup.get(group) ?? 0) + value);
    }
    if (point.rows.length < 3) point.rows.push(r + 1);
    buckets.set(month, point);
  }
  const round2 = (value) => Math.round(value * 100) / 100;
  return [...buckets.values()].sort((a, b) => a.month < b.month ? -1 : 1).map((point) => ({
    ...point,
    total: round2(point.total),
    byGroup: new Map([...point.byGroup].map(([label, value]) => [label, round2(value)]))
  }));
}
function quartile(sorted, q) {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  const next = sorted[base + 1];
  return next === void 0 ? sorted[base] : sorted[base] + rest * (next - sorted[base]);
}
function shiftThreshold(ratios) {
  if (ratios.length === 0) return 0.3;
  const sorted = [...ratios].sort((a, b) => a - b);
  const mad = median(ratios.map((ratio) => Math.abs(ratio - median(sorted))));
  const iqr = quartile(sorted, 0.75) - quartile(sorted, 0.25);
  const scale = Math.max(mad, iqr / 1.349);
  return Math.min(Math.max(0.3, 2.5 * scale), 1);
}
function periodRowFloor(series) {
  return Math.max(2, Math.floor(median(series.map((point) => point.count)) * 0.5));
}
var MONTHLY_CREDIBLE_MIN = 20;
function detectShifts(series, metric, groupName) {
  if (series.length < 4) return [];
  const rowFloor = periodRowFloor(series);
  const scale = median(series.map((point) => Math.abs(point.total)));
  const floor = Math.abs(scale) * 0.05;
  const ratios = [];
  for (let i = 1; i < series.length; i += 1) {
    const before = series[i - 1].total;
    if (Math.abs(before) < floor) continue;
    if (series[i - 1].count < rowFloor || series[i].count < rowFloor) continue;
    ratios.push((series[i].total - before) / Math.abs(before));
  }
  const threshold = shiftThreshold(ratios);
  const findings = [];
  for (let i = 1; i < series.length; i += 1) {
    const prev = series[i - 1];
    const cur = series[i];
    if (Math.abs(prev.total) < floor) continue;
    if (prev.count < rowFloor || cur.count < rowFloor) continue;
    const ratio = (cur.total - prev.total) / Math.abs(prev.total);
    if (Math.abs(ratio) < threshold) continue;
    const contributors = attribute(prev.byGroup, cur.byGroup);
    const magnitude = Math.abs(ratio);
    const severity = magnitude >= threshold * 2.5 ? "high" : magnitude >= threshold * 1.5 ? "medium" : "low";
    const head = contributors.length > 0 && groupName ? `\uFF0C\u4E3B\u8981\u6765\u81EA${contributors.slice(0, 2).map((item) => `${item.label}\uFF08${fmt(item.delta)}\uFF0C\u5360 ${(item.share * 100).toFixed(0)}%\uFF09`).join("\u3001")}` : "";
    findings.push({
      kind: "shift",
      severity,
      metric,
      period: cur.month,
      before: prev.total,
      after: cur.total,
      change: ratio,
      contributors,
      evidenceRows: [...prev.rows, ...cur.rows],
      detail: `${cur.month}\u300C${metric}\u300D\u5408\u8BA1 ${fmt(cur.total)}\uFF0C\u76F8\u5BF9 ${prev.month} \u7684 ${fmt(prev.total)} \u53D8\u5316 ${pct(ratio)}\uFF08\u9608\u503C ${pct(threshold)}\uFF09${head}`
    });
  }
  return findings;
}
function attribute(before, after) {
  const labels = /* @__PURE__ */ new Set([...before.keys(), ...after.keys()]);
  const deltas = [...labels].map((label) => ({
    label,
    delta: (after.get(label) ?? 0) - (before.get(label) ?? 0)
  }));
  const total = deltas.reduce((sum, item) => sum + Math.abs(item.delta), 0);
  if (total === 0) return [];
  return deltas.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta)).slice(0, 3).map((item) => ({ label: item.label, delta: item.delta, share: Math.abs(item.delta) / total }));
}
var MIX_MIN = 0.05;
var MIX_MAX = 0.2;
var MIX_FALLBACK = 0.1;
var MIX_FLOOR = 0.05;
function mixThreshold(deltas) {
  const magnitudes = deltas.map(Math.abs).filter((value) => Number.isFinite(value));
  if (magnitudes.length < 4) return MIX_FALLBACK;
  const mid = median(magnitudes);
  const mad = median(magnitudes.map((value) => Math.abs(value - mid)));
  const sorted = [...magnitudes].sort((a, b) => a - b);
  const iqr = (sorted[Math.floor(sorted.length * 0.75)] ?? 0) - (sorted[Math.floor(sorted.length * 0.25)] ?? 0);
  const scale = Math.max(mad, iqr / 1.349);
  return Math.min(Math.max(MIX_MIN, 2.5 * scale), MIX_MAX);
}
function detectMix(series, metric) {
  if (series.length < 4) return [];
  const rowFloor = periodRowFloor(series);
  const comparable = [];
  for (let i = 1; i < series.length; i += 1) {
    const prev = series[i - 1];
    const cur = series[i];
    if (prev.total === 0 || cur.total === 0) continue;
    if (prev.count < rowFloor || cur.count < rowFloor) continue;
    comparable.push({ prev, cur });
  }
  const threshold = mixThreshold(
    comparable.flatMap(({ prev, cur }) => {
      const labels = /* @__PURE__ */ new Set([...prev.byGroup.keys(), ...cur.byGroup.keys()]);
      return [...labels].map((label) => {
        const before = (prev.byGroup.get(label) ?? 0) / prev.total;
        const after = (cur.byGroup.get(label) ?? 0) / cur.total;
        return after - before;
      });
    })
  );
  const findings = [];
  for (const { prev, cur } of comparable) {
    const labels = /* @__PURE__ */ new Set([...prev.byGroup.keys(), ...cur.byGroup.keys()]);
    for (const label of labels) {
      const shareBefore = (prev.byGroup.get(label) ?? 0) / prev.total;
      const shareAfter = (cur.byGroup.get(label) ?? 0) / cur.total;
      if (shareAfter < MIX_FLOOR && shareBefore < MIX_FLOOR) continue;
      const delta = shareAfter - shareBefore;
      if (Math.abs(delta) < threshold) continue;
      findings.push({
        kind: "mix",
        severity: Math.abs(delta) >= threshold * 2.5 ? "high" : "medium",
        metric,
        dimension: label,
        period: cur.month,
        before: shareBefore,
        after: shareAfter,
        change: delta,
        contributors: [],
        evidenceRows: cur.rows,
        detail: `${cur.month}\u300C${label}\u300D\u5360\u300C${metric}\u300D\u7684\u6BD4\u4F8B ${(shareAfter * 100).toFixed(1)}%\uFF0C\u76F8\u5BF9 ${prev.month} \u7684 ${(shareBefore * 100).toFixed(1)}% \u53D8\u5316 ${(delta * 100).toFixed(1)} \u4E2A\u767E\u5206\u70B9\uFF08\u9608\u503C ${(threshold * 100).toFixed(1)} \u4E2A\u767E\u5206\u70B9\uFF09`
      });
    }
  }
  return findings;
}
function detectGaps(series, metric) {
  if (series.length < 3) return [];
  const first = series[0].month;
  const last = series[series.length - 1].month;
  const present = new Set(series.map((point) => point.month));
  const missing = [];
  for (let m = first; m <= last; m = shiftMonth2(m, 1)) {
    if (!present.has(m)) missing.push(m);
  }
  if (missing.length === 0) return [];
  const severity = missing.length >= 3 ? "high" : missing.length >= 2 ? "medium" : "low";
  return [
    {
      kind: "gap",
      severity,
      metric,
      before: series.length,
      after: series.length + missing.length,
      change: missing.length / series.length,
      contributors: [],
      evidenceRows: [],
      detail: `\u300C${metric}\u300D\u7684\u6708\u5EA6\u5E8F\u5217\u4ECE ${first} \u5230 ${last} \u7F3A ${missing.length} \u4E2A\u6708\uFF1A${missing.join("\u3001")}\u3002\u8DE8\u7F3A\u6708\u7684\u5BF9\u6BD4\u4E0D\u662F\u73AF\u6BD4\uFF0C\u4E0D\u80FD\u76F4\u63A5\u8BF4"\u4E0B\u964D"`
    }
  ];
}
var FLATLINE_RUN = 3;
function detectFlatline(series, metric) {
  if (series.length < FLATLINE_RUN + 1) return [];
  const findings = [];
  let run = 1;
  const flush = (endIndex, length) => {
    if (length < FLATLINE_RUN) return;
    const startIndex = endIndex - length + 1;
    if (startIndex < 1) return;
    if (Math.abs(series[startIndex].total - series[startIndex - 1].total) < 5e-3) return;
    const start = series[startIndex];
    const end = series[endIndex];
    findings.push({
      kind: "flatline",
      severity: length >= 4 ? "high" : "medium",
      metric,
      period: end.month,
      before: start.total,
      after: end.total,
      change: 0,
      contributors: [],
      evidenceRows: end.rows,
      detail: `\u300C${metric}\u300D\u4ECE ${start.month} \u5230 ${end.month} \u8FDE\u7EED ${length} \u671F\u90FD\u662F ${fmt(end.total)}\u3002\u5B8C\u5168\u76F8\u540C\u4E0D\u662F\u4E1A\u52A1\u5E38\u6001\uFF0C\u5148\u786E\u8BA4\u6570\u636E\u6E90\u662F\u5426\u8FD8\u5728\u66F4\u65B0`
    });
  };
  for (let i = 1; i < series.length; i += 1) {
    const same = Math.abs(series[i].total - series[i - 1].total) < 5e-3;
    if (same) {
      run += 1;
      continue;
    }
    flush(i - 1, run);
    run = 1;
  }
  flush(series.length - 1, run);
  return findings;
}
var PRIMARY_KEY_MIN_UNIQUE = 0.95;
function detectDuplicates(dataset) {
  const findings = [];
  for (let index = 0; index < dataset.columns.length; index += 1) {
    if (dataset.columnTypes[index] !== "text") continue;
    if (!looksLikeIdColumn(dataset.columns[index])) continue;
    const seen = /* @__PURE__ */ new Map();
    const dupRows = [];
    let total = 0;
    for (let r = 0; r < dataset.rows.length; r += 1) {
      const value = (dataset.rows[r][index] ?? "").trim();
      if (value === "") continue;
      total += 1;
      const count = seen.get(value) ?? 0;
      seen.set(value, count + 1);
      if (count >= 1 && dupRows.length < 3) dupRows.push(r + 1);
    }
    const duplicated = [...seen.values()].filter((count) => count > 1).length;
    if (duplicated === 0) continue;
    if (seen.size / Math.max(total, 1) < PRIMARY_KEY_MIN_UNIQUE) continue;
    findings.push({
      kind: "duplicate",
      severity: duplicated > total * 0.05 ? "high" : "medium",
      metric: dataset.columns[index],
      before: total,
      after: seen.size,
      change: duplicated / Math.max(total, 1),
      contributors: [],
      evidenceRows: dupRows,
      detail: `\u6807\u8BC6\u5217\u300C${dataset.columns[index]}\u300D${total} \u4E2A\u975E\u7A7A\u503C\u91CC\u6709 ${duplicated} \u4E2A\u91CD\u590D\u503C\uFF0C\u53BB\u91CD\u540E\u53EA\u5269 ${seen.size} \u4E2A\u3002\u5408\u8BA1\u7C7B\u6307\u6807\u4F1A\u628A\u8FD9\u4E9B\u884C\u7B97\u91CD`
    });
  }
  return findings;
}
function detectNegatives(dataset) {
  const stats = summarize(dataset);
  const findings = [];
  for (const stat of stats) {
    if (stat.type !== "number") continue;
    if (looksLikeIdColumn(stat.name)) continue;
    if (!AMOUNT_WORD.test(stat.name)) continue;
    if (stat.min === void 0 || stat.min >= 0) continue;
    const index = dataset.columns.indexOf(stat.name);
    const rows = [];
    if (index >= 0) {
      for (let r = 0; r < dataset.rows.length && rows.length < 3; r += 1) {
        const value = parseNumber(dataset.rows[r][index] ?? "");
        if (value !== void 0 && value < 0) rows.push(r + 1);
      }
    }
    const severity = Math.abs(stat.min) > Math.abs(stat.max ?? 0) ? "high" : "medium";
    findings.push({
      kind: "negative",
      severity,
      metric: stat.name,
      before: 0,
      after: stat.min,
      change: stat.min,
      contributors: [],
      evidenceRows: rows,
      detail: `\u300C${stat.name}\u300D\u51FA\u73B0\u8D1F\u503C\uFF0C\u6700\u5C0F ${fmt(stat.min)}\uFF08\u6700\u5927 ${fmt(stat.max ?? 0)}\uFF09\u3002\u8D1F\u503C\u4F1A\u62C9\u4F4E\u5408\u8BA1\uFF0C\u62A5\u544A\u7ED9\u603B\u6570\u65F6\u8981\u8BF4\u660E\u662F\u5426\u542B\u8D1F\u503C`
    });
  }
  return findings;
}
var SEVERITY_WEIGHT = { high: 3, medium: 2, low: 1 };
var MAX_FINDINGS = 12;
var TYPE_FLOOR = 1;
function rankFindings(findings) {
  const bySeverity = (a, b) => {
    const weight = SEVERITY_WEIGHT[b.severity] - SEVERITY_WEIGHT[a.severity];
    return weight !== 0 ? weight : Math.abs(b.change) - Math.abs(a.change);
  };
  if (findings.length <= MAX_FINDINGS) return findings.sort(bySeverity);
  const floored = /* @__PURE__ */ new Set();
  const kinds = [...new Set(findings.map((finding) => finding.kind))];
  for (const kind of kinds) {
    const best = findings.filter((finding) => finding.kind === kind).sort(bySeverity).slice(0, TYPE_FLOOR);
    best.forEach((finding) => floored.add(finding));
  }
  const rest = findings.filter((finding) => !floored.has(finding)).sort(bySeverity);
  const room = Math.max(0, MAX_FINDINGS - floored.size);
  return [...floored, ...rest.slice(0, room)].sort(bySeverity);
}
function scanAnomalies(dataset, preferredGroup) {
  const stats = summarize(dataset);
  const numeric = stats.filter((stat) => stat.type === "number" && !looksLikeIdColumn(stat.name));
  const dateIndex = dataset.columns.findIndex((_name, index) => {
    if (dataset.columnTypes[index] !== "text") return false;
    return dataset.rows.some((row) => monthOf(row[index] ?? "") !== void 0);
  });
  const groupIndex = preferredGroup !== void 0 && preferredGroup >= 0 && preferredGroup !== dateIndex ? preferredGroup : (
    // 启发式：基数 2–24 的文本列，且不是时间列。上限比 pickDefaultColumns
    // 的 50 宽——这里只要"能分解贡献"，32 个监测点也有意义；下限 2 是分组底线。
    dataset.columns.findIndex((_name, index) => {
      if (index === dateIndex) return false;
      if (dataset.columnTypes[index] !== "text") return false;
      const name = dataset.columns[index];
      if (looksLikeIdColumn(name)) return false;
      const distinct = stats.find((stat) => stat.name === name)?.distinct ?? 0;
      return distinct >= 2 && distinct <= 24;
    })
  );
  const valueIndex = dataset.columns.findIndex(
    (name) => numeric.find((stat) => stat.name === name) !== void 0
  );
  const coverage = {
    monthly: false,
    sparse: false,
    dimension: groupIndex >= 0 ? dataset.columns[groupIndex] : null,
    metric: valueIndex >= 0 ? dataset.columns[valueIndex] : null,
    months: 0
  };
  const findings = [];
  if (dateIndex >= 0 && valueIndex >= 0) {
    const metric = dataset.columns[valueIndex];
    const series = monthlySeries(dataset, dateIndex, valueIndex, groupIndex);
    const full = dataset.fullStats?.monthlyByGroup;
    const seriesUsed = full !== void 0 && full.metric === metric && full.points.length >= 4 ? full.points.map((point) => ({
      month: point.label,
      total: point.cells.reduce((a, b) => a + b, 0),
      count: point.count,
      byGroup: new Map(full.groups.map((label, i) => [label, point.cells[i]])),
      rows: []
    })) : series;
    coverage.months = seriesUsed.length;
    const medianRows = median(seriesUsed.map((point) => point.count));
    coverage.monthly = seriesUsed.length >= 4 && medianRows >= MONTHLY_CREDIBLE_MIN;
    coverage.sparse = seriesUsed.length >= 4 && medianRows < MONTHLY_CREDIBLE_MIN;
    if (coverage.monthly) {
      findings.push(...detectShifts(seriesUsed, metric, coverage.dimension));
      findings.push(...detectGaps(seriesUsed, metric));
      findings.push(...detectFlatline(seriesUsed, metric));
      if (groupIndex >= 0) findings.push(...detectMix(seriesUsed, metric));
    }
  }
  findings.push(...detectDuplicates(dataset));
  findings.push(...detectNegatives(dataset));
  const ranked = rankFindings(findings);
  return {
    findings: ranked,
    coverage,
    summary: {
      high: ranked.filter((item) => item.severity === "high").length,
      medium: ranked.filter((item) => item.severity === "medium").length,
      low: ranked.filter((item) => item.severity === "low").length,
      total: ranked.length
    }
  };
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  BASELINE_WINDOW,
  CROSS_TOP_N,
  GROUP_TREND_LIMIT,
  MIN_BASELINE_MONTHS,
  MIN_ROWS_FOR_YIELD,
  MIN_RUN,
  RUN_THRESHOLD,
  aggregateBy,
  computeFullStats,
  crossTabulateWithYield,
  findMonthIndex,
  groupTrend,
  looksLikeIdColumn,
  monthKey,
  parseDelimited,
  parseNumber,
  pickSecondDimension,
  scanAnomalies,
  summarize,
  summarizeColumn
});
