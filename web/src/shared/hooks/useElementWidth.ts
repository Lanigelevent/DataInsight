import { useEffect, useRef, useState, type RefObject } from 'react'

/**
 * 测量容器宽度（ResizeObserver）：图表按实际像素渲染，线宽 / 圆角不随 viewBox 缩放变形。
 * 首帧拿不到宽度时返回 fallback，避免布局抖动。
 */
export function useElementWidth<T extends HTMLElement>(fallback = 300): [RefObject<T | null>, number] {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(fallback)

  useEffect(() => {
    const element = ref.current
    if (!element) return
    const measure = () => {
      const next = element.clientWidth
      if (next > 0) setWidth(next)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure)
      return () => window.removeEventListener('resize', measure)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  return [ref, width]
}
