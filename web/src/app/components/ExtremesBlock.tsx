/* =============================================================================
 * 极值定位块：把「Sales 最大 22638」还原成「哪个对象、哪一期、第几行」
 *
 * 补的是第四个断线。`computeExtremes` 早就把定位算好了（值 + 行号 + 分组标签 +
 * 日期），但它只接进了 brief——只有生成报告时模型才看得见。用户在 App 里看到的是
 * 异常检测卡那句「第 2698 行 22638 偏高 X IQR」：**定位了，却没告诉他是哪一笔**。
 *
 * 三条纪律：
 *
 *   a) **截断了又没有全量定位时，什么都不显示**（resolveExtremes 返回 undefined）。
 *      拿截断后剩下的行去定位，会指向一个不是真正极值的行，与列统计里的全量
 *      最大值直接矛盾。用户看到「最大 22638」却在自己导入的表里找不到那一行，
 *      会以为 App 在编——**自相矛盾比没有信息更糟**。
 *
 *   b) **日期能规范化就规范化，不能就原样给**。`3/18/2015` 与 `2015-03-18`
 *      混着显示很难读，统一成 `YYYY-MM`；但「第 3 期」这类解析不出月份的标签
 *      原样留着——为了格式统一而丢掉它，比格式乱更糟。
 *
 *   c) **口径必须写在标题旁边**。定位基于多少行，与被截断的事实，
 *      读者一眼要能看到；否则全量口径的极值会被当成"我这张表里的最大值"。
 * ========================================================================== */

import { useMemo } from 'react'

import { resolveExtremes } from '@/shared/lib/extremes'
import { monthKey } from '@/shared/lib/group-yoy'
import { formatFull } from './analysis-cards'
import type { Dataset, ExtremeLocation } from '@/shared/lib/dataset'

/** 最多列几列：宽表 787 列全列出来没人读，前 3 列覆盖主要指标 */
const MAX_COLUMNS = 3

/** 「组 · 期间 · 第 N 行」——缺的段直接不出现，不留空的分隔符 */
function where(spot: ExtremeLocation): string {
  const parts: string[] = []
  if (spot.group !== undefined && spot.group !== '') parts.push(spot.group)
  // 月份粒度而不是日粒度：与同比块的期间口径一致，且日粒度在月度汇总的语境里是噪声
  const month = spot.date === undefined ? undefined : monthKey(spot.date)
  if (month !== undefined) parts.push(month)
  else if (spot.date !== undefined && spot.date !== '') parts.push(spot.date)
  if (spot.column !== undefined && spot.column !== '') parts.push(spot.column)
  parts.push(`第 ${spot.row} 行`)
  return parts.join(' · ')
}

export function ExtremesBlock({
  dataset,
  groupIndex,
  dateIndex,
}: {
  dataset: Dataset
  /** 主分组维度；-1 表示没有（定位里就不带对象名） */
  groupIndex: number
  /** 日期列；-1 表示没有 */
  dateIndex: number
}) {
  const resolved = useMemo(
    () => resolveExtremes(dataset, groupIndex, dateIndex),
    [dataset, groupIndex, dateIndex],
  )
  // 一条都定位不出来就不渲染：不留空块
  if (!resolved || resolved.pairs.length === 0) return null

  const truncated = resolved.sourceRows > resolved.scopeRows
  const scope = truncated
    ? `定位基于前 ${resolved.scopeRows.toLocaleString('zh-CN')} 行（源文件 ${resolved.sourceRows.toLocaleString('zh-CN')} 行）`
    : `全量 ${resolved.scopeRows.toLocaleString('zh-CN')} 行`

  return (
    <div className="mt-3 border-t border-border pt-3">
      <p className="text-label text-muted-foreground">极值定位（{scope}）</p>
      <ul className="mt-1.5 space-y-2">
        {resolved.pairs.slice(0, MAX_COLUMNS).map((pair) => (
          <li key={pair.column}>
            <p className="truncate text-label font-medium text-surface-foreground">{pair.column}</p>
            {pair.max && (
              <p className="mt-0.5 text-caption tabular-nums text-muted-foreground">
                最大 <span className="text-surface-foreground">{formatFull(pair.max.value)}</span>
                {' — '}
                {where(pair.max)}
              </p>
            )}
            {pair.min && (
              <p className="mt-0.5 text-caption tabular-nums text-muted-foreground">
                最小 <span className="text-surface-foreground">{formatFull(pair.min.value)}</span>
                {' — '}
                {where(pair.min)}
              </p>
            )}
            {/* 宽表的「量值较大点位清单」：专业监测报告的核心一张表。
                top[0] 就是 max，已经显示过，这里只补其余几个 */}
            {pair.top && pair.top.length > 1 && (
              <ul className="mt-0.5 space-y-0.5">
                {pair.top.slice(1).map((spot) => (
                  <li key={`${spot.row}-${spot.column ?? ''}`} className="text-caption tabular-nums text-muted-foreground">
                    较大 {formatFull(spot.value)} — {where(spot)}
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
