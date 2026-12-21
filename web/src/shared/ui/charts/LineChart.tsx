import { useEffect, useState, type SyntheticEvent } from 'react'

import { useElementWidth } from '@/shared/hooks/useElementWidth'
import { cn } from '@/shared/lib/cn'
import { trendDirection, type TrendDirection } from './Sparkline'

export interface LinePoint {
  x: string
  y: number
}

/**
 * 生成干净的坐标轴刻度（0 / 5,000 / 10,000 这种整数档），默认 4 档。
 *
 * 两条必须保证的性质（旧实现都踩过）：
 *  - **最后一档 ≥ 最大值**：max=12000、step=5000 时旧实现停在 10000，
 *    峰值被画到绘图区上方、被 SVG 裁掉——图看起来比真实数据低。
 *  - **区间包含 0**，负值也要有位置：全负的利润列此前整条画到图外。
 */
function niceTicks(minValue: number, maxValue: number, count = 4): number[] {
  const min = Math.min(minValue, 0)
  const max = Math.max(maxValue, 0)
  if (!Number.isFinite(min) || !Number.isFinite(max) || (min === 0 && max === 0)) return [0, 1]
  const rawStep = (max - min) / count
  const magnitude = 10 ** Math.floor(Math.log10(rawStep))
  const step =
    [1, 2, 5, 10].map((factor) => factor * magnitude).find((value) => value >= rawStep) ?? magnitude * 10
  const start = Math.floor(min / step) * step
  const end = Math.ceil(max / step) * step
  const ticks: number[] = []
  for (let value = start; value <= end + step * 1e-9; value += step) {
    // 浮点累加会产出 0.30000000000000004 这种刻度标签
    ticks.push(Math.round(value * 1e6) / 1e6)
  }
  return ticks.length >= 2 ? ticks : [0, 1]
}

const HEIGHT = 180
const PAD_LEFT = 40
const PAD_RIGHT = 12
const PAD_TOP = 16
const PAD_BOTTOM = 24

/**
 * 折线图（趋势）：2px 线 + 10% 同色面积水洗 + 末端 marker（2px 底色环）+ 末端直接标值；
 * 单系列无图例；触摸 / 点击出现竖直参考线与 tooltip（移动端没有 hover，用 tap）。
 * 网格线为发丝线实线（stroke-border），轴标与数值全部用 text token，不穿系列色。
 */
export function LineChart({
  data,
  format,
  emptyText = '没有可绘制的数据',
}: {
  data: LinePoint[]
  format?: (value: number) => string
  emptyText?: string
}) {
  const [wrapRef, width] = useElementWidth<HTMLDivElement>(300)
  const [activeIndex, setActiveIndex] = useState<undefined | number>()
  const text = format ?? ((value: number) => value.toLocaleString('zh-CN'))

  // 入场"画线"：挂载后 stroke-dashoffset 从满偏收到 0（SVG 描边生长）。
  // 切换列 / 换数据不重放——只在第一次进入页面时长一次，避免每次点列名都重画。
  const [drawn, setDrawn] = useState(false)
  useEffect(() => {
    const id = requestAnimationFrame(() => setDrawn(true))
    return () => cancelAnimationFrame(id)
  }, [])
  // dasharray 取一个必然大于路径总长的值：offset 等于它时整条线不可见
  const DASH = 4000

  if (data.length === 0) {
    return <p className="py-6 text-center text-caption text-muted-foreground">{emptyText}</p>
  }

  // 轴刻度统一紧凑格式（0 / 5K / 10K）：直接复用调用方的 format 会产出
  // 「10K 与 5,000」同轴两式的混搭（compact 与千分位的分界正好落在刻度上）
  const axisText = (value: number): string => {
    if (value === 0) return '0'
    const abs = Math.abs(value)
    if (abs >= 1_000_000) {
      return `${(value / 1_000_000).toLocaleString('zh-CN', { maximumFractionDigits: 1 })}M`
    }
    if (abs >= 1_000) return `${(value / 1_000).toLocaleString('zh-CN', { maximumFractionDigits: 1 })}K`
    return value.toLocaleString('zh-CN')
  }

  const plotWidth = Math.max(width - PAD_LEFT - PAD_RIGHT, 80)
  const plotHeight = HEIGHT - PAD_TOP - PAD_BOTTOM
  const maxY = Math.max(...data.map((point) => point.y), 0)
  const minY = Math.min(...data.map((point) => point.y), 0)
  const ticks = niceTicks(minY, maxY)
  const tickMin = ticks[0]
  const tickMax = ticks[ticks.length - 1]
  const tickSpan = tickMax - tickMin || 1

  const xAt = (index: number) =>
    PAD_LEFT + (data.length === 1 ? plotWidth / 2 : (index / (data.length - 1)) * plotWidth)
  const yAt = (value: number) => PAD_TOP + plotHeight - ((value - tickMin) / tickSpan) * plotHeight

  const path = data.map((point, index) => `${index === 0 ? 'M' : 'L'}${xAt(index)},${yAt(point.y)}`).join(' ')
  // 面积基线放在 0 轴上（不是绘图区底边）：有负值时基线要在中间，
  // 否则面积会把负值段一起涂满，视觉上变成"全是正的"
  const baseline = yAt(0)
  const areaPath =
    data.length > 1
      ? `${path} L${xAt(data.length - 1)},${baseline} L${xAt(0)},${baseline} Z`
      : ''

  const last = data[data.length - 1]
  const active = activeIndex === undefined ? undefined : data[activeIndex]

  // 趋势色：折线本体保持系列色（品牌橙，图表语言统一），末端 marker 与数值标签
  // 按首尾涨跌着色（绿涨红跌）——一眼看出这段趋势是好是坏。
  // 注意 SVG text 由 fill 着色，Tailwind 的 text-* 对它无效。
  const trend: TrendDirection = trendDirection(data.map((point) => point.y))
  const trendFill = trend === 'up' ? 'fill-success' : trend === 'down' ? 'fill-danger' : 'fill-muted-foreground'

  const pickNearest = (event: SyntheticEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const native = event.nativeEvent as MouseEvent & { touches?: TouchList }
    const clientX = native.touches && native.touches.length > 0 ? native.touches[0].clientX : native.clientX
    const x = clientX - rect.left
    const ratio = (x - PAD_LEFT) / plotWidth
    const index = Math.round(ratio * (data.length - 1))
    setActiveIndex(Math.min(Math.max(index, 0), data.length - 1))
  }

  return (
    <div ref={wrapRef} className="relative">
      <svg
        width={width}
        height={HEIGHT}
        role="img"
        aria-label={`折线图，共 ${data.length} 个数据点，最新值 ${text(last.y)}`}
        onTouchStart={pickNearest}
        onTouchMove={pickNearest}
        onMouseMove={pickNearest}
        onClick={pickNearest}
        onMouseLeave={() => setActiveIndex(undefined)}
      >
        {/* 横向网格线（发丝线实线，退到背景里） */}
        {ticks.map((tick) => (
          <g key={tick}>
            <line
              x1={PAD_LEFT}
              x2={width - PAD_RIGHT}
              y1={yAt(tick)}
              y2={yAt(tick)}
              className="stroke-border"
              strokeWidth={1}
            />
            <text
              x={PAD_LEFT - 6}
              y={yAt(tick) + 4}
              textAnchor="end"
              className="fill-muted-foreground text-caption tabular-nums"
            >
              {axisText(tick)}
            </text>
          </g>
        ))}

        {/* 面积水洗（系列色 10%）+ 折线（2px 圆接头）——随折线一起生长 */}
        {areaPath && (
          <path
            d={areaPath}
            className="fill-series-1/10 transition-opacity duration-base"
            style={{ opacity: drawn ? 1 : 0, transitionDelay: '260ms' }}
          />
        )}
        <path
          d={path}
          className="chart-draw stroke-series-1"
          strokeWidth={2}
          fill="none"
          strokeLinejoin="round"
          strokeLinecap="round"
          style={{ strokeDasharray: DASH, strokeDashoffset: drawn ? 0 : DASH }}
        />

        {/* 末端 marker：2px 底色环 + 实心点（≥8px），颜色按趋势涨跌；线画完再登场 */}
        <circle
          cx={xAt(data.length - 1)}
          cy={yAt(last.y)}
          r={4.5}
          className={cn('stroke-surface', trendFill)}
          strokeWidth={2}
          style={{ opacity: drawn ? 1 : 0, transition: 'opacity 200ms var(--ease-standard) 420ms' }}
        />
        <text
          x={Math.min(xAt(data.length - 1) + 8, width - PAD_RIGHT)}
          y={yAt(last.y) - 8}
          textAnchor={xAt(data.length - 1) > width - 60 ? 'end' : 'start'}
          className={cn('text-caption font-medium tabular-nums', trendFill)}
          style={{ opacity: drawn ? 1 : 0, transition: 'opacity 200ms var(--ease-standard) 480ms' }}
        >
          {text(last.y)}
        </text>

        {/* X 轴标签：首 / 中 / 末 */}
        {data.map((point, index) => {
          const isEdge = index === 0 || index === data.length - 1
          const isMiddle = data.length > 2 && index === Math.floor((data.length - 1) / 2)
          if (!isEdge && !isMiddle) return null
          const anchor = index === 0 ? 'start' : index === data.length - 1 ? 'end' : 'middle'
          return (
            <text
              key={`${point.x}-${index}`}
              x={xAt(index)}
              y={HEIGHT - 6}
              textAnchor={anchor}
              className="fill-muted-foreground text-caption"
            >
              {point.x.length > 8 ? `${point.x.slice(0, 8)}…` : point.x}
            </text>
          )
        })}

        {/* 触摸选中的参考点 */}
        {active && activeIndex !== undefined && (
          <>
            <line
              x1={xAt(activeIndex)}
              x2={xAt(activeIndex)}
              y1={PAD_TOP}
              y2={PAD_TOP + plotHeight}
              className="stroke-border"
              strokeWidth={1}
            />
            <circle
              cx={xAt(activeIndex)}
              cy={yAt(active.y)}
              r={5}
              className="fill-series-1 stroke-surface"
              strokeWidth={2}
            />
          </>
        )}
      </svg>

      {active && activeIndex !== undefined && (
        <div
          className="pointer-events-none absolute top-0 rounded-md border border-border bg-surface px-2 py-1 shadow-md"
          style={{
            left: Math.min(Math.max(xAt(activeIndex) - 44, 0), Math.max(width - 96, 0)),
          }}
        >
          <p className="text-caption text-muted-foreground">{active.x}</p>
          <p className="text-caption font-medium tabular-nums text-surface-foreground">{text(active.y)}</p>
        </div>
      )}
    </div>
  )
}
