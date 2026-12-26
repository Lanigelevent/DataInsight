/* 首次交互后的空闲路由预取：挂载不预取、交互后按顺序空闲加载、失败不阻塞、清理可撤销。 */
import { installIdlePrefetch, IDLE_PREFETCH_EVENTS } from '@/shared/hooks/useIdlePrefetch'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

class FakeWindow {
  listeners = new Map<string, Set<() => void>>()
  idleCallbacks: Array<() => void> = []
  cancelled = 0
  addEventListener(type: string, fn: () => void) {
    const set = this.listeners.get(type) ?? new Set()
    set.add(fn)
    this.listeners.set(type, set)
  }
  removeEventListener(type: string, fn: () => void) {
    this.listeners.get(type)?.delete(fn)
  }
  requestIdleCallback(cb: () => void) {
    this.idleCallbacks.push(cb)
    return this.idleCallbacks.length
  }
  cancelIdleCallback() { this.cancelled += 1 }
  setTimeout = setTimeout
  clearTimeout = clearTimeout
  fire(type: string) {
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn()
  }
}

say('== ① 挂载即监听首次交互，不在挂载时预取 ==')
{
  const w = new FakeWindow()
  const calls: string[] = []
  const loaders = [
    () => { calls.push('a'); return Promise.resolve() },
    () => { calls.push('b'); return Promise.resolve() },
    () => { calls.push('c'); return Promise.resolve() },
  ]
  const cleanup = installIdlePrefetch(loaders, w as unknown as Window)
  ok('四个交互事件都在监听', IDLE_PREFETCH_EVENTS.every((e) => (w.listeners.get(e)?.size ?? 0) === 1), String(w.listeners.size))
  ok('挂载后尚未预取', calls.length === 0 && w.idleCallbacks.length === 0, calls.join(','))
  w.fire('pointerdown')
  ok('第一次交互后移除四个事件监听', IDLE_PREFETCH_EVENTS.every((e) => (w.listeners.get(e)?.size ?? 0) === 0))
  ok('交互后只调度一次空闲回调', w.idleCallbacks.length === 1 && calls.length === 0, `idle=${w.idleCallbacks.length}`)
  w.idleCallbacks.shift()!()
  await flush()
  ok('空闲回调一次只加载一个', calls.join(',') === 'a', calls.join(','))
  while (w.idleCallbacks.length > 0) {
    w.idleCallbacks.shift()!()
    await flush()
  }
  ok('逐个加载完且顺序一致', calls.join(',') === 'a,b,c', calls.join(','))
  ok('全部加载完不再调度', w.idleCallbacks.length === 0)
  cleanup()
}

say('\n== ② 单项预取失败不阻塞后续，清理后不再响应 ==')
{
  const w = new FakeWindow()
  const calls: string[] = []
  const cleanup = installIdlePrefetch([
    () => { calls.push('bad'); return Promise.reject(new Error('chunk failed')) },
    () => { calls.push('ok'); return Promise.resolve() },
  ], w as unknown as Window)
  w.fire('keydown')
  while (w.idleCallbacks.length > 0) {
    w.idleCallbacks.shift()!()
    await flush()
  }
  ok('失败项之后仍继续预取下一项', calls.join(',') === 'bad,ok', calls.join(','))
  w.fire('pointerdown')
  ok('交互已消费后再次事件不重复调度', w.idleCallbacks.length === 0)
  cleanup()
}

say('\n== ③ 同步抛错也只跳过该项并继续后续预取 ==')
{
  const w = new FakeWindow()
  const calls: string[] = []
  const cleanup = installIdlePrefetch([
    () => { calls.push('sync-throw'); throw new Error('sync boom') },
    () => { calls.push('after'); return Promise.resolve() },
  ], w as unknown as Window)
  w.fire('wheel')
  while (w.idleCallbacks.length > 0) {
    w.idleCallbacks.shift()!()
    await flush()
  }
  ok('同步抛错的 loader 不阻断后续预取', calls.join(',') === 'sync-throw,after', calls.join(','))
  cleanup()
}

say('\n== ④ 卸载清理：监听撤销、待执行空闲回调取消 ==')
{
  const w = new FakeWindow()
  const calls: string[] = []
  const cleanup = installIdlePrefetch([() => { calls.push('a'); return Promise.resolve() }], w as unknown as Window)
  w.fire('touchstart')
  ok('已调度一个待执行回调', w.idleCallbacks.length === 1)
  cleanup()
  ok('清理取消已调度的空闲回调', w.cancelled === 1, `cancelled=${w.cancelled}`)
  w.idleCallbacks.shift()?.()
  await flush()
  ok('清理后即使回调被调用也不再加载', calls.length === 0, calls.join(','))
}

say(`\n通过 ${pass}，失败 ${fail}`)
if (fail > 0) process.exit(1)
