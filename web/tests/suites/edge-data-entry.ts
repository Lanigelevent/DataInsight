/* 畸形数据的端到端探针：用户真会导入这些东西。
 *
 * 单列 / 全同值 / 九成空值 / 列名重复 / 只有一行 / 极大极小值混列 /
 * 日期格式混乱 / 全空表——每一种都跑「导入 → brief → 校验」整条链，
 * 只看两件事：
 *   ① 会不会抛异常或产出空 brief（功能坏没坏）
 *   ② brief 里有没有 NaN / Infinity / undefined 这类字样
 *      ——它是拼进 prompt 给模型的，出现一个 NaN，模型就敢照着胡说一条
 *
 * 已有的 narrow / min / extreme 那批套件测的是**正则本身**，
 * 没有一份是从"这份数据长这样"出发跑完整条链的。 */
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { verifyReport } from '@/shared/lib/report-verify.ts'
import { summarize } from '@/shared/lib/dataset.ts'
import type { Dataset } from '@/shared/lib/dataset.ts'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

const store = new Map<string, string>()
;(globalThis as any).window = {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, String(v)) },
    removeItem: (k: string) => { store.delete(k) },
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i],
    get length() { return store.size },
  },
}
;(globalThis as any).localStorage = (globalThis as any).window.localStorage

const fromCsv = (text: string, name = 'edge.csv'): Dataset => {
  const table = parseDelimited(text)
  return {
    id: 'edge', name, importedAt: 1, categoryId: '',
    columns: table.columns, rows: table.rows,
    columnTypes: inferTypes(table.rows, table.columns.length),
    delimiter: ',', truncated: false,
  }
}

/** 一条能过校验的报告：全部数字都从 brief 里来不了，所以只看"不崩 + 无 NaN" */
const PROBE_REPORT = `# 数据概览

本报告基于导入的数据集，共若干行、若干列。

## 关键发现

- 数据的规模与分布见上文摘要。
- 各字段的完整性与分布特征已逐项列出。
- 本报告不含任何具体数字。

## 结论

数据可用，建议结合业务背景进一步解读。
`

/** 每个边界数据集跑完整条链，返回 brief 与校验结果 */
const runChain = (label: string, dataset: Dataset) => {
  let brief = ''
  let chainError = ''
  try {
    brief = buildDatasetBrief(dataset)
  } catch (error) {
    chainError = `buildDatasetBrief 抛错：${error instanceof Error ? error.message : String(error)}`
  }
  let verifyError = ''
  let check: ReturnType<typeof verifyReport> | undefined
  try {
    check = verifyReport(PROBE_REPORT, brief)
  } catch (error) {
    verifyError = `verifyReport 抛错：${error instanceof Error ? error.message : String(error)}`
  }
  // 统计也要跑：图表卡与指标带都消费它
  let statsError = ''
  try {
    summarize(dataset)
  } catch (error) {
    statsError = `summarize 抛错：${error instanceof Error ? error.message : String(error)}`
  }

  ok(`${label}：不抛异常`, chainError === '' && verifyError === '' && statsError === '',
    [chainError, verifyError, statsError].filter(Boolean).join('；'))
  ok(`${label}：brief 非空`, brief.trim() !== '', `${brief.length} 字`)
  // NaN / Infinity 漏进 prompt 是最严重的一类：模型会把它当事实写进报告
  const leaks = ['NaN', 'Infinity', 'undefined', 'null,null', '[object'].filter((token) =>
    brief.includes(token),
  )
  ok(`${label}：brief 没有 NaN / Infinity / undefined`, leaks.length === 0, leaks.join(','))
  ok(`${label}：校验器能跑出结果`, check !== undefined && check.checked >= 0,
    check ? `核对 ${check.checked} 项` : 'undefined')
  return brief
}

say('== 单列数据（没有任何分组维度）==')
runChain('单列', fromCsv('销售额\n100\n200\n300\n'))

say('\n== 全同值列（方差为 0，占比与均值都退化）==')
runChain('全同值', fromCsv('地区,销售额\n华东,500\n华东,500\n华东,500\n'))

say('\n== 九成空值 ==')
{
  const rows = Array.from({ length: 100 }, (_, i) =>
    i < 10 ? `华东,${100 + i}` : ',',
  )
  runChain('九成空值', fromCsv(`地区,销售额\n${rows.map((r) => r).join('\n')}\n`))
}

say('\n== 列名重复 ==')
runChain('列名重复', fromCsv('销售额,销售额,销售额\n100,200,300\n400,500,600\n'))

say('\n== 只有一行数据 ==')
runChain('一行', fromCsv('地区,销售额\n华东,100\n'))

say('\n== 只有表头 ==')
runChain('只有表头', fromCsv('地区,销售额\n'))

say('\n== 极大与极小值混在一列 ==')
runChain('极大极小值', fromCsv('指标,数值\n极大,1e300\n极小,1e-300\n零,0\n负,-1e300\n'))

say('\n== 日期格式混乱 ==')
runChain('日期混乱', fromCsv('日期,销售额\n2017-11-08,100\n11/8/2017,200\n2017/11/08,300\n08.11.2017,400\n十一月,500\n'))

say('\n== 数值列里混文本 ==')
runChain('数值混文本', fromCsv('销售额\n100\n暂无\n200\n-\n300\nN/A\n'))

say('\n== 超宽表（200 列）==')
{
  const columns = Array.from({ length: 200 }, (_, i) => `列${i}`)
  const rows = Array.from({ length: 5 }, (_, r) =>
    columns.map((_, c) => `${r * 200 + c}`).join(','),
  )
  runChain('超宽表', fromCsv(`${columns.join(',')}\n${rows.join('\n')}\n`))
}

say('\n== 全空表 ==')
{
  // 导入层对"第一行不像表头"是**明确抛错**的——用户看得到"请检查分隔符"。
  // 这里要固化的正是"明确拒绝"而不是静默解析出一堆空列名。
  let rejected = ''
  let dataset: Dataset | undefined
  try {
    dataset = fromCsv(',,\n,,\n,,\n')
  } catch (error) {
    rejected = error instanceof Error ? error.message : String(error)
  }
  if (rejected !== '') {
    ok('全空表：被导入层明确拒绝（不静默产出垃圾）', true, rejected)
  } else {
    runChain('全空表', dataset!)
  }
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
