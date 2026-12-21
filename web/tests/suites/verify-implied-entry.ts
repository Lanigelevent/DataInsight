/* 隐含算式层：句子里写着算式、只是没写成 A ÷ B
 *
 * 这一层要同时做到两件相反的事，所以测试必须成对：
 *   ① **授权**——「229.86 是 54.49 的 4.2 倍」是对的，不该标"疑似编造"
 *      （实测我写的 22 份报告被误报 30 处，用户因此对告警脱敏）
 *   ② **抓错**——同一句若写 3.8 倍，必须报"算错了"并给出应为多少
 *      （unsourced 只是"查不到依据"，这是"依据就在句子里、还算错了"）
 *
 * 另有三条纪律各有反向用例：操作数不在白名单不验（防编造数字互相验证）、
 * 日期不当操作数（年份陷阱）、假设句不验。
 */
import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv'
import { buildDatasetBrief } from '@/shared/lib/dataset-brief'
import { verifyReport } from '@/shared/lib/report-verify'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv', 'utf8'))
const ds = { id: 's', name: 'superstore.csv', importedAt: 1, categoryId: '', columns: t.columns, rows: t.rows,
  columnTypes: inferTypes(t.rows, t.columns.length), delimiter: ',', truncated: false } as any
const brief = buildDatasetBrief(ds)
const verify = (line: string) => verifyReport(line, brief)

say('== ① 授权：正确的派生算式不再标"疑似编造" ==')
{
  // 229.86 ÷ 54.49 = 4.218，报告写 4.2——两个操作数都在白名单
  const r = verify('Sales 均值 229.86 是中位数 54.49 的 4.2 倍。')
  ok('4.2 不再进 unsourced', !r.unsourced.some((u) => u.value === '4.2'),
    r.unsourced.map((u) => u.value).join(',') || '无')
  ok('也不进 arithmetic（它是对的）', r.arithmetic.length === 0, `${r.arithmetic.length} 条`)

  // 从 A 到 B「为 Z 倍」：83,829.31 ÷ 18,542.52 = 4.5216
  const r2 = verify('Sales 从 2017-01 的 18,542.52 元到 2018-12 的 83,829.31 元，首尾为 4.52 倍。')
  ok('4.52 不再进 unsourced', !r2.unsourced.some((u) => u.value === '4.52'),
    r2.unsourced.map((u) => u.value).join(',') || '无')
  ok('从…到…的算式也不误报', r2.arithmetic.length === 0, `${r2.arithmetic.length} 条`)
}

say('\n== ② 抓错：派生算式算错时必须报，并给出应为多少 ==')
{
  // 229.86 ÷ 54.49 = 4.218，故意写 3.8
  const r = verify('Sales 均值 229.86 是中位数 54.49 的 2.9 倍。')
  ok('报了一条算术错', r.arithmetic.length === 1, `${r.arithmetic.length} 条`)
  ok('指出报告写的是 2.9', r.arithmetic[0]?.claimed === '2.9', r.arithmetic[0]?.claimed ?? '无')
  ok('给出实际值 4.22', Math.abs((r.arithmetic[0]?.expected ?? 0) - 4.218) < 0.01,
    r.arithmetic[0]?.expected.toFixed(3) ?? '无')
  // 算错的那个数**不授权**：它照样进 unsourced，一个人看到两处告警
  ok('算错的数同时仍进 unsourced（两处告警比一处好）',
    r.unsourced.some((u) => u.value === '2.9'), r.unsourced.map((u) => u.value).join(','))

  // 从 A 到 B「增长 Z 倍」：(B−A)/A。20,301.12 → 58,872.35 应为 1.9，
  // 故意写 2.5
  const r2 = verify('从 2018-02 的 20,301.12 元反弹至 2018-03 的 58,872.35 元，增长 2.5 倍。')
  ok('增长倍率算错也报', r2.arithmetic.length === 1, `${r2.arithmetic.length} 条`)
  ok('期望值约 1.9', Math.abs((r2.arithmetic[0]?.expected ?? 0) - 1.9) < 0.02,
    r2.arithmetic[0]?.expected.toFixed(3) ?? '无')
}

say('\n== ③ 抓错：百分比变化同样验（涨幅 / 回落）==')
{
  // 20,301.12 → 58,872.35 涨幅应为 190.0%，故意写 150%
  const r = verify('从 2018-02 的 20,301.12 元反弹至 2018-03 的 58,872.35 元，涨幅 150%。')
  ok('百分比变化算错报出来', r.arithmetic.length === 1, `${r.arithmetic.length} 条`)
  ok('期望值约 190', Math.abs((r.arithmetic[0]?.expected ?? 0) - 190) < 0.5,
    r.arithmetic[0]?.expected.toFixed(2) ?? '无')

  // 正确的写法该被授权
  const r2 = verify('从 2018-02 的 20,301.12 元反弹至 2018-03 的 58,872.35 元，涨幅 190.0%。')
  ok('写对了就不报', r2.arithmetic.length === 0, `${r2.arithmetic.length} 条`)
  ok('190.0 被授权', !r2.unsourced.some((u) => u.value === '190.0'), r2.unsourced.map((u) => u.value).join(','))
}

say('\n== ④ 纪律 a：操作数不在白名单就不验（防编造数字互相验证）==')
{
  // 3 和 7 都不在白名单里（不是这份数据的统计值），"3 是 7 的 2 倍"看着像算式，
  // 但两个操作数本身不可信——验它等于给一对编造数字盖"已核对"的章
  const r = verify('某指标 47.31 是另一指标 62.85 的 1.3 倍。')
  ok('不验算（不报算术错）', r.arithmetic.length === 0, `${r.arithmetic.length} 条`)
  ok('也不授权 2（宁可保留误报，不可放过错数）',
    r.unsourced.some((u) => u.value === '1.3'), r.unsourced.map((u) => u.value).join(','))
}

say('\n== ⑤ 年份不当操作数（实测三条误报全是这个）==')
{
  // 2017 / 2018 都在白名单里（作为年份统计出现），若被当操作数，
  // 2018÷2017=1.0005 会把正确的"4.52 倍"判成算错
  const r = verify('Sales 从 2017-01 的 18,542.52 元到 2018-12 的 83,829.31 元，首尾为 4.52 倍。')
  ok('年份没被当操作数', r.arithmetic.length === 0, `${r.arithmetic.length} 条`)
  ok('句子里其它年份片段的数也不误报',
    !r.arithmetic.some((a) => a.expected > 0.9 && a.expected < 1.1), '')
}

say('\n== ⑥ 假设句不验（"假设 A 是 B 的两倍"不是断言）==')
{
  const r = verify('假设销售额是中位数的 9 倍，那么总和会达到 54.49 的 9 倍。')
  ok('假设句不报算术错', r.arithmetic.length === 0, `${r.arithmetic.length} 条`)
}

say('\n== ⑦ 跨从句指代不猜（宁可漏，不可错配）==')
{
  // 「均值 28.84 元，均值是中位数的 3.3 倍」——A 在句子更前面，
  // 同行正则抓不到。此时该做的是**跳过**，而不是猜一个操作数。
  const r = verify('Profit 中位数 8.74 元，均值 28.84 元，均值是中位数的 3.3 倍。')
  ok('不猜操作数（不报算错）', r.arithmetic.length === 0, `${r.arithmetic.length} 条`)
  ok('保留 unsourced 提示（漏报比错判好）',
    r.unsourced.some((u) => u.value === '3.3'), r.unsourced.map((u) => u.value).join(','))
}

say('\n== ⑧ 确定性与边界 ==')
{
  const line = 'Sales 均值 229.86 是中位数 54.49 的 4.2 倍。'
  ok('两次调用逐字相同', JSON.stringify(verify(line)) === JSON.stringify(verify(line)), '')
  for (const odd of ['', '   ', '没有数字的一句话', '是 的 倍', '从 到 增长 倍']) {
    let threw = ''
    try { verify(odd) } catch (e) { threw = e instanceof Error ? e.message : String(e) }
    ok(`残缺输入不抛（${odd.slice(0, 12) || '空'}）`, threw === '', threw)
  }
  // 除零：A=0 时算不出期望值，必须跳过而不是给出 Infinity
  const zero = verify('销售额 0 是去年的 5 倍。')
  ok('除零不抛也不报 Infinity', !zero.arithmetic.some((a) => !Number.isFinite(a.expected)),
    zero.arithmetic.map((a) => String(a.expected)).join(',') || '无')
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
