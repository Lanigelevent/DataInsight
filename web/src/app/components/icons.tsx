import type { SVGProps } from 'react'

/* =============================================================================
 * App 内定制图标：与 logo（等距立方体 / 数据晶格）同一套设计语言——
 * 24 网格、2px 圆头描边、几何纯化、无装饰细节。
 *
 * 为什么不全用 lucide：导航 Tab 是最高频可见的品牌触点，通用图标让 App
 * 长得和任何工具一样；而卡片 / 按钮里的功能图标（盾牌、警告、分享）
 * 识别度优先，继续用 lucide——定制它们收益低、风险高。
 *
 * 新增图标的口径：只加「品牌触点级」的（导航 / 空态 / 品牌动作），
 * 其余一律 lucide。当前集合即按此收敛。
 * ========================================================================== */

type IconProps = SVGProps<SVGSVGElement>

/** 数据 Tab：圆角表格——外框 + 表头分隔 + 首列竖线 + 两行单元格暗示 */
export function IconData(props: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      {...props}
    >
      <rect x="5" y="4.5" width="14" height="15" rx="2.5" />
      <path d="M5 9.5h14" />
      <path d="M10 9.5v10" />
      <path d="M13 13h3.5M13 16.5h2.5" />
    </svg>
  )
}

/**
 * 分析 Tab：等距立方体线性版——与 logo 同形（顶面菱形 + 两侧面），
 * 品牌一致性的关键一招：用户看到的每个立方体都指向同一个产品。
 */
export function IconAnalysis(props: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      {...props}
    >
      <path d="M12 6.6 19.5 11 12 15.4 4.5 11Z" />
      <path d="M4.5 11 12 15.4 12 20l-7.5-4.4Z" />
      <path d="M19.5 11 12 15.4 12 20l7.5-4.4Z" />
    </svg>
  )
}

/** 设置 Tab：精密齿轮——外圈 + 8 圆头齿 + 中心轴孔（比 lucide 的 Settings 更规整） */
export function IconSettings(props: IconProps) {
  const teeth = [0, 45, 90, 135, 180, 225, 270, 315].map((angle) => {
    const rad = (angle * Math.PI) / 180
    const cos = Math.cos(rad)
    const sin = Math.sin(rad)
    return {
      x1: 12 + 7 * cos,
      y1: 12 + 7 * sin,
      x2: 12 + 9.3 * cos,
      y2: 12 + 9.3 * sin,
    }
  })
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      {...props}
    >
      <circle cx="12" cy="12" r="7" />
      {teeth.map((tooth) => (
        <path key={`${tooth.x1}-${tooth.y1}`} d={`M${tooth.x1} ${tooth.y1}L${tooth.x2} ${tooth.y2}`} />
      ))}
      <circle cx="12" cy="12" r="2.6" />
    </svg>
  )
}
