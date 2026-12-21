/* =============================================================================
 * 其他工作表块：同一份文件里还有几张表，用户必须知道
 *
 * 补的是第五个断线。`ExtraSheetDigest` 在导入时就算好了每张非主表的概要
 * （行列数、列清单、数值列量级、文本列分组结构），`buildDatasetBrief` 也把它
 * 写进了 brief——生成报告时模型看得见。**但 App 里一个字都没有**：
 * `extraSheets` 只在 DataPage 的导入路径里传递保存，ProjectDetailPage
 * 从来不引用它。用户导入一个 21 张表的 xlsx，只能看到第 1 张，
 * 其余 20 张连提都没提——而那参照的 12.3 万字监测报告正是来自 21 张表。
 *
 * 三条纪律：
 *
 *   a) **必须说清"这只是概要，不是可分析的完整数据"**。digest 里没有全量行，
 *      只有导入时算的统计与前几行样本。不说这一句，用户会以为能像主表一样
 *      下钻、画图、切换维度——点了发现什么都没有，比一开始就告诉他更糟。
 *
 *   b) **宽表换个说法**。监测宽表动辄上千个日期列，把它们列出来对任何人
 *      都没有信息量。讲"多少个测点、多少个观测日期、跨度多久"才有用
 *      （与 buildDatasetBrief 同一套口径）。
 *
 *   c) **列数与表数都要限**。监测文件动辄 20+ 张、单张上千列。
 *      限不住的列表在手机上只是噪音，还会把"还有别的重要表"淹掉。
 * ========================================================================== */

import type { Dataset, ExtraSheetDigest } from '@/shared/lib/dataset'
import { formatFull } from './analysis-cards'

/** 最多列几张表：20+ 张的监测文件列前 5 张，其余一句带过 */
const MAX_SHEETS = 5
/** 每张表最多给几个数值列的量级 */
const MAX_NUMERIC = 3
/** 每张表最多给几组的分组结构 */
const MAX_GROUPS = 2
/** 列数少于此值才把列清单进形态里（列多时形态本身就是信息） */
const MAX_LISTED_COLUMNS = 6

const num = (value: number): string => formatFull(value)

/** 形态：宽表讲"测点 × 观测日期 + 跨度"，普通表讲"行 × 列" */
function shape(sheet: ExtraSheetDigest): string {
  if (sheet.dateColumns > sheet.columns.length) {
    const span =
      sheet.dateRange !== undefined ? `（${sheet.dateRange[0]} ~ ${sheet.dateRange[1]}）` : ''
    return `${sheet.rows} 个测点 × ${sheet.dateColumns} 个观测日期${span}`
  }
  const base = `${sheet.rows} 行 × ${sheet.columns.length} 列`
  // 列清单只在列数少时给：digest 的 columns 最多已截到 10 个
  // （DIGEST_MAX_COLUMNS），但那对手机仍是两行噪音。列多是这份表的形态本身，
  // 不是要一条条读的信息——限不住的列表只会把"还有别的重要表"淹掉。
  if (sheet.columns.length === 0 || sheet.columns.length > MAX_LISTED_COLUMNS) return base
  return `${base}（${sheet.columns.join('、')}）`
}

export function ExtraSheetsBlock({ dataset }: { dataset: Dataset }) {
  const sheets = dataset.extraSheets
  // 一张都没有就不渲染：不留空块（与其它块同一条纪律）
  if (sheets === undefined || sheets.length === 0) return null

  const listed = sheets.slice(0, MAX_SHEETS)
  const hidden = sheets.length - listed.length

  return (
    <div className="mt-3 border-t border-border pt-3">
      <p className="text-label text-muted-foreground">
        同一文件还有 {sheets.length} 张表（共 {sheets.length + 1} 张）
      </p>
      <ul className="mt-1.5 space-y-2.5">
        {listed.map((sheet) => {
          const numeric = sheet.numeric
            .slice(0, MAX_NUMERIC)
            .map((item) => `${item.name} 均值 ${num(item.mean)}、范围 ${num(item.min)} ~ ${num(item.max)}`)
          const groups = sheet.groups
            .slice(0, MAX_GROUPS)
            .map(
              (item) =>
                `${item.column} 前几位 ${item.top.map((top) => `${top.label} ${top.count} 行`).join('、')}`,
            )
          return (
            <li key={sheet.name}>
              <p className="truncate text-label font-medium text-surface-foreground">{sheet.name}</p>
              <p className="mt-0.5 text-caption tabular-nums text-muted-foreground">{shape(sheet)}</p>
              {numeric.length > 0 && (
                <p className="mt-0.5 text-caption leading-relaxed text-muted-foreground">
                  {numeric.join('；')}
                </p>
              )}
              {groups.length > 0 && (
                <p className="mt-0.5 text-caption leading-relaxed text-muted-foreground">
                  {groups.join('；')}
                </p>
              )}
            </li>
          )
        })}
      </ul>
      {hidden > 0 && (
        <p className="mt-1.5 text-caption text-muted-foreground">另有 {hidden} 张表未列出</p>
      )}
      {/* 纪律 a：必须说清这只是概要。不说这句，用户会以为能像主表一样分析它 */}
      <p className="mt-2 text-caption leading-relaxed text-muted-foreground">
        以上是导入时算的<span className="text-surface-foreground">概要</span>
        ，只含统计与前几行样本，不能像主表那样下钻或画图；
        要分析某一张，需重新导入该工作表。
      </p>
    </div>
  )
}
