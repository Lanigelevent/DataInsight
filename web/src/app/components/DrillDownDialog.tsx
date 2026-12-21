/* =============================================================================
 * 下钻弹层：点一根柱子，看到这个分类的明细与对比
 *
 * 与 anomaly-scan-card 同一条设计纪律：**算出来的东西要说清口径**。
 * 所以这个弹层里每个数字都带出处（占比的分母、单均的对照、明细的行号），
 * 不给"看起来是结论但不知道对标谁"的数字。
 *
 * 内容顺序按"先结论后细节"排：
 *   ① 三个大数（合计 / 笔数 / 笔均）+ 占全体比例——一眼定性
 *   ② 笔均对照——该组 vs 全体。**必须成对出现**：只给组内均值会让用户
 *      以为"这组更好"，而组内均值高可能只是因为样本少
 *   ③ 第二维度交叉——这个组内部还能怎么拆
 *   ④ 明细行——带原始行号，可回原始数据核对
 * ========================================================================== */

import { useMemo } from 'react'
import { Layers } from 'lucide-react'

import { drillDown } from '@/shared/lib/drill-down'
import type { Dataset } from '@/shared/lib/dataset'
import { formatCompact } from './analysis-cards'
import { Dialog } from '@/shared/ui/Dialog'
import { StatGrid } from '@/shared/ui/StatGrid'

const num = (value: number): string =>
  Number.isFinite(value) ? value.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) : '—'

const pct = (ratio: number, digits = 1): string =>
  Number.isFinite(ratio) ? `${(ratio * 100).toFixed(digits)}%` : '—'

export function DrillDownDialog({
  open,
  onClose,
  dataset,
  groupIndex,
  valueIndex,
  group,
  mode,
}: {
  open: boolean
  onClose: () => void
  dataset: Dataset
  groupIndex: number
  valueIndex: number
  /** 被下钻的分类值；空字符串时不渲染（父组件点哪根柱子传哪个） */
  group: string
  mode: 'sum' | 'avg'
}) {
  const detail = useMemo(
    () => (group === '' ? undefined : drillDown(dataset, groupIndex, valueIndex, group, mode)),
    [dataset, groupIndex, valueIndex, group, mode],
  )

  return (
    <Dialog open={open && detail !== undefined} onClose={onClose}>
      {detail === undefined ? null : (
        <div className="space-y-4">
          <div>
            <h2 className="font-display text-title font-semibold tracking-tight text-surface-foreground">
              {detail.group}
            </h2>
            <p className="mt-0.5 text-label text-muted-foreground">
              {detail.groupColumn} · {detail.metric}
              {detail.mode === 'avg' ? ' · 平均口径' : ' · 求和口径'}
            </p>
          </div>

          {/* 三个大数 + 占比：合计负责定性，笔数负责"这是多少笔凑出来的" */}
          <StatGrid
            items={[
              {
                label: detail.mode === 'avg' ? '单笔均值' : '合计',
                value: detail.mode === 'avg' ? num(detail.mean) : formatCompact(detail.total),
              },
              { label: '笔数', value: detail.count },
              {
                label: '占全体',
                value: detail.mode === 'avg' ? '—' : pct(detail.share, 1),
              },
            ]}
          />

          {/* 笔均对照：成对给。分母写清楚（全体 N 笔），不写"平均水平"这种含糊词 */}
          <p className="text-label text-surface-foreground">
            该组笔均 <span className="font-medium tabular-nums">{num(detail.mean)}</span>，
            全体笔均 <span className="tabular-nums">{num(detail.overall.mean)}</span>
            （共 {detail.overall.count} 笔）
            {Number.isFinite(detail.meanRatio) && (
              <>
                ，前者是后者的{' '}
                <span className="font-medium tabular-nums">{detail.meanRatio.toFixed(2)}</span> 倍
              </>
            )}
            。
          </p>

          {/* 第二维度交叉：这个组内部还能怎么拆。占比分母是该组合计，
              文案里写明——不然用户会以为是占全体的比例 */}
          {detail.crosses.map((cross) => (
            <div key={cross.dimension}>
              <h3 className="flex items-center gap-1.5 text-label font-medium text-surface-foreground">
                <Layers className="size-3.5 text-muted-foreground" aria-hidden />
                按{cross.dimension}拆（占本组 {detail.mode === 'avg' ? '笔数' : '合计'}比例）
              </h3>
              <ul className="mt-1.5 space-y-1">
                {cross.items.slice(0, 6).map((item) => (
                  <li key={item.label} className="flex items-center gap-2">
                    <span className="w-20 shrink-0 truncate text-caption text-muted-foreground" title={item.label}>
                      {item.label}
                    </span>
                    <div className="relative h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
                      <div
                        className="chart-grow absolute inset-y-0 left-0 rounded-full bg-series-1"
                        style={{ width: `${Math.max(item.share * 100, 1.5)}%` }}
                      />
                    </div>
                    <span className="w-12 shrink-0 text-right text-caption tabular-nums text-surface-foreground">
                      {formatCompact(item.value)}
                    </span>
                    <span className="w-9 shrink-0 text-right text-caption tabular-nums text-muted-foreground">
                      {Math.round(item.share * 100)}%
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}

          {/* 明细行：带原始行号。列多时横向滚动，不截断数据——
              "看不全"比"要滚动"好，前者是信息丢失。
              不用负 margin 出血：Dialog 的内容容器已有 px-4，
              行号列 sticky 时左边那 16px 正是"内容不贴屏幕边"要的留白 */}
          <div>
            <h3 className="text-label font-medium text-surface-foreground">
              明细（前 {detail.rows.length} 笔，行号按数据行计、不含表头）
            </h3>
            <div className="mt-1.5 overflow-x-auto">
              <table className="w-full border-collapse text-caption">
                <thead>
                  <tr className="text-left text-muted-foreground">
                    <th className="sticky left-0 bg-surface px-3 py-1 font-normal">行</th>
                    {dataset.columns.map((name) => (
                      <th key={name} className="whitespace-nowrap py-1 pr-3 font-normal">
                        {name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="tabular-nums text-surface-foreground">
                  {detail.rows.map((row) => (
                    <tr key={row.row} className="border-t border-border">
                      <td className="sticky left-0 bg-surface px-3 py-1 text-muted-foreground">{row.row}</td>
                      {row.cells.map((cell, index) => (
                        <td key={index} className="whitespace-nowrap py-1 pr-3">
                          {cell === '' ? '—' : cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <p className="text-caption text-muted-foreground">
            以上由本地计算得出（不调用模型），同一份数据每次结果相同；
            「行」列可回到原始数据预览里核对。
          </p>
        </div>
      )}
    </Dialog>
  )
}
