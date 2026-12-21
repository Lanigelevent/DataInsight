/* 下钻弹层：每个数字都要带出处，否则用户不知道在对标谁
 *
 * 为什么要有这个套件：`DrillDownDialog`（6.6KB）零测试（stat-grid 套件只间接
 * 验了它的三联格）。它的设计纪律写在文件头：
 *
 *   「算出来的东西要说清口径。所以这个弹层里每个数字都带出处
 *     （占比的分母、单均的对照、明细的行号），不给"看起来是结论但不知道
 *     对标谁"的数字。」
 *
 * 四条具体纪律：
 *   ① 三个大数（合计 / 笔数 / 笔均）+ 占全体比例——一眼定性
 *   ② **笔均必须成对出现**：该组 vs 全体。只给组内均值会让用户以为
 *      "这组更好"，而组内均值高可能只是因为样本少
 *   ③ 第二维度交叉的**占比分母写明"占本组"**——不然用户会以为是占全体
 *   ④ 明细行**带原始行号**，可回原始数据核对
 *
 * 静态渲染可验（弹层是受控 open，直接传 true）。
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'

import { DrillDownDialog } from '@/app/components/DrillDownDialog'
import { parseDelimited, inferTypes } from '@/shared/lib/csv'
import type { Dataset } from '@/shared/lib/dataset'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

function datasetOf(csv: string): Dataset {
  const t = parseDelimited(csv)
  return {
    id: 'p', name: 'p.csv', importedAt: 1, categoryId: '', columns: t.columns, rows: t.rows,
    columnTypes: inferTypes(t.rows, t.columns.length), delimiter: ',', truncated: false,
  } as unknown as Dataset
}

// 3 组数据，甲组明显更大（便于断言组内 vs 全体的差异）
const CSV =
  '区域,渠道,金额\n' +
  '甲,线上,1000\n甲,线上,1200\n甲,线下,800\n甲,线下,600\n' +
  '乙,线上,300\n乙,线下,200\n' +
  '丙,线上,150\n丙,线下,80\n'

const render = (props: Record<string, unknown> = {}) =>
  renderToStaticMarkup(
    h(DrillDownDialog, {
      open: true,
      onClose: () => {},
      dataset: datasetOf(CSV),
      groupIndex: 0,
      valueIndex: 2,
      group: '甲',
      mode: 'sum',
      ...props,
    } as any),
  )

say('== ① 关闭态不渲染 ==')
{
  ok('open=false 时返回空', render({ open: false }) === '', '')
}

say('\n== ② 三个大数 + 占比（先结论） ==')
{
  const html = render()
  ok('标题是该组名', html.includes('甲'), '')
  ok('副标题带分组列与指标', html.includes('区域') && html.includes('金额'), '')
  ok('口径写明是求和', html.includes('求和口径'), html.includes('求和口径') ? '' : '')
  ok('三个标签都在：合计 / 笔数 / 占全体',
    html.includes('合计') && html.includes('笔数') && html.includes('占全体'), '')
  // **窗口要按真实 DOM 长度给**：标签与值之间隔着 `<dt class="...">` 与
  // `<dd class="...">` 两段属性，80 字符不够（第一版因此误判为"没有百分比"）
  ok('**占全体有百分比**', /占全体[\s\S]{0,300}?\d+(\.\d+)?%/.test(html),
    (html.match(/占全体[\s\S]{0,300}?(\d+(?:\.\d+)?%)/) ?? [])[1])

  // 平均口径时第一个标签换成"单笔均值"，且占比给"—"（均值没有占比）
  const avg = render({ mode: 'avg' })
  ok('平均口径时标签变「单笔均值」', avg.includes('单笔均值'), '')
  ok('平均口径时占比显示「—」（均值没有占比语义）',
    /占全体[\s\S]{0,300}?—/.test(avg), '')
}

say('\n== ③ 笔均必须成对出现（该组 vs 全体） ==')
{
  const html = render()
  ok('**该组笔均与全体笔均同句出现**',
    html.includes('该组笔均') && html.includes('全体笔均'), '')
  ok('**写清了全体的分母**（共 N 笔）', /共 \d+ 笔/.test(html),
    (html.match(/共 \d+ 笔/) ?? ['无'])[0])
  ok('给了倍率（前者是后者的 N 倍）', /前者是后者的[\s\S]{0,300}?倍/.test(html),
    (html.match(/前者是后者的[\s\S]{0,300}?倍/) ?? ['无'])[0])
}

say('\n== ④ 第二维度交叉：占比分母写明"占本组" ==')
{
  const html = render()
  ok('有交叉段的标题', /按.+拆/.test(html), (html.match(/按[^<]*拆[^<]*/) ?? ['无'])[0])
  ok('**注释里那条纪律落实到了文案**：写明是"占本组"而不是占全体',
    html.includes('占本组'), '')
  ok('交叉项最多列 6 条（不堆满弹层）',
    (html.match(/chart-grow/g) ?? []).length <= 6,
    String((html.match(/chart-grow/g) ?? []).length))
}

say('\n== ⑤ 明细行带原始行号 ==')
{
  const html = render()
  ok('有明细段', /明细|行号/.test(html), '')
  // 行号是"可回原始数据核对"的唯一凭据。**形态是表格的「行」列**，
  // 不是「第 N 行」字样（第一版按后者写，误判为没有行号）。
  ok('**明细表有「行」列**', />行</.test(html), '')
  ok('**说清了行号怎么算的**（按数据行计、不含表头）',
    /行号按数据行计|不含表头/.test(html),
    (html.match(/行号按数据行计[^<]*/) ?? ['无'])[0])
  ok('**说明了可以回原始数据核对**',
    /可回到原始数据预览里核对/.test(html),
    (html.match(/可回到原始数据[^<]*/) ?? ['无'])[0])
}

say('\n== ⑥ 视觉与无障碍 ==')
{
  const html = render()
  ok('没有 #hex 色值', !/#[0-9a-fA-F]{3,6}/.test(html), '')
  ok('文字截断处带 title（悬停能看全）',
    /title="[^"]+"/.test(html), (html.match(/title="([^"]+)"/) ?? [])[1] ?? '无')
  ok('图标 aria-hidden', /aria-hidden/.test(html), '')
  ok('弹层带 role="dialog"（来自 Dialog 底座）', html.includes('role="dialog"'), '')
}

say('\n== ⑦ 空组不崩 ==')
{
  const html = render({ group: '不存在的组' })
  // **不存在的组不渲染弹层**（没有明细可看，摆一个空壳更糟）。
  // 第一版断言"也渲染出弹层"，与实际设计相反。
  ok('**不存在的组不渲染弹层**（没明细就不摆空壳）', html === '', `${html.length} 字节`)
  // 存在的组也不该出现 NaN
  const real = render()
  ok('正常组里没有 NaN', !real.includes('NaN'), real.includes('NaN') ? '出现 NaN' : '')
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
