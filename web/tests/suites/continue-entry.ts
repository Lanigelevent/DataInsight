/* 截断续写测试：验证 chatStep 的续写管线 */
import { chatStep, setApiKey, setVendorId, setModel } from '@/shared/lib/stepfun.ts'

const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage

let pass = 0, fail = 0
const ok = (l, c, d = '') => { if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) } else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) } }

// 用 fetch mock 模拟"前两次截断、第三次写完"
const calls: any[] = []
let round = 0
;(globalThis as any).fetch = async (_url: string, init: any) => {
  const body = JSON.parse(init.body)
  calls.push(body)
  round += 1
  const truncated = round <= 2
  const content = truncated ? `第${round}段内容`.repeat(50) : '最后一段完整内容'
  return {
    ok: true,
    status: 200,
    json: async () => ({
      choices: [{ message: { content }, finish_reason: truncated ? 'length' : 'stop' }],
      usage: { total_tokens: 100 },
      model: body.model,
    }),
  }
}

setApiKey('test-key')
setVendorId('stepfun')
setModel('step-5-preview')

say('\n== 续写行为 ==')
const r = await chatStep([{ role: 'user', content: '写一份很长的报告' }], 'step-5-preview', { temperature: 0.7, targetChars: 5000 })
ok('共发起 3 次请求（1 生成 + 2 续写）', calls.length === 3, String(calls.length))
ok('内容已拼接', r.content.includes('第1段内容') && r.content.includes('第2段内容') && r.content.includes('最后一段完整内容'), `${r.content.length} 字`)
ok('最终标记为未截断', r.truncated === false)
ok('续写请求带上了已写内容', String(calls[1].messages.some((m: any) => String(m.content).includes('第1段内容'))))
ok('续写要求不重复', String(calls[1].messages.some((m: any) => String(m.content).includes('不要重复'))))
ok('续写知晓总目标', String(calls[1].messages.some((m: any) => String(m.content).includes('目标篇幅约 5000 字'))))
ok('续写知道已写多少', String(calls[1].messages.some((m: any) => /目前已写约 \d+ 字/.test(String(m.content)))))
ok('token 用量有累计', (r.totalTokens ?? 0) >= 100, String(r.totalTokens))

say('\n== 没截断时不续写 ==')
calls.length = 0
round = 0
;(globalThis as any).fetch = async (_url: string, init: any) => {
  calls.push(JSON.parse(init.body))
  return {
    ok: true, status: 200,
    json: async () => ({ choices: [{ message: { content: '一次就写完了', finish_reason: 'stop' } }], usage: { total_tokens: 50 } }),
  }
}
const r2 = await chatStep([{ role: 'user', content: '短报告' }], 'step-5-preview', {})
ok('只发 1 次请求', calls.length === 1, String(calls.length))
ok('内容原样返回', r2.content === '一次就写完了')
ok('truncated 为 false', r2.truncated === false)

say('\n== 可关闭续写 ==')
calls.length = 0
round = 0
;(globalThis as any).fetch = async (_url: string, init: any) => {
  calls.push(JSON.parse(init.body))
  return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '被截断的内容' }, finish_reason: 'length' }], usage: { total_tokens: 30 } }) }
}
const r3 = await chatStep([{ role: 'user', content: 'x' }], 'step-5-preview', { continueOnTruncate: false })
ok('不续写，只 1 次请求', calls.length === 1, String(calls.length))
ok('仍标记为截断', r3.truncated === true)

say('\n== 续写次数上限 ==')
calls.length = 0
round = 0
;(globalThis as any).fetch = async (_url: string, init: any) => {
  calls.push(JSON.parse(init.body))
  return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '永远写不完' }, finish_reason: 'length' }], usage: { total_tokens: 10 } }) }
}
const r4 = await chatStep([{ role: 'user', content: 'x' }], 'step-5-preview', {})
ok('最多 1 + 3 次后停止', calls.length === 4, String(calls.length))
ok('仍如实标记截断', r4.truncated === true)
ok('内容仍是拼接的', r4.content === '永远写不完'.repeat(4), `${r4.content.length} 字`)

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
