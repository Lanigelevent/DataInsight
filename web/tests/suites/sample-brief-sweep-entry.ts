/* 诊断工具（不是断言测试）：`node <打包产物> <样本名>...` 打印该样本 brief 里
 * 新增的极值定位段与月度段，用来看口径对不对。
 *
 * **不带参数时它什么都不做、直接退出 0**——所以 npm test 全量里它是空跑通过的，
 * 别把那 138 个"通过"里的这一个当成已有覆盖。 */
import fs from 'node:fs'
import path from 'node:path'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { computeFullStats } from '@/shared/lib/dataset.ts'

function load(file: string) {
  const csv = path.join('tests/sample', `${file}.csv`)
  const table = parseDelimited(fs.readFileSync(csv, 'utf8'))
  return {
    id: file, name: `${file}.csv`, importedAt: 1, categoryId: '',
    columns: table.columns, rows: table.rows,
    columnTypes: inferTypes(table.rows, table.columns.length),
    delimiter: ',', truncated: table.truncated === true,
  }
}

const files = process.argv.slice(2)
for (const file of files) {
  const ds = load(file) as any
  const brief = buildDatasetBrief(ds)
  say(`\n========== ${file}（${ds.rows.length} 行 × ${ds.columns.length} 列） ==========`)
  // 只打印新增的两段：极值定位段、月度段。
  // 两个循环的**终止条件必须互相错开**：第一段打到月度段之前就得停，
  // 否则月度段会被打两遍——曾经就这样，看产出的人以为 brief 里真有重复段，
  // 白查了一轮（brief 本身没问题，是探针自己干扰判读）。
  const lines = brief.split('\n')
  let printing = false
  for (const line of lines) {
    if (line.startsWith('关键数值列的极值定位')) printing = true
    if (printing && (line.startsWith('数据质量') || line.startsWith('按月汇总') || line.startsWith('按月均值'))) break
    if (printing) say(line)
  }
  let printing2 = false
  for (const line of lines) {
    if (line.startsWith('按月汇总') || line.startsWith('按月均值')) printing2 = true
    if (printing2 && line.startsWith('数据质量')) break
    if (printing2) say(line)
  }
}
