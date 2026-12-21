import { useEffect, useState } from 'react'

import { useElementWidth } from '@/shared/hooks/useElementWidth'

export type TrendDirection = 'up' | 'down' | 'flat'

/** 按首尾差判定趋势方向：|变化| < 1% 视为持平（避免噪声触发红绿闪烁） */
export function trendDirection(data: number[]): TrendDirection {
  if (data.length < 2) return 'flat'
  const first = data[0]
  const last = data[data.length - 1]
  if (first === 0) return last === 0 ? 'flat' : last > 0 ? 'up' : 'down'
  const change = (last - first) / Math.abs(first)
  if (change > 0.01) return 'up'
  if (change < -0.01) return 'down'
  return 'flat'
}

/**
 * 迷你趋势线（sparkline）：无轴无标签，只画形状——2px 白线 + 10% 白色面积。
 * 只用于深色仪表盘头图；涨跌语义不靠线色传递（monochrome 的克制原则：
 * 状态不能只依赖颜色），由旁边的「↑ 24%」徽标与折线图末端色负责。
 *
 * 类名全部写字面量（不动态拼）：Tailwind JIT 扫不到拼接类名，填充会静默丢失
 * （门禁 G8 也会拦）。
 */
export function Sparkline({ data, className }: { data: number[]; className?: string }) {
  const [wrapRef, width] = useElementWidth<HTMLDivElement>(280)
  const height = 36
  // 入场"画线"：与 LineChart 同一套描边生长（hero 卡片本身在上移，线跟着画出来）
  const [drawn, setDrawn] = useState(false)
  useEffect(() => {
    const id = requestAnimationFrame(() => setDrawn(true))
    return () => cancelAnimationFrame(id)
  }, [])
  const DASH = 2000
  if (data.length < 2) {
    return <div ref={wrapRef} className={className} style={{ height }} aria-hidden />
  }
  const max = Math.max(...data)
  const min = Math.min(...data)
  const span = max - min || 1
  const xAt = (index: number) => (index / (data.length - 1)) * width
  const yAt = (value: number) => height - 3 - ((value - min) / span) * (height - 6)
  const path = data.map((value, index) => `${index === 0 ? 'M' : 'L'}${xAt(index)},${yAt(value)}`).join(' ')
  const area = `${path} L${width},${height} L0,${height} Z`
  const last = data[data.length - 1]

  return (
    <div ref={wrapRef} className={className}>
      <svg width={width} height={height} role="img" aria-label={`趋势迷你图，最新值 ${last}`}>
        <path
          d={area}
          className="fill-hero-foreground/10 transition-opacity duration-base"
          style={{ opacity: drawn ? 1 : 0, transitionDelay: '180ms' }}
        />
        <path
          d={path}
          className="chart-draw stroke-hero-foreground"
          strokeWidth={2}
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{ strokeDasharray: DASH, strokeDashoffset: drawn ? 0 : DASH }}
        />
        <circle cx={xAt(data.length - 1)} cy={yAt(last)} r={3} className="fill-hero-foreground" />
      </svg>
    </div>
  )
}
