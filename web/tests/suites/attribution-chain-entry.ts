/* 异常归因链：从「这个月变了」追到「是量变了还是价变了」
 *
 * 重点验三件事：
 *   ① 链条四环齐全，且 share 的分母是对的（维度层除以总变化，
 *      子维度层除以**焦点组的变化**，不是都除以总变化）
 *   ② **量价分解无残差**：Δ合计 = 笔数效应 + 笔均效应，逐字相等。
 *      这是这个模块的立身之本——有残差的分解没法向用户解释
 *   ③ 量价结论的判据用占比而非符号相消：+100 笔数量与 −80 笔均
 *      相加仍是 +20，但主导因素是量；只看净变化会误判成"增长"
 */
import { buildAttributionChain } from '@/shared/lib/attribution-chain'
import type { Dataset } from '@/shared/lib/dataset'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

function make(columns: string[], columnTypes: Dataset['columnTypes'], rows: (string | number)[][]): Dataset {
  return {
    id: 'ds-chain', name: 'chain.csv', importedAt: 1, categoryId: '',
    columns,
    rows: rows.map((row) => row.map((cell) => String(cell))),
    columnTypes, delimiter: ',', truncated: false,
  } as unknown as Dataset
}

const find = (chain: ReturnType<typeof buildAttributionChain>, kind: string) =>
  chain?.links.filter((link) => link.kind === kind) ?? []

say('== ① 四环齐全，share 分母各就各位 ==')
{
  // 3 个月。第 3 个月华东翻倍：笔数不变、笔均翻倍 → 应是 price 主导
  const rows: (string | number)[][] = []
  const plan: [string, string, string, number, number][] = [
    // 月份, 区域, 品类, 该区域行数, 每行金额
    ['2024-01', '华东', '家具', 10, 100],
    ['2024-01', '华东', '文具', 10, 50],
    ['2024-01', '华南', '家具', 10, 100],
    ['2024-02', '华东', '家具', 10, 100],
    ['2024-02', '华东', '文具', 10, 50],
    ['2024-02', '华南', '家具', 10, 100],
    ['2024-03', '华东', '家具', 10, 400],   // 笔数不变、笔均 4 倍
    ['2024-03', '华东', '文具', 10, 50],
    ['2024-03', '华南', '家具', 10, 100],
  ]
  for (const [month, region, cat, count, each] of plan) {
    for (let k = 0; k < count; k += 1) rows.push([month, region, cat, String(each)])
  }
  const ds = make(['月份', '区域', '品类', '销售额'], ['text', 'text', 'text', 'number'], rows)
  const chain = buildAttributionChain(ds, '2024-03')

  ok('链条建出来了', chain !== undefined, '')
  ok('起点月份与前一月对得上', chain?.root.period === '2024-03' && chain?.root.previous === '2024-02',
    `${chain?.root.previous} → ${chain?.root.period}`)
  ok('① 指标环在', find(chain, 'metric').length === 1, '')
  ok('② 维度环在', find(chain, 'dimension').length === 1, '')
  ok('③ 子维度环在', find(chain, 'subdimension').length === 1, '')
  ok('④ 量价环有两条（笔数 + 笔均）', find(chain, 'decompose').length === 2, '')
  ok('维度层点的是贡献最大的华东',
    find(chain, 'dimension')[0]?.label === '华东', find(chain, 'dimension')[0]?.label ?? '无')
  ok('指标环 share = 1', find(chain, 'metric')[0]?.share === 1, '')
  ok('维度环 share = 该组变化 ÷ 总变化',
    Math.abs((find(chain, 'dimension')[0]?.share ?? 0) - 1) < 0.001,
    String(find(chain, 'dimension')[0]?.share))
  ok('子维度环点的是家具（华东内部变化最大的）',
    find(chain, 'subdimension')[0]?.label === '家具', find(chain, 'subdimension')[0]?.label ?? '无')
  ok('子维度环 share 的分母是焦点组变化（这里也是 1）',
    Math.abs((find(chain, 'subdimension')[0]?.share ?? 0) - 1) < 0.001,
    String(find(chain, 'subdimension')[0]?.share))
}

say('\n== ② 量价分解无残差：两项之和 = 焦点组合计变化 ==')
{
  // 华南（焦点组）：笔数 20 → 15（量减）、笔均 100 → 200（价增）。
  //   笔数效应 = (15−20) × 100 = −500
  //   笔均效应 = 15 × (200−100) = +1500
  //   合计变化 = +1000 = 两项之和（无残差）
  // 华东做陪衬：两期都 10 行 × 100，保证「区域」有 2 个值且不是焦点
  const rows: (string | number)[][] = []
  for (const [month, count, each] of [
    ['2024-02', 20, 100], ['2024-03', 15, 200],
  ] as [string, number, number][]) {
    for (let k = 0; k < count; k += 1) rows.push([month, '华南', '家具', String(each)])
    for (let k = 0; k < 10; k += 1) rows.push([month, '华东', '家具', '100'])
  }
  // 再补一个月当前提（链条要"前一期"）
  for (let k = 0; k < 10; k += 1) rows.push(['2024-01', '华南', '家具', '100'])
  for (let k = 0; k < 10; k += 1) rows.push(['2024-01', '华东', '家具', '100'])
  const ds = make(['月份', '区域', '品类', '销售额'], ['text', 'text', 'text', 'number'], rows)
  const chain = buildAttributionChain(ds, '2024-03')
  const volume = find(chain, 'decompose').find((link) => link.label === '笔数')
  const price = find(chain, 'decompose').find((link) => link.label === '笔均')

  ok('两项都建出来了', volume !== undefined && price !== undefined, '')
  ok('焦点组是变化最大的华南', find(chain, 'dimension')[0]?.label === '华南',
    find(chain, 'dimension')[0]?.label ?? '无')
  ok('笔数效应 −500（笔数 20 → 15，按前一期笔均 100 折算）', volume?.delta === -500, String(volume?.delta))
  ok('笔均效应 +1500（笔均 100 → 200，按当期笔数 15 折算）', price?.delta === 1500, String(price?.delta))
  const sum = (volume?.delta ?? 0) + (price?.delta ?? 0)
  ok('两项之和 = +1000（无残差）', Math.abs(sum - 1000) < 0.02, String(sum))
  ok('两项之和 = 焦点组合计变化（1500×... 即 3000 − 2000）',
    Math.abs(sum - ((find(chain, 'dimension')[0]?.delta ?? Number.NaN))) < 0.02,
    `${sum} vs ${find(chain, 'dimension')[0]?.delta}`)
  ok('笔均占 75%（≥70% 线）→ 判为 price', chain?.verdict === 'price', chain?.verdict ?? '无')
  ok('verdictText 提示这只是数据层面归因', chain?.verdictText.includes('数据层面'), chain?.verdictText ?? '无')
}

say('\n== ②b 两项都显著时判 both，不判 unknown ==')
{
  // 华南：笔数 20 → 10（效应 −1000）、笔均 100 → 300（效应 +2000）。
  // 占比 1000/3000 = 33%、2000/3000 = 67%，都落在 0.3–0.7 之外…
  // 换成更对称的：笔数 20 → 15（−500）、笔均 100 → 160（+900），
  // 占比 500/1400 = 36% / 64% → 仍是 price。要 both 得两项接近：
  // 笔数 20 → 14（效应 −600）、笔均 100 → 145（效应 14×45 = +630）
  // 占比 600/1230 = 49% / 51% → both
  const rows: (string | number)[][] = []
  for (const [month, count, each] of [
    ['2024-02', 20, 100], ['2024-03', 14, 145],
  ] as [string, number, number][]) {
    for (let k = 0; k < count; k += 1) rows.push([month, '华南', '家具', String(each)])
    for (let k = 0; k < 10; k += 1) rows.push([month, '华东', '家具', '100'])
  }
  for (let k = 0; k < 10; k += 1) rows.push(['2024-01', '华南', '家具', '100'])
  for (let k = 0; k < 10; k += 1) rows.push(['2024-01', '华东', '家具', '100'])
  const ds = make(['月份', '区域', '品类', '销售额'], ['text', 'text', 'text', 'number'], rows)
  const chain = buildAttributionChain(ds, '2024-03')
  const volume = find(chain, 'decompose').find((link) => link.label === '笔数')
  const price = find(chain, 'decompose').find((link) => link.label === '笔均')
  ok('笔数效应 −600', volume?.delta === -600, String(volume?.delta))
  ok('笔均效应 +630', price?.delta === 630, String(price?.delta))
  ok('两项都显著 → 判 both（不是 unknown）', chain?.verdict === 'both', chain?.verdict ?? '无')
  ok('verdictText 给出两项各自的占比', chain?.verdictText.includes('49%') && chain?.verdictText.includes('51%'),
    chain?.verdictText ?? '无')
}

say('\n== ③ 量价判据用占比，不用符号相消 ==')
{
  // 笔数翻倍（100 → 200，笔均 100 不变时的效应 = +100 × 100 = +10000），
  // 同时笔均降 5（效应 = 200 × (95−100) = −1000）。净变化 +9000，
  // 主导因素是量（占比 10000/11000 = 91%）。
  // 关键：净变化也是正的，若只看符号会两种结论都一样——
  // 所以这个用例真正要锁的是"占比判据"，不是"符号"
  const rows: (string | number)[][] = []
  for (let k = 0; k < 100; k += 1) rows.push(['2024-01', '华东', '家具', '100'])
  for (let k = 0; k < 200; k += 1) rows.push(['2024-02', '华东', '家具', '95'])
  // 华南陪衬：两期各 5 行 × 100，保证「区域」列有 2 个值且不是焦点组
  for (let k = 0; k < 5; k += 1) rows.push(['2024-01', '华南', '家具', '100'])
  for (let k = 0; k < 5; k += 1) rows.push(['2024-02', '华南', '家具', '100'])
  const ds = make(['月份', '区域', '品类', '销售额'], ['text', 'text', 'text', 'number'], rows)
  const chain = buildAttributionChain(ds, '2024-02')
  const volume = find(chain, 'decompose').find((link) => link.label === '笔数')
  const price = find(chain, 'decompose').find((link) => link.label === '笔均')
  ok('笔数效应 +10000', volume?.delta === 10000, String(volume?.delta))
  ok('笔均效应 −1000', price?.delta === -1000, String(price?.delta))
  ok('两项之和 = 华东合计变化 9000',
    Math.abs(((volume?.delta ?? 0) + (price?.delta ?? 0)) - 9000) < 0.02,
    String((volume?.delta ?? 0) + (price?.delta ?? 0)))
  ok('判据判为 volume（占比 91%，远高于 70% 线）', chain?.verdict === 'volume', chain?.verdict ?? '无')
  ok('verdictText 提示这只是数据层面归因', chain?.verdictText.includes('数据层面'), chain?.verdictText ?? '无')
}

say('\n== ④ 找不到那个月 / 没有日期列：返回 undefined，不抛 ==')
{
  const rows: (string | number)[][] = []
  for (let k = 0; k < 30; k += 1) rows.push(['2024-01', '华东', '100'])
  const ds = make(['月份', '区域', '销售额'], ['text', 'text', 'number'], rows)
  let threw = false
  try {
    ok('不存在的月份返回 undefined', buildAttributionChain(ds, '2099-01') === undefined, '')
    ok('第一期返回 undefined（没有前一期可比）', buildAttributionChain(ds, '2024-01') === undefined, '')
    const noDate = make(['区域', '销售额'], ['text', 'number'], [['华东', '100'], ['华南', '200']])
    ok('没有日期列返回 undefined', buildAttributionChain(noDate, '2024-01') === undefined, '')
  } catch {
    threw = true
  }
  ok('全程不抛', !threw, '')
}

say('\n== ⑤ 没有分组维度：只给指标环，verdict 是 unknown ==')
{
  const rows: (string | number)[][] = []
  for (const [month, each] of [['2024-01', 100], ['2024-02', 100], ['2024-03', 400]] as [string, number][]) {
    for (let k = 0; k < 30; k += 1) rows.push([month, String(each)])
  }
  const ds = make(['月份', '销售额'], ['text', 'number'], rows)
  const chain = buildAttributionChain(ds, '2024-03')
  ok('链条仍建得出（指标环）', chain !== undefined, '')
  ok('只有指标环', chain?.links.length === 1, String(chain?.links.length))
  ok('verdict 是 unknown', chain?.verdict === 'unknown', chain?.verdict ?? '无')
  ok('verdictText 说明为什么分不出', chain?.verdictText.includes('无法区分'), chain?.verdictText ?? '无')
}

say('\n== ⑥ 确定性：同一输入两次逐字相同 ==')
{
  const rows: (string | number)[][] = []
  for (const [month, region, count, each] of [
    ['2024-01', '华东', 10, 100], ['2024-01', '华南', 10, 100],
    ['2024-02', '华东', 10, 100], ['2024-02', '华南', 10, 100],
    ['2024-03', '华东', 10, 400], ['2024-03', '华南', 10, 100],
  ] as [string, string, number, number][]) {
    for (let k = 0; k < count; k += 1) rows.push([month, region, '家具', String(each)])
  }
  const ds = make(['月份', '区域', '品类', '销售额'], ['text', 'text', 'text', 'number'], rows)
  const a = JSON.stringify(buildAttributionChain(ds, '2024-03'))
  const b = JSON.stringify(buildAttributionChain(ds, '2024-03'))
  ok('两次结果相同', a === b, `${a.length} 字`)
}

say('\n== ⑦ 空表不抛 ==')
{
  let threw = false
  try {
    buildAttributionChain(make(['月份', '区域', '销售额'], ['text', 'text', 'number'], []), '2024-01')
  } catch {
    threw = true
  }
  ok('空表不抛', !threw, '')
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
