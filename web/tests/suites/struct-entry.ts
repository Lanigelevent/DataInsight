const store = new Map<string, string>()
;(globalThis as any).window = {
  localStorage: {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => store.set(k, String(v)),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i],
    get length() { return store.size },
  },
}
;(globalThis as any).localStorage = (globalThis as any).window.localStorage

import { setReportType, listReportTypes } from '@/shared/lib/report-types.ts'
import { needsStructureBlock } from '@/shared/lib/report-structure.ts'

for (const t of listReportTypes()) {
  setReportType(t.id)
  say(t.id.padEnd(12), '注入专业规范 =', needsStructureBlock())
}
