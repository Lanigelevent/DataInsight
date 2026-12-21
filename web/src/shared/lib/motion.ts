/** 相邻两张卡的入场间隔：总时长 = 张数 × 该值，9 张卡约 360ms 排完 */
const STEP_MS = 45

/**
 * 卡片入场（stagger）的内联样式：配合 `animate-rise-in` 类用。
 *
 * ```tsx
 * <div className="animate-rise-in rounded-lg bg-surface p-4 shadow-card" style={riseIn(2)}>
 * ```
 *
 * 为什么是「类名 + 内联 delay」而不是包一层的 `<RiseIn>` 组件：包一层要给每张卡
 * 改结构（缩进全动、闭标签成对改），而这个页面里卡片的根元素本来就没有内联 style，
 * 加一个 delay 不冲突。也**不要**用 `.page > *` 选择器做 stagger——页面里的
 * Dialog / ActionSheet 是 inline 渲染的（fixed 定位但仍在 React 树内），选择器
 * 会把弹层也拖进入场队列、和它自己的 `animate-dialog-in` 互相覆盖。
 *
 * `index` 是页面内的序号（从 0 开始）。
 */
export function riseIn(index: number): { animationDelay: string } {
  return { animationDelay: `${Math.max(index, 0) * STEP_MS}ms` }
}
