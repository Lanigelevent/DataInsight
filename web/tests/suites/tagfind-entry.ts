const store = new Map<string, string>()
;(globalThis as any).window = { localStorage: {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => store.set(k, String(v)),
  removeItem: (k: string) => store.delete(k), clear: () => store.clear(),
  key: (i: number) => [...store.keys()][i], get length() { return store.size } } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
import { insightMessages } from '@/shared/lib/ai-insight.ts'
const sys = insightMessages('brief', '', { chars: 2000, scale: 'x' })[0].content
const stack: string[] = []
for (const m of sys.matchAll(/<(\/?[a-z_][a-z0-9_]*)>/g)) {
  const tag = m[1]
  if (tag.startsWith('/')) {
    const open = stack.pop()
    if (open !== tag.slice(1)) {
      say('开标签序列：' + JSON.stringify(stack.slice(-12)))
      say('全部开标签：' + JSON.stringify([...sys.matchAll(/<([a-z_][a-z0-9_]*)>/g)].map(m => m[1])))
      say('全部闭标签：' + JSON.stringify([...sys.matchAll(/<\/([a-z_][a-z0-9_]*)>/g)].map(m => m[1])))
      say(`❌ 位置 ${m.index}：</${tag.slice(1)}> 但栈顶是 <${open}>`)
      say('上下文：' + sys.slice(Math.max(0, m.index! - 260), m.index! + 60).replace(/\n/g, '⏎'))
      break
    }
  } else stack.push(tag)
}
if (stack.length === 0) say('成对')
