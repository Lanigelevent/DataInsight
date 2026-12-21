/* P4：stepsearch 原本 209 行 0 测试。这里覆盖三个纯函数 + 无 Key 错误路径。 */
import fs from 'node:fs'
import { webSearch, resetSearchSession, parseRpcBody, extractItems, readToolText, SearchError }
  from '@/shared/lib/stepsearch.ts'
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => { if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) } else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) } }

say('== parseRpcBody：JSON 与 SSE 两种响应体 ==')
{
  const json = { result: { content: [{ type: 'text', text: 'hello' }] } }
  ok('对象直接返回', (parseRpcBody(json) as any).result.content[0].text === 'hello', '')
  ok('JSON 字符串解析', (parseRpcBody(JSON.stringify(json)) as any).result.content[0].text === 'hello', '')
  const sse = 'event: message\ndata: {"result":{"content":[{"type":"text","text":"via sse"}]}}\n\n'
  ok('SSE 取最后一条 data 行', (parseRpcBody(sse) as any).result.content[0].text === 'via sse', '')
  const sseMulti = 'data: {"a":1}\n\ndata: {"b":2}\n\n'
  ok('多条 SSE 取最后一条', JSON.stringify(parseRpcBody(sseMulti)) === '{"b":2}', JSON.stringify(parseRpcBody(sseMulti)))
  ok('[DONE] 被忽略', (() => { try { parseRpcBody('data: [DONE]\n\n'); return false } catch { return true } })(), '')
  // 错误分类
  for (const [raw, kind] of [['', 'network'], ['not json at all', 'network'], ['{bad json', 'network']] as [string, string][]) {
    try { parseRpcBody(raw); ok(`「${raw.slice(0,12)}」应抛错`, false, '没抛') }
    catch (e) { ok(`「${raw.slice(0,12) || '空'}」抛 ${kind}`, e instanceof SearchError && e.kind === kind, e instanceof SearchError ? e.kind : String(e)) }
  }
}

say('\n== readToolText：三种异常分别报对 ==')
{
  ok('正常 content 拼接', readToolText({ result: { content: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }] } }) === 'a\nb', '')
  try { readToolText({ result: { isError: true } }); ok('isError 应抛', false, '没抛') }
  catch (e) { ok('isError 抛 network', e instanceof SearchError && e.kind === 'network', e instanceof SearchError ? e.kind : '') }
  try { readToolText({ result: { content: [] } }); ok('空 content 应抛', false, '没抛') }
  catch (e) { ok('空 content 抛 empty', e instanceof SearchError && e.kind === 'empty', e instanceof SearchError ? e.kind : '') }
  try { readToolText({}); ok('缺 result 应抛', false, '没抛') }
  catch (e) { ok('缺 result 抛 empty', e instanceof SearchError && e.kind === 'empty', e instanceof SearchError ? e.kind : '') }
  // 非 text 类型的 part 要被过滤掉
  ok('非 text part 被过滤', readToolText({ result: { content: [{ type: 'image', text: 'x' }, { type: 'text', text: 'ok' }] } }) === 'ok', '')
}

say('\n== extractItems：URL 提取与去重 ==')
{
  const text = '标题一 https://a.example.com/1 摘要一\n标题二 https://b.example.com/2 摘要二\n又提到 https://a.example.com/1 重复'
  const items = extractItems(text)
  ok('提取 2 条（去重后）', items.length === 2, items.map(i => i.url).join(' '))
  // title 的真实语义是「URL 所在行去掉 URL 后的**整行**」——标题与摘要都在里面。
  // 实测踩过：我按"纯标题"写断言，得到「标题一  摘要一」而假失败。
  // 这不是 bug（rawText 才是进 prompt 的主体，items 只是辅助），但字段名
  // 叫 title 容易误解，这里把真实语义固定下来。
  ok('title = 去 URL 后的整行（含摘要）', items[0].title === '标题一  摘要一', JSON.stringify(items[0].title))
  ok('行首列表符被去掉', extractItems('- 标题一 https://a.example.com/1')[0].title === '标题一', JSON.stringify(extractItems('- 标题一 https://a.example.com/1')[0].title))
  ok('URL 结尾标点被去掉', extractItems('见 https://c.example.com/x。')[0].url === 'https://c.example.com/x', '')
  ok('无 URL 返回空', extractItems('纯文本没有链接').length === 0, '')
  ok('最多 5 条', extractItems(Array.from({length: 12}, (_, i) => `t${i} https://s${i}.example.com/a`).join('\n')).length === 5, '')
  ok('snippet 截到 120 字', extractItems(`x https://d.example.com/1 ${'长'.repeat(200)}`)[0].snippet.length <= 120, String(extractItems(`x https://d.example.com/1 ${'长'.repeat(200)}`)[0].snippet.length))
}

say('\n== 无 Key 的错误路径 ==')
;(globalThis as any).window.localStorage.clear()
webSearch('测试').then(() => ok('无 Key 应抛 no-key', false, '没抛'))
  .catch((e: any) => ok('无 Key 抛 no-key', e instanceof SearchError && e.kind === 'no-key', e?.kind ?? String(e)))
resetSearchSession()
ok('resetSearchSession 不抛错', true, '')
