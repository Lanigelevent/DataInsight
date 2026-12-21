/* 重构的价值验证：新增提取器不再被前面的分支挡掉。
   原结构里 simple 的 continue 会挡掉后面所有分支——现在不会。 */
import { extractLabelValues } from '@/shared/lib/report-verify.ts'
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => { if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) } else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) } }

say('== 单组均值不再依赖 grouped 放过 ==')
// 「单组均值」原来挂在 grouped 分支内，grouped 不匹配就被 continue 挡掉。
// 现在它自己取标签、自己判断。
const b1 = `按「cut」分组求和（price，全量数据）：
- Ideal：单组均值 3932.8，3137 行`
const m1 = extractLabelValues(b1)
ok('无「合计」的行也能提单组均值', m1.get('Ideal·单组均值')?.[0].value === 3932.8,
   JSON.stringify(m1.get('Ideal·单组均值')))

say('\n== 既有形态全部照旧 ==')
const b2 = `按「Segment」分组求和（Sales，全量数据）：
- Consumer：合计 1,161,401.34（50.6%），5191 行，单组均值 223.73`
const m2 = extractLabelValues(b2)
ok('分组合计', m2.get('Consumer')?.[0].value === 1161401.34, '')
ok('占比', m2.get('Consumer·占比')?.[0].value === 50.6, '')
ok('单组均值', m2.get('Consumer·单组均值')?.[0].value === 223.73, '')
ok('指标名跟着段标题走', m2.get('Consumer')?.[0].metric === 'Sales',
   JSON.stringify(m2.get('Consumer')))

say('\n== 互斥性未被破坏（同一行不重复提取）==')
// 「- Consumer：合计 …」不会被 SIMPLE 命中（冒号后是「合计」不是数字）
const m3 = extractLabelValues('- Consumer：合计 1,161,401.34（50.6%），5191 行，单组均值 223.73')
ok('分组行只产 3 条，未被 simple 重复', [...m3.entries()].flatMap(([k, v]) => v.map(e => k)).length === 3,
   [...m3.entries()].flatMap(([k, v]) => v.map(e => `${k}=${e.value}`)).join(' '))

// 年度 × 维度行：⓪ 提取「组·年」，SIMPLE 命中但不产（量词「年」）
const m4 = extractLabelValues('- Consumer：2015 年 266,096.88、2016 年 240,320')
const keys4 = [...m4.entries()].flatMap(([k, v]) => v.map(e => k))
ok('年度行只产「组·年」，没被当裸标签', keys4.length === 2 && keys4.every(k => k === 'Consumer·2015' || k === 'Consumer·2016'),
   keys4.join(' '))

// 月度 × 维度行：负向前查仍生效（2016 不被咬）
const m5 = extractLabelValues('- Consumer：2016-01 266,096.88')
ok('月度行没把「2016」当 Consumer 的值', m5.get('Consumer') === undefined,
   JSON.stringify(m5.get('Consumer')))
ok('月度行提取了「组·年月」', m5.get('Consumer·2016-01')?.[0].value === 266096.88, '')

say('\n== 计数行仍不计入 ==')
const m6 = extractLabelValues('- Sales：1167 个，最极端 8399.98')
ok('计数行不提标签值', m6.get('Sales') === undefined, JSON.stringify(m6.get('Sales')))

say('\n== 环比 / 同比不依赖 - 前缀 ==')
const m7 = extractLabelValues(
  '月度环比（同口径）：\n' +
  '  2018-12 环比：-29.2%（118,447.81 → 83,829.31）\n' +
  '  2018 年同比：+20.4%（609,205.86 → 733,215.19）')
ok('环比带符号提取', m7.get('2018-12·环比')?.[0].value === -29.2, JSON.stringify(m7.get('2018-12·环比')))
ok('同比带符号提取', m7.get('2018·同比')?.[0].value === 20.4, '')

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
