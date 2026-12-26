import { useEffect, useRef } from 'react'

/** 首次真实交互的事件；只在捕获阶段听一次，避免每个路由都挂监听。 */
export const IDLE_PREFETCH_EVENTS = ['pointerdown', 'keydown', 'touchstart', 'wheel'] as const

type IdleWindow = Window & {
  requestIdleCallback?: (callback: () => void, options?: { timeout?: number }) => number
  cancelIdleCallback?: (id: number) => void
}

/**
 * 首次真实交互后在空闲时段逐个预取路由 chunk：不在挂载即加载，避免与首屏数据/渲染争抢主线程；
 * 预取失败不阻塞页面，真正导航时由 React.lazy 重新加载。
 */
export function installIdlePrefetch(
  loaders: ReadonlyArray<() => Promise<unknown>>,
  win: Window = window,
): () => void {
  const host = win as IdleWindow
  let cancelled = false
  let started = false
  let index = 0
  let idleId = 0
  let timerId = 0
  const schedule = () => {
    if (cancelled || !started || index >= loaders.length) return
    if (host.requestIdleCallback) {
      idleId = host.requestIdleCallback(step, { timeout: 2500 })
    } else {
      timerId = win.setTimeout(step, 350)
    }
  }
  const step = () => {
    if (cancelled || index >= loaders.length) return
    const loader = loaders[index++]
    void Promise.resolve()
      .then(loader)
      .catch(() => { /* 预取失败不阻塞页面；真正导航时由 lazy 重试 */ })
      .finally(schedule)
  }
  const onInteract = () => {
    if (started) return
    started = true
    for (const event of IDLE_PREFETCH_EVENTS) win.removeEventListener(event, onInteract, true)
    schedule()
  }
  for (const event of IDLE_PREFETCH_EVENTS) {
    win.addEventListener(event, onInteract, { passive: true, capture: true })
  }
  return () => {
    cancelled = true
    for (const event of IDLE_PREFETCH_EVENTS) win.removeEventListener(event, onInteract, true)
    if (idleId) host.cancelIdleCallback?.(idleId)
    if (timerId) win.clearTimeout(timerId)
  }
}

/** React 入口：预取清单用 ref 保存最新值，挂载后只安装一次监听。 */
export function useIdlePrefetch(loaders: ReadonlyArray<() => Promise<unknown>>): void {
  const loadersRef = useRef(loaders)
  loadersRef.current = loaders
  useEffect(() => installIdlePrefetch(loadersRef.current), [])
}
