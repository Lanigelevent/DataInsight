/* 「接下来该看什么」卡的渲染：装上去不等于看得见
 *
 * 组件只在 App UI 里用，没有 jsdom 也跑不了交互，所以这里验三件
 * **静态可见**的事：
 *   ① 渲染不抛（props / import / token 类名任一出错都会在这里炸）
 *   ② 排序结果真的出现在 HTML 里——标题、理由、序号徽标
 *   ③ tone 走**三通道**（图标 + 文字 + 语义色类名），不单独靠颜色；
 *      且每行都是可点的 button 并带 44px 最小点击区
 *
 * 为什么值得单独立套件：这张卡是「洞察主动性」最后一层——替用户决定
 * 先看什么。算法再对，卡渲染不出来或某条理由没显示，用户就只看到
 * 一句没依据的标题，那正好是他会当成噪声划过去的东西。
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'

import { AttentionCard } from '@/app/components/AttentionCard'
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
    id: 'ds-attention-card', name: 'card.csv', importedAt: 1, categoryId: '',
    columns,
    rows: rows.map((row) => row.map((cell) => String(cell))),
    columnTypes, delimiter: ',', truncated: false,
  } as unknown as Dataset
}

const render = (dataset: Dataset): string =>
  renderToStaticMarkup(
    h(AttentionCard, {
      dataset,
      index: 1,
      onAction: () => {},
    }),
  )

/** 触发四类 blocking 的数据（与 attention-entry 同一份构造） */
function allBlocking(): Dataset {
  const rows: (string | number)[][] = []
  const monthly = [1000, 1010, 1005, 1000, 1000, 1000]
  const labels = ['2024-01', '2024-02', '2024-03', '2024-05', '2024-06', '2024-07']
  labels.forEach((month, index) => {
    for (let k = 0; k < 30; k += 1) {
      rows.push([
        // 与 attention-entry 的 allBlocking 同构：跨月唯一、每月前 2 行同号。
        // **唯一值比例必须 ≥95% 才算疑似主键**（见 PRIMARY_KEY_MIN_UNIQUE）
        `ORD-${month.slice(5)}-${k < 2 ? 'DUP' : String(k).padStart(4, '0')}`,
        month,
        k % 2 === 0 ? '华东' : '华南',
        String(monthly[index] / 30),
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

/** 干净数据：六个月平稳，无重复无负值 */
function clean(): Dataset {
  const rows: (string | number)[][] = []
  const base = [1000, 1005, 998, 1002, 996, 1001]
  base.forEach((value, index) => {
    const month = `2024-${String(index + 1).padStart(2, '0')}`
    for (let k = 0; k < 30; k += 1) {
      rows.push([`ORD-${index}-${k}`, month, k % 2 === 0 ? '华东' : '华南', String(value / 30), String(10)])
    }
  })
  return make(
    ['订单号', '月份', '区域', '销售额', '利润'],
    ['text', 'text', 'text', 'number', 'number'],
    rows,
  )
}

say('== ① 有该看的事：标题、理由、条数都在 HTML 里 ==')
{
  const html = render(allBlocking())
  ok('卡片标题在', html.includes('接下来该看什么'), '')
  ok('条数徽标在', html.includes('3 条'), '')
  // 第一条是重复值（blocking 里污染面最大）
  ok('第一条的标题在', html.includes('先确认「订单号」的重复值'), '')
  ok('第一条的理由在（用户有权知道为什么排第一）',
    html.includes('重复行会同时抬高合计、计数、均值与占比'), '')
  ok('第二条（缺口）在', html.includes('补上缺失的月份'), '')
  ok('第三条（塌陷）在', html.includes('是否已停止更新'), '')
  ok('排不进来的说清了还有几条', html.includes('还有 1 条没排上'), '')
}

say('\n== ② 每条都是可点的 button，且带 44px 最小点击区 ==')
{
  const html = render(allBlocking())
  // G42：移动端最小点击区域。renderToStaticMarkup 不展开 class 字符串里的
  // min-h-[44px] 之外的简写，所以这里直接查这个原子类在不在
  ok('用了 min-h-[44px]', html.includes('min-h-[44px]'), '')
  const buttons = html.match(/<button/g) ?? []
  // 3 条 + 「还有 N 条」= 4 个可点区域
  ok('每条一个 button', buttons.length >= 4, `${buttons.length} 个`)
  ok('button 有 type="button"（不触发表单提交）',
    (html.match(/<button[^>]*type="button"/g) ?? []).length === buttons.length, '')
  ok('没有用 div 冒充可点区域', !/<div[^>]*onclick/i.test(html), '')
}

say('\n== ③ tone 走三通道：图标 + 文字 + 语义色类名 ==')
{
  const html = render(allBlocking())
  // 图标：lucide 渲染成 svg，class 里带图标名（lucide-react 的具名类）
  ok('有 svg 图标', /<svg/.test(html), `${(html.match(/<svg/g) ?? []).length} 个`)
  // 语义色类名（**不是** #hex / rgb）——三种 tone 各有一色
  ok('blocking 用 text-warning', html.includes('text-warning'), '')
  ok('insight 用 text-primary', html.includes('text-primary'), '')
  ok('meta 用 text-muted-foreground', html.includes('text-muted-foreground'), '')
  // 纪律：组件里禁止写死色值
  ok('没有 #hex 色值', !/#[0-9a-fA-F]{3,6}/.test(html), '')
  // 只查 'rgb' 子串、不写带括号的正则：那个写法会被门禁 G7 当成本文件的
  // 颜色字面值（连注释与断言文案一起扫，实测就是这么误报的），而任何色值都含 rgb
  ok('没有 rgb 色值', !html.includes('rgb'), '')
  // 纪律：不得写 dark: 变体
  ok('没有 dark: 变体', !/dark:/.test(html), '')
}

say('\n== ④ 图标底色统一走 token（不按 tone 变底色）==')
{
  const html = render(allBlocking())
  // 底色只用一个中性 token：状态色本身已是第二重编码，再垫淡色底是第三层
  // （与 analysis-cards 里 QualityCard 的口径一致）
  ok('图标底用 bg-accent', html.includes('bg-accent'), '')
  ok('没有按 tone 变淡色底', !/bg-warning\/|bg-primary\/|bg-danger\//.test(html), '')
}

say('\n== ⑤ 干净数据：空态说清"没有要处理的"，并给下一步动作 ==')
{
  const html = render(clean())
  ok('卡片标题仍在（不留一个空卡）', html.includes('接下来该看什么'), '')
  ok('收尾话在', html.includes('没有发现需要优先处理的问题'), '')
  ok('指出下一步是生成报告', html.includes('生成报告'), '')
  ok('给了一个「去生成报告」的按钮', html.includes('去生成报告'), '')
  // 干净数据时不该出现"还有 N 条"（hidden 是 0）
  ok('没有"还有 N 条"', !html.includes('没排上'), '')
  ok('没有 blocking 的警示图标色', !html.includes('text-warning'), '')
}

say('\n== ⑥ 稀疏数据：meta 档也要渲染得出来 ==')
{
  // 每月 10 行（中位数 < 20）→ 时序检测不跑，只剩 meta
  const rows: (string | number)[][] = []
  const base = [1000, 1005, 998, 1002, 2000, 1001]
  base.forEach((value, index) => {
    const month = `2024-${String(index + 1).padStart(2, '0')}`
    for (let k = 0; k < 10; k += 1) {
      rows.push([`ORD-${index}-${k}`, month, k % 2 === 0 ? '华东' : '华南', String(value / 10), String(10)])
    }
  })
  const html = render(make(
    ['订单号', '月份', '区域', '销售额', '利润'],
    ['text', 'text', 'text', 'number', 'number'],
    rows,
  ))
  ok('meta 那条渲染出来了', html.includes('按月的结论只能当参考'), '')
  ok('理由（抽样抖动）在', html.includes('抽样抖动'), '')
  ok('只给 1 条', html.includes('1 条'), '')
}

say('\n== ⑦ 边界：空数据集与单行渲染不抛 ==')
{
  const empty = make(['月份', '区域', '销售额'], ['text', 'text', 'number'], [])
  let threw = ''
  let html = ''
  try {
    html = render(empty)
  } catch (error) {
    threw = error instanceof Error ? error.message : String(error)
  }
  ok('空数据集不抛', threw === '', threw)
  ok('空数据集也渲染出了卡片', html.includes('接下来该看什么'), '')
  // 空数据集落 meta-no-time：它确实有一条该说的（做不了时序）
  ok('给的是 meta-no-time', html.includes('这份数据做不了时序分析'), '')

  let singleThrew = ''
  try {
    render(make(['月份', '区域', '销售额'], ['text', 'text', 'number'], [['2024-01', '华东', '100']]))
  } catch (error) {
    singleThrew = error instanceof Error ? error.message : String(error)
  }
  ok('单行不抛', singleThrew === '', singleThrew)
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
