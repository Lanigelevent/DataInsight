import { insightMessages } from '@/shared/lib/ai-insight.ts'
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
const sys = insightMessages('x','')[0].content
const m = /<conflict_resolution>[\s\S]*?<\/conflict_resolution>/.exec(sys)!
say(`冲突裁决段（${m[0].length} 字）：\n`)
say(m[0])
