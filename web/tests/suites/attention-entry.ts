/* 「接下来该看什么」：排序判据、三档顺序、上限与可解释性
 *
 * 这个模块的风险不在算错（它不算），而在三处**越界**：
 *   ① 把 blocking 排在 insight 之后——用户先去看"+650%"，
 *      而那可能是 12 行重复行造出来的；
 *   ② 排出一条说不清依据的推荐——用户只会当噪声划过去；
 *   ③ 超过 3 条——回到平铺，等于没做。
 *
 * 所以测试重点全在纪律上：顺序、可解释、上限、确定性。
 * 分析正确性由 anomaly-scan-entry 保证（本模块不重算，见 attention.ts 文件头 a）。
 */
import { planAttention } from '@/shared/lib/attention'
import { scanAnomalies, type AnomalyScan } from '@/shared/lib/anomaly-scan'
import type { Dataset } from '@/shared/lib/dataset'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

function make(
  columns: string[],
  columnTypes: Dataset['columnTypes'],
  rows: (string | number)[][],
): Dataset {
  return {
    id: 'ds-attention', name: 'attention.csv', importedAt: 1, categoryId: '',
    columns,
    rows: rows.map((row) => row.map((cell) => String(cell))),
    columnTypes, delimiter: ',', truncated: false,
  } as unknown as Dataset
}

/** 一份触发四类 blocking 的数据：
 *  订单号重复 / 缺 2024-04 / 05–07 连续同值（塌陷）/ 利润有负值。
 *  每月 30 行：低于 MONTHLY_CREDIBLE_MIN 时序检测整体不跑，那 gap 与 flatline 都出不来。 */
function allBlocking(): Dataset {
  const rows: (string | number)[][] = []
  // 月度销售额：01–03 有波动，04 缺失，05–07 连续同值
  const monthly = [1000, 1010, 1005, 1000, 1000, 1000]
  const labels = ['2024-01', '2024-02', '2024-03', '2024-05', '2024-06', '2024-07']
  labels.forEach((month, index) => {
    for (let k = 0; k < 30; k += 1) {
      rows.push([
        // 订单号：**跨月唯一**，只有每月前 2 行共用一个号（偶发录重）。
        // 唯一值比例 = 6×29 / 180 ≈ 96.7%，够得上"疑似主键"。
        // （第二版忘了带月份前缀，6 个月共用同一批号，全局比例只有 16.7%
        //  ——那是实体 ID 的形态，duplicate 照样一条不报。）
        `ORD-${month.slice(5)}-${k < 2 ? 'DUP' : String(k).padStart(4, '0')}`,
        month,
        k % 2 === 0 ? '华东' : '华南',
        String(monthly[index] / 30),
        // 利润：每月前 3 行为负
        k < 3 ? String(-50 - k) : String(20 + k),
      ])
    }
  })
  return make(
    ['订单号', '月份', '区域', '销售额', '利润'],
    ['text', 'text', 'text', 'number', 'number'],
    rows,
  )
}

const planOf = (dataset: Dataset) => planAttention(dataset, scanAnomalies(dataset))

say('== ① 一份"干净"的数据：一条都不给，且说清没有要处理的事 ==')
{
  // 六个月平稳（波动 ±1%，远低于自适应阈值下限 30%），无重复、无负值
  const rows: (string | number)[][] = []
  const base = [1000, 1005, 998, 1002, 996, 1001]
  base.forEach((value, index) => {
    const month = `2024-${String(index + 1).padStart(2, '0')}`
    for (let k = 0; k < 30; k += 1) {
      rows.push([`ORD-${index}-${k}`, month, k % 2 === 0 ? '华东' : '华南', String(value / 30), String(10)])
    }
  })
  const dataset = make(
    ['订单号', '月份', '区域', '销售额', '利润'],
    ['text', 'text', 'text', 'number', 'number'],
    rows,
  )
  const scan = scanAnomalies(dataset)
  ok('扫描确实没发现异常', scan.findings.length === 0, `${scan.findings.length} 条`)
  const plan = planAttention(dataset, scan)
  ok('一条都不给', plan.items.length === 0, String(plan.items.length))
  ok('hidden 是 0', plan.hidden === 0, String(plan.hidden))
  // 空态必须说清"没有要处理的事"——否则用户会以为自己漏看了什么，
  // 回去逐张卡再翻一遍（那正是这张卡要省掉的时间）
  ok('空态给了收尾话', plan.quiet !== undefined && plan.quiet.length > 0, plan.quiet ?? '无')
  ok('收尾话说的是"没有要处理的"', plan.quiet?.includes('没有发现需要优先处理') === true, plan.quiet ?? '无')
  ok('收尾话指出下一步（生成报告）', plan.quiet?.includes('生成报告') === true, plan.quiet ?? '无')
}

say('\n== ② blocking 永远在 insight 之前（本轮最核心的纪律）==')
{
  // 同一份数据：既有重复行，又有一个 +100% 的突变。
  // 若 insight 排前面，用户先看"+100% 来自华东"——而那可能是重复行造的。
  const rows: (string | number)[][] = []
  const base = [1000, 1005, 998, 1002, 2000, 1001]
  base.forEach((value, index) => {
    const month = `2024-${String(index + 1).padStart(2, '0')}`
    for (let k = 0; k < 30; k += 1) {
      rows.push([
        // 突变月与重复行同月出现：正是"分不清是谁造成的"那种情形。
        // 只让前 2 行同号——整月共用一个号会把唯一值比例压到 3%，
        // 那是实体 ID 的形态，不报 duplicate
        `ORD-${index === 4 && k < 2 ? 'DUP' : `${index}-${k}`}`,
        month,
        k % 2 === 0 ? '华东' : '华南',
        String(value / 30),
        String(10),
      ])
    }
  })
  const dataset = make(
    ['订单号', '月份', '区域', '销售额', '利润'],
    ['text', 'text', 'text', 'number', 'number'],
    rows,
  )
  const scan = scanAnomalies(dataset)
  ok('既有重复又有突变',
    scan.findings.some((f) => f.kind === 'duplicate') && scan.findings.some((f) => f.kind === 'shift'),
    scan.findings.map((f) => f.kind).join(','))
  const plan = planOf(dataset)
  ok('给了条目', plan.items.length > 0, `${plan.items.length} 条`)
  ok('第一条是 blocking', plan.items[0].tone === 'blocking', plan.items[0].tone)
  ok('第一条点的是重复值', plan.items[0].id === 'blocking-duplicate', plan.items[0].id)
  const shiftIndex = plan.items.findIndex((item) => item.id.startsWith('insight-shift'))
  ok('突变那条也在（没被 blocking 挤掉）', shiftIndex >= 0, String(shiftIndex))
  ok('突变那条在 blocking 之后', shiftIndex > 0, `第 ${shiftIndex} 位`)
}

say('\n== ③ blocking 内部按污染面排：重复 > 缺口 > 塌陷 > 负值 ==')
{
  const plan = planOf(allBlocking())
  const ids = plan.items.map((item) => item.id)
  ok('第一条是重复（它让所有结论一起错）', ids[0] === 'blocking-duplicate', ids[0])
  ok('第二条是缺口（环比静默跨期）', ids[1] === 'blocking-gap', ids[1])
  ok('第三条是塌陷（数据可能停更）', ids[2] === 'blocking-flatline', ids[2])
  // 负值排最后：它最可能"本来就该是这样"（退款），一上来就让人处理
  // 会训练用户忽略这张卡
  ok('上限 3 条，负值被截到 hidden', plan.hidden === 1, `hidden=${plan.hidden}`)
}

say('\n== ④ 负值确实排在最后（去掉重复后看完整顺序）==')
{
  // 同样的数据，只去掉订单号列 → 没有 duplicate，gap/flatline/negative 都能进来
  const source = allBlocking()
  const withoutId = make(
    ['月份', '区域', '销售额', '利润'],
    ['text', 'text', 'number', 'number'],
    source.rows.map((row) => [row[1], row[2], row[3], row[4]]),
  )
  const plan = planOf(withoutId)
  const ids = plan.items.map((item) => item.id)
  ok('三条 blocking 都在', ids.length === 3, ids.join(' , '))
  ok('顺序是 缺口 → 塌陷 → 负值',
    ids[0] === 'blocking-gap' && ids[1] === 'blocking-flatline' && ids[2] === 'blocking-negative',
    ids.join(' , '))
}

say('\n== ⑤ 上限 3 条：超过就截断，且 hidden 说清还有几条 ==')
{
  const plan = planOf(allBlocking())
  ok('最多 3 条', plan.items.length <= 3, String(plan.items.length))
  ok('hidden 是排不进来的条数', plan.hidden >= 1, String(plan.hidden))
  ok('hidden 与 items 之和等于候选总数',
    plan.items.length + plan.hidden === 4, `${plan.items.length}+${plan.hidden}`)
}

say('\n== ⑥ 每条都能说清"为什么排这个位置"（可解释性）==')
{
  const dataset = allBlocking()
  const scan = scanAnomalies(dataset)
  const plan = planAttention(dataset, scan)
  for (const item of plan.items) {
    ok(`「${item.id}」有理由`, item.reason.length > 10, `${item.reason.length} 字`)
    // 理由必须是"一条真实结论 + 追加的判据"。验**结构**而不是验"含某个
    // 判据词"——词表会漏（第一版列了 8 个词， duplicate 那条一个都没中），
    // 结构不会：以某条 finding 的 detail 开头，且比它长，就是"结论+判据"。
    const base = scan.findings.find((finding) => item.reason.startsWith(finding.detail))
    ok(`「${item.id}」的理由挂在一条真实结论上`, base !== undefined, item.reason.slice(0, 30))
    ok(`「${item.id}」在结论后追加了判据`,
      base !== undefined && item.reason.length > base.detail.length,
      `+${base === undefined ? 0 : item.reason.length - base.detail.length} 字`)
    ok(`「${item.id}」的理由没有坏值`,
      !item.reason.includes('undefined') && !item.reason.includes('NaN')
      && !item.reason.includes('[object'),
      '')
    // title 是动作，不是 finding.detail 的复读——复读等于没做排序层
    ok(`「${item.id}」的标题比理由短`, item.title.length < item.reason.length, '')
    ok(`「${item.id}」的标题是动作（动词开头）`,
      /^(先|看|补上|确认|按)/.test(item.title), item.title)
  }
}

say('\n== ⑦ shift 给的是直达动作：打开归因链，并带上那一期 ==')
{
  const rows: (string | number)[][] = []
  const base = [1000, 1005, 998, 1002, 2000, 1001]
  base.forEach((value, index) => {
    const month = `2024-${String(index + 1).padStart(2, '0')}`
    for (let k = 0; k < 30; k += 1) {
      rows.push([`ORD-${index}-${k}`, month, k % 2 === 0 ? '华东' : '华南', String(value / 30), String(10)])
    }
  })
  const dataset = make(
    ['订单号', '月份', '区域', '销售额', '利润'],
    ['text', 'text', 'text', 'number', 'number'],
    rows,
  )
  const plan = planOf(dataset)
  const shift = plan.items.find((item) => item.id.startsWith('insight-shift'))
  ok('有突变条目', shift !== undefined, '')
  ok('动作是 chain（直达归因链，省一次点击）', shift?.action === 'chain', shift?.action ?? '无')
  ok('带上了那一期', shift?.period === '2024-05', shift?.period ?? '无')
  ok('标题里点名了那一期', shift?.title.includes('2024-05') === true, shift?.title ?? '无')
  ok('标题里带变化幅度', shift?.title.includes('%') === true, shift?.title ?? '无')
}

say('\n== ⑧ 覆盖度不足进 meta 档：不产生新数字，只降信心 ==')
{
  // 每月 10 行（中位数 < 20）→ 时序检测整体不跑，但覆盖情况要说清
  const rows: (string | number)[][] = []
  const base = [1000, 1005, 998, 1002, 2000, 1001]
  base.forEach((value, index) => {
    const month = `2024-${String(index + 1).padStart(2, '0')}`
    for (let k = 0; k < 10; k += 1) {
      rows.push([`ORD-${index}-${k}`, month, k % 2 === 0 ? '华东' : '华南', String(value / 10), String(10)])
    }
  })
  const dataset = make(
    ['订单号', '月份', '区域', '销售额', '利润'],
    ['text', 'text', 'text', 'number', 'number'],
    rows,
  )
  const scan = scanAnomalies(dataset)
  ok('确实判为稀疏', scan.coverage.sparse === true, '')
  ok('时序检测没跑（没有 findings）', scan.findings.length === 0, `${scan.findings.length} 条`)
  const plan = planAttention(dataset, scan)
  ok('给了一条 meta', plan.items.length === 1 && plan.items[0].tone === 'meta',
    plan.items.map((i) => i.tone).join(','))
  ok('点的是稀疏这件事', plan.items[0].id === 'meta-sparse', plan.items[0].id)
  // 标题是动作（"只能当参考"），理由解释为什么——别把幅度当真
  ok('标题说清了"只能当参考"', plan.items[0].title.includes('只能当参考'), plan.items[0].title)
  ok('理由解释了为什么（抽样抖动能装成突变）', plan.items[0].reason.includes('抽样抖动'), '')
}

say('\n== ⑨ 没有时间列：说明做不了时序，但不把别的结论一并否掉 ==')
{
  const dataset = make(
    ['区域', '销售额'],
    ['text', 'number'],
    [
      ['华东', '100'], ['华东', '120'], ['华南', '80'],
      ['华南', '90'], ['华东', '110'], ['华南', '95'],
    ],
  )
  const scan = scanAnomalies(dataset)
  ok('没有月度点', scan.coverage.months === 0, String(scan.coverage.months))
  ok('monthly 与 sparse 都是 false', !scan.coverage.monthly && !scan.coverage.sparse, '')
  const plan = planAttention(dataset, scan)
  ok('给了一条 meta', plan.items.length === 1, String(plan.items.length))
  ok('点的是"做不了时序"', plan.items[0].id === 'meta-no-time', plan.items[0].id)
  ok('理由里说清其余结论仍有效', plan.items[0].reason.includes('仍然有效'),
    plan.items[0].reason.slice(-30))
}

say('\n== ⑩ 空值也进 blocking，但只在没有重复行时（防两份来源说同一件事）==')
{
  // 5 列 × 30 行 = 150 格；「客户名称」25 行为空 → 空值率 16.7%
  const rows: (string | number)[][] = []
  for (let k = 0; k < 30; k += 1) {
    rows.push([
      `ORD-${k}`,
      k < 25 ? '' : `客户${k}`,
      '华东',
      String(100),
      String(10),
    ])
  }
  const dataset = make(
    ['订单号', '客户名称', '区域', '销售额', '利润'],
    ['text', 'text', 'text', 'number', 'number'],
    rows,
  )
  const scan = scanAnomalies(dataset)
  ok('没有重复（订单号唯一）', !scan.findings.some((f) => f.kind === 'duplicate'), '')
  const plan = planAttention(dataset, scan)
  ok('空值占了一个名额', plan.items.some((item) => item.id === 'blocking-empty'),
    plan.items.map((i) => i.id).join(','))
  const empty = plan.items.find((item) => item.id === 'blocking-empty')
  ok('标题点名空值最多的列', empty?.title.includes('客户名称') === true, empty?.title ?? '无')
  ok('理由里说清"分母变了比例却没告诉你"', empty?.reason.includes('分母') === true, '')

  // 同一份数据再加一个 ID 列且让它重复 → duplicate 接手，空值不再占名额
  const withDup = make(
    ['订单号', '客户名称', '区域', '销售额', '利润'],
    ['text', 'text', 'text', 'number', 'number'],
    rows.map((row, index) => [index < 2 ? 'SAME' : row[0], row[1], row[2], row[3], row[4]]),
  )
  const dupScan = scanAnomalies(withDup)
  ok('这时有重复了', dupScan.findings.some((f) => f.kind === 'duplicate'), '')
  const dupPlan = planAttention(withDup, dupScan)
  ok('空值不再占名额', !dupPlan.items.some((item) => item.id === 'blocking-empty'),
    dupPlan.items.map((i) => i.id).join(','))
  ok('换成重复占名额', dupPlan.items[0].id === 'blocking-duplicate', dupPlan.items[0].id)
}

say('\n== ⑪ 空值率低于 5% 不占名额（质量卡已列全每列空值率）==')
{
  // 5 列 × 30 行 = 150 格；只空 3 格 → 2%
  const rows: (string | number)[][] = []
  for (let k = 0; k < 30; k += 1) {
    rows.push([`ORD-${k}`, k < 3 ? '' : `客户${k}`, '华东', String(100), String(10)])
  }
  const dataset = make(
    ['订单号', '客户名称', '区域', '销售额', '利润'],
    ['text', 'text', 'text', 'number', 'number'],
    rows,
  )
  const plan = planOf(dataset)
  ok('空值不占名额', !plan.items.some((item) => item.id === 'blocking-empty'),
    plan.items.map((i) => i.id).join(','))
}

say('\n== ⑫ 确定性：同一份数据两次调用逐字相同 ==')
{
  const dataset = allBlocking()
  const first = planOf(dataset)
  const second = planOf(dataset)
  ok('条数相同', first.items.length === second.items.length, '')
  ok('逐条相同', JSON.stringify(first) === JSON.stringify(second), '')
  ok('id 稳定（可作 React key）',
    first.items.every((item) => /^[a-z-]+$/.test(item.id)), first.items.map((i) => i.id).join(','))
}

say('\n== ⑬ 边界：空数据集与单行不抛 ==')
{
  const empty = make(['月份', '区域', '销售额'], ['text', 'text', 'number'], [])
  const emptyPlan = planOf(empty)
  ok('空数据集不抛', Array.isArray(emptyPlan.items), `${emptyPlan.items.length} 条`)
  // 空数据集没有时间列 → 落到 meta-no-time。**不是 quiet**：quiet 只在
  // "真的一条都没有"时出现，而这里确实有一条该说的（做不了时序）。
  // 第一版断言"空数据集该有收尾话"，是把 quiet 当成了"数据少时的兜底"——
  // 那是两个不同的状态，混在一起会让 UI 在该显示 meta 时显示"没问题"。
  ok('空数据集给的是 meta-no-time（做不了时序）',
    emptyPlan.items.length === 1 && emptyPlan.items[0].id === 'meta-no-time',
    emptyPlan.items.map((i) => i.id).join(','))
  ok('有条目时 quiet 是 undefined（不重复说话）', emptyPlan.quiet === undefined, emptyPlan.quiet ?? '无')

  const single = make(['月份', '区域', '销售额'], ['text', 'text', 'number'], [['2024-01', '华东', '100']])
  const singlePlan = planOf(single)
  ok('单行不抛', Array.isArray(singlePlan.items), `${singlePlan.items.length} 条`)
  ok('单行也只有 1 个月度点（算不了环比）',
    singlePlan.items.length === 1 && singlePlan.items[0].id === 'meta-no-time',
    singlePlan.items.map((i) => i.id).join(','))
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
