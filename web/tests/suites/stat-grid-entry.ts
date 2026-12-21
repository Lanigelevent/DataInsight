/* StatGrid 下沉：「标签 + 大数」不再两处各写一遍
 *
 * 第 45 轮的动因：质量卡的三个计数（重复行 / 空值占比 / 数值列）与下钻弹层的三个
 * 大数（合计 / 笔数 / 占全体）是同一段结构，却**已经漂成三种写法**：
 *
 *   质量卡的三个计数    text-title
 *   下钻弹层的三个大数  font-display text-title
 *   质量卡的综合分      font-display text-display
 *
 * 读者未必说得出哪里不对，但"看起来像随手写的"。形态参考素材 info-card 的
 * `dl > dt/dd` 只读语义（它的结构是纵向一行一个，所以只借语义不照搬结构）。
 *
 * 测试重点：
 *   ① 那段大数样式**全局只出现一次**（下沉干净，没留手写残句）
 *   ② `<dt>` 只活在 StatGrid 里（同样的判据，换个说法互相兜底）
 *   ③ 渲染出来的三个 dd 样式**两两相同**（行为层的一致性——它才是用户看得见的）
 *   ④ 进度条宽度有裁剪（越界值不会写出 120% / -5% / NaN%）
 *   ⑤ 裁剪只裁条、不裁数字（越界值照实显示）
 */
import fs from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'

import { QualityCard } from '@/app/components/analysis-cards'
import { StatGrid } from '@/shared/ui/StatGrid'
import { parseDelimited, inferTypes } from '@/shared/lib/csv'
import type { Dataset } from '@/shared/lib/dataset'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

const read = (p: string): string => fs.readFileSync(p, 'utf8')

function datasetOf(csv: string): Dataset {
  const t = parseDelimited(csv)
  return {
    id: 'p', name: 'p.csv', importedAt: 1, categoryId: '', columns: t.columns, rows: t.rows,
    columnTypes: inferTypes(t.rows, t.columns.length), delimiter: ',', truncated: false,
  } as unknown as Dataset
}

say('== ① 下沉干净：那段大数样式全局只出现一次 ==')
{
  const needle = 'font-display text-title font-semibold tabular-nums tracking-tight text-surface-foreground'
  const walk = (dir: string): string[] =>
    fs.readdirSync(dir, { recursive: true })
      .map((n) => String(n))
      .filter((n) => /\.(ts|tsx|css)$/.test(n))
      .map((n) => `${dir}/${n}`)
  const owners = [...walk('src')].filter((p) => read(p).includes(needle))
  ok('**只有 StatGrid.tsx 写这段样式**', owners.length === 1 && owners[0].endsWith('StatGrid.tsx'),
    owners.join('、') || '一处都没有')

  // ② 换个说法互相兜底：`<dt>` 也只该活在 StatGrid 里。
  // （判据换成标签而不是 class 子串——class 会被 tailwind-merge 或格式化工具改动，
  //   标签不会。两个判据同时失灵才算"真的漂回去了"）
  const dtOwners = [...walk('src')].filter((p) => /\.tsx$/.test(p) && read(p).includes('<dt'))
  ok('**只有 StatGrid.tsx 写 <dt>**', dtOwners.length === 1 && dtOwners[0].endsWith('StatGrid.tsx'),
    dtOwners.join('、'))
}

say('\n== ② 两处都改用了共享组件 ==')
{
  const cards = read('src/app/components/analysis-cards.tsx')
  const drill = read('src/app/components/DrillDownDialog.tsx')
  ok('QualityCard import 了 StatGrid', cards.includes("import { StatGrid } from '@/shared/ui/StatGrid'"))
  ok('DrillDownDialog import 了 StatGrid', drill.includes("import { StatGrid } from '@/shared/ui/StatGrid'"))
  ok('QualityCard 用了 <StatGrid', cards.includes('<StatGrid'))
  ok('DrillDownDialog 用了 <StatGrid', drill.includes('<StatGrid'))
  ok('DrillDownDialog 不再手写 grid-cols-3 的三联格', !drill.includes('grid-cols-3'))
}

say('\n== ③ 渲染：结构与样式一致 ==')
{
  const html = renderToStaticMarkup(
    h(StatGrid, {
      items: [
        { label: '重复行', value: 3 },
        { label: '空值占比', value: '1.2%' },
        { label: '数值列', value: 4 },
      ],
    }),
  )
  ok('根是 <dl>（术语组语义，读屏能报）', /<dl/.test(html))
  ok('三个 <dt> 标签', (html.match(/<dt/g) ?? []).length === 3, String((html.match(/<dt/g) ?? []).length))
  ok('三个 <dd> 数值', (html.match(/<dd/g) ?? []).length === 3)
  ok('标签与数值都渲染出来了', html.includes('重复行') && html.includes('1.2%') && html.includes('数值列'))
  // React 序列化 style 时逗号后带空格（`repeat(3, minmax(0, 1fr))`）——断言要容忍空白，
  // 否则"差一个空格"就永远红（这类坑在案的已有八次，都是子串写法太死）
  const cols = (text: string, n: number): boolean =>
    new RegExp(`grid-template-columns:repeat\\(${n},\\s*minmax\\(0,\\s*1fr\\)\\)`).test(text)
  ok('列数写进内联 gridTemplateColumns', cols(html, 3))
  ok('不给 aria-label 时不硬编一个', !html.includes('aria-label'))

  // **三个 dd 的 class 两两相同**：这是本轮修的那个"漂了"的行为层证据。
  // 查渲染输出而不是查源码——源码一致但 cn() 合并后不一致也能被抓住。
  const classes = [...html.matchAll(/<dd class="([^"]*)"/g)].map((m) => m[1])
  ok('**三个 dd 的 class 完全相同**',
    classes.length === 3 && new Set(classes).size === 1,
    classes.length === 3 ? `3 个 dd，${new Set(classes).size} 种样式` : `只有 ${classes.length} 个 dd`)

  // 列数可配：给 2 个 item 且不传 columns 时应是 2 列
  const two = renderToStaticMarkup(
    h(StatGrid, { items: [{ label: '甲', value: 1 }, { label: '乙', value: 2 }] }),
  )
  ok('不传 columns 时按 items 长度分列', cols(two, 2))

  // 传了 aria-label 才加（不传就不加，见组件注释）
  const labelled = renderToStaticMarkup(
    h(StatGrid, { items: [{ label: '甲', value: 1 }], ariaLabel: '质量计数' }),
  )
  ok('传了 aria-label 就带上', labelled.includes('aria-label="质量计数"'))
}

say('\n== ④ 进度条宽度有裁剪 ==')
{
  const src = read('src/app/components/analysis-cards.tsx')
  // 裁剪的是**宽度**，不是 aria-valuenow（那个必须照实，读屏软件要念真实值）
  ok('宽度做了 0–100 裁剪', /Math\.max\(0,\s*Math\.min\(100,\s*dimension\.value\)\)/.test(src))
  ok('aria-valuenow 仍是原始值（裁剪只裁条，不裁数字）',
    src.includes('aria-valuenow={dimension.value}'))
  // 静态渲染下 grown 初值是 false，宽度必然是 0%——这正是入场生长要的
  const ds = datasetOf('甲,乙,值\na,x,1\na,x,1\nb,,2\n')
  const html = renderToStaticMarkup(h(QualityCard, { dataset: ds, index: 2 }))
  ok('静态渲染（未生长）时宽度 0%', (html.match(/width:0%/g) ?? []).length === 2,
    String((html.match(/width:0%/g) ?? []).length))
  ok('进度条仍是 role=progressbar', (html.match(/role="progressbar"/g) ?? []).length === 2)
}

say('\n== ⑤ 真实样本 superstore：三个计数走共享组件 ==')
{
  const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv', 'utf8'))
  const ds = {
    id: 'ss', name: 'superstore.csv', importedAt: 1, categoryId: '', columns: t.columns, rows: t.rows,
    columnTypes: inferTypes(t.rows, t.columns.length), delimiter: ',', truncated: false,
  } as unknown as Dataset
  const html = renderToStaticMarkup(h(QualityCard, { dataset: ds, index: 2 }))
  const classes = [...html.matchAll(/<dd class="([^"]*)"/g)].map((m) => m[1])
  ok('superstore 也是三个 dd、一种样式',
    classes.length === 3 && new Set(classes).size === 1,
    `${classes.length} 个 dd，${new Set(classes).size} 种样式`)
  ok('三个计数的标签都在', html.includes('重复行') && html.includes('空值占比') && html.includes('数值列'))
  ok('综合分仍是 font-display text-display（最大号那一档不动）',
    /text-display font-semibold/.test(html))
  ok('没有 #hex 色值', !/#[0-9a-fA-F]{3,6}/.test(html))
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
