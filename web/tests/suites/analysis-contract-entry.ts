/* 分析模块的契约基线：重构 yearOverYear / groupYearOverYear / resolveExtremes /
 * crossTabulateWithYield / groupTrend 之前，必须先证明"重构不改输出"。
 *
 * 与 tests/baseline/ 下另两份基线（label / brief）同一个思路，但补的是**另一半**：
 * label 与 brief 覆盖的是"生成报告给模型看的那条链"（extractLabelValues /
 * buildDatasetBrief），而这一份覆盖的是**App 界面直接渲染的五个分析结论**。
 * 第 34~40 轮新加的这些模块此前**没有任何回归安全网**——改一个阈值、
 * 换一次排序、动一下列选择，全量回归照样全绿，因为断言查的是"渲染出了标题"。
 *
 * 三条设计纪律：
 *
 *   a) **完全复刻 UI 的调用路径**。列索引不是写死的，而是走
 *      pickDefaultColumns → findMonthIndex → pickSecondDimension——
 *      和 ProjectDetailPage.tsx 里那四个 useMemo 一模一样。这样
 *      "列选择变了"这件事也会被基线抓住（它的影响面正是所有分析结论）。
 *
 *   b) **"没有结论"也要进基线**。monthIndex < 0、category = -1、
 *      函数返回 undefined——这些"什么都不显示"的情形是纪律（见各模块
 *      文件头的 a/b/c 条），重构时最容易悄悄变成"随便显示点什么"。
 *      所以基线里存的是 null，不是"跳过这个样本"。
 *
 *   c) **dump 是显式动作**。`node <产物> dump` 才会重写基线，且必须在校验
 *      失败并确认"这次变是有意的"之后做——提交信息里要写清为什么变。
 *      这与 AGENTS.md 对契约基线的要求一致。
 */
import fs from 'node:fs'
import path from 'node:path'

import { parseDelimited, inferTypes, limitRows } from '@/shared/lib/csv'
import { pickDefaultColumns } from '@/shared/lib/dataset'
import type { Dataset } from '@/shared/lib/dataset'
import { yearOverYear } from '@/shared/lib/yoy'
import { findMonthIndex, groupYearOverYear } from '@/shared/lib/group-yoy'
import { resolveExtremes } from '@/shared/lib/extremes'
import { crossTabulateWithYield, pickSecondDimension } from '@/shared/lib/cross-tab'
import { groupTrend } from '@/shared/lib/group-trend'

// 这五个模块不读 localStorage，但 import 链上拖着 ai-insight（brief 侧），
// 它构造时要用 window.localStorage。与另两份契约套件同样地 mock 一份。
const store = new Map()
;(globalThis as any).window = {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, String(v)),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i],
    get length() {
      return store.size
    },
  },
}
;(globalThis as any).localStorage = (globalThis as any).window.localStorage

const FILE = 'tests/baseline/analysis-baseline.json'
const names = fs
  .readdirSync('tests/sample')
  .filter((f) => f.endsWith('.csv'))
  .map((f) => f.replace(/\.csv$/, ''))
  .sort()

/** 与导入时一致地构造 Dataset（limitRows 决定 truncated，而截断会影响 extremes 的口径） */
function datasetOf(name: string): Dataset {
  const t = parseDelimited(fs.readFileSync(path.join('tests/sample', `${name}.csv`), 'utf8'))
  const l = limitRows(t)
  return {
    id: name,
    name: `${name}.csv`,
    importedAt: 1,
    categoryId: '',
    columns: l.columns,
    rows: l.rows,
    columnTypes: inferTypes(l.rows, l.columns.length),
    delimiter: l.delimiter,
    truncated: l.truncated,
  } as unknown as Dataset
}

/** 一个样本在五个模块上的完整输出。**列选择本身也进基线**（纪律 a）。 */
function analyze(name: string): Record<string, unknown> {
  const ds = datasetOf(name)
  const defaults = pickDefaultColumns(ds)
  const month = findMonthIndex(ds)

  // 与 UI 一致：分组列 / 数值列越界就不调（ProjectDetailPage 里是 Math.min 夹过一次）
  const g = defaults.category < 0 ? -1 : Math.min(defaults.category, ds.columns.length - 1)
  const v = defaults.value < 0 ? -1 : Math.min(defaults.value, ds.columns.length - 1)
  const second = g < 0 ? -1 : pickSecondDimension(ds, g)

  const usable = g >= 0 && v >= 0
  return {
    // 列选择：变了它，下面五个结论全变，所以它是基线的一部分
    columns: { category: defaults.category, value: defaults.value, x: defaults.x, month, second },
    yoy: yearOverYear(ds) ?? null,
    groupYoY: month < 0 || !usable ? null : (groupYearOverYear(ds, g, v, month) ?? null),
    extremes: month < 0 || !usable ? null : (resolveExtremes(ds, g, month) ?? null),
    crossTab: second < 0 || !usable ? null : (crossTabulateWithYield(ds, g, second, v) ?? null),
    groupTrend: month < 0 || !usable ? null : (groupTrend(ds, g, v, month) ?? null),
  }
}

const out: Record<string, Record<string, unknown>> = {}
for (const name of names) out[name] = analyze(name)

const mode = process.argv[2] ?? 'check'
if (mode === 'dump') {
  fs.writeFileSync(FILE, JSON.stringify(out))
  const modules = ['yoy', 'groupYoY', 'extremes', 'crossTab', 'groupTrend']
  const filled = modules.map(
    (m) => `${m} ${names.filter((n) => out[n][m] !== null).length}`,
  )
  say(`分析基线已写入 ${FILE}：${names.length} 个样本（${filled.join(' / ')}）`)
} else {
  const base = JSON.parse(fs.readFileSync(FILE, 'utf8')) as Record<string, Record<string, unknown>>
  let diff = 0
  const modules = ['yoy', 'groupYoY', 'extremes', 'crossTab', 'groupTrend']

  for (const name of names) {
    const a = base[name]
    const b = out[name]
    if (a === undefined) {
      diff += 1
      say(`✗ ${name}：基线里没有这个样本（新增样本？先 dump）`)
      continue
    }
    if (JSON.stringify(a) === JSON.stringify(b)) continue

    diff += 1
    say(`✗ ${name}：与基线不一致`)
    // 报错要能直接指认"哪个模块、哪一条"——笼统一句"不一致"等于让人手工 diff 1MB
    for (const m of ['columns', ...modules]) {
      const sa = JSON.stringify(a[m] ?? null)
      const sb = JSON.stringify(b[m] ?? null)
      if (sa === sb) continue
      say(`    ${m}：基线 ${sa.slice(0, 160)}`)
      say(`    ${' '.repeat(m.length)}  现在 ${sb.slice(0, 160)}`)
    }
  }

  // 反向：基线里多出的样本（删了样本却没重新 dump）也要报
  const extra = Object.keys(base).filter((n) => !names.includes(n))
  if (extra.length > 0) {
    diff += extra.length
    say(`✗ 基线多出 ${extra.length} 个样本：${extra.slice(0, 5).join('、')}（样本删了？重新 dump）`)
  }

  if (diff === 0) {
    const nonNull = modules.map((m) => `${m} ${names.filter((n) => out[n][m] !== null).length}`).join(' / ')
    say(`✓ ${names.length} 个样本 × ${modules.length} 个模块与基线完全一致（${nonNull}）`)
  } else {
    say(`✗ ${diff} 处不一致（确认变动是有意的？node <产物> dump，并在提交信息里说明为什么）`)
  }

  /* ------------------------------------------------------------------ *
   * 覆盖度下限：防"基线全 null 也算一致"
   *
   * 基线是逐条比对的，所以**它绿只证明"和上次一样"**。如果某次改动让
   * findMonthIndex 对所有样本都返回 -1，五个模块会集体变 null——只要基线
   * 也是在同一状态下 dump 的，它就永远绿，而实际保护已经归零。
   *
   * 这是"契约基线"这类测试的固有盲区：它防漂移，不防消失。
   * 所以把各模块的**非空样本数**钉一个下限（取 2026-10-23 首份基线的下沿），
   * 覆盖大幅缩小就必须有人来看一眼、决定是"改动有意的"还是"路径断了"。
   *
   * 顺带它也是一条**真实分布的报告**：50 个样本里只有 9 个有可解析的
   * 月份列，所以四个按月对齐的模块天然只覆盖那 9 个。这个事实写在这里，
   * 比让人以为"50 个样本全覆盖"要好。
   * ------------------------------------------------------------------ */
  {
    const FLOOR: Record<string, number> = {
      yoy: 5,
      groupYoY: 3,
      extremes: 5,
      crossTab: 10,
      groupTrend: 5,
    }
    say('')
    let thin = 0
    for (const m of modules) {
      const n = names.filter((name) => out[name][m] !== null).length
      if (n < FLOOR[m]) {
        thin += 1
        say(`✗ ${m} 只覆盖 ${n} 个样本，低于下限 ${FLOOR[m]}——是模块失效了，还是样本集变了？`)
      } else {
        say(`  ok   ${m} 覆盖 ${n} 个样本（下限 ${FLOOR[m]}）`)
      }
    }
    if (thin > 0) diff += thin
  }

  process.exit(diff === 0 ? 0 : 1)
}
