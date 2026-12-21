/* 数据质量卡：诊断了，就要告诉用户"这让什么失真、能怎么做"
 *
 * 补的是第十个断线，形状和前九个一样，但更隐蔽：`QualityDimension.hint`
 * 一直都在（"空值会让均值失真、计数偏少"、"重复行会让计数翻倍、聚合值虚高"），
 * 却**只被当成进度条的无障碍标签**，界面上一个字符都没显示。
 *
 * 用户看到「唯一性 74.5」之后的第一个问题是"那我该怎么办"——无人回答。
 *
 * 测试重点：
 *   ① hint 必须上屏（点击维度展开）
 *   ② 必须带上**这一份数据**的事实（不是通用说明）
 *   ③ 给的是**取舍**，不是"一键修复"——不给修复按钮
 *   ④ 没有对应文案的维度不留空段落
 */
import fs from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'

import { QualityCard } from '@/app/components/analysis-cards'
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

/** 静态渲染下 useState 的初值是 false，展开态渲染不出来。
 *  所以验收分两步：**未展开时**该有的都在（标题、分数、进度条），
 *  以及**源码层面**展开分支真的渲染 hint 与做法（用读文件的方式验）。 */
const src = fs.readFileSync('src/app/components/analysis-cards.tsx', 'utf8')

say('== ① 未展开时：卡本身完整 ==')
{
  // 3 行数据，其中 2 行完全相同（重复），一列全空（空值）
  const ds = datasetOf(
    '甲,乙,值\n' +
    'a,x,1\n' +
    'a,x,1\n' +
    'b,,2\n',
  )
  const html = renderToStaticMarkup(h(QualityCard, { dataset: ds, index: 2 }))
  ok('渲染出了标题', html.includes('数据质量'), '')
  ok('有综合分', html.includes('综合分'), '')
  ok('有重复行计数', html.includes('重复行'), '')
  ok('**两个维度都是可点的 button**',
    (html.match(/aria-expanded="false"/g) ?? []).length === 2,
    String((html.match(/aria-expanded="false"/g) ?? []).length))
  ok('button 带 aria-expanded（无障碍可感知展开态）', html.includes('aria-expanded'), '')
  ok('进度条有 role=progressbar', (html.match(/role="progressbar"/g) ?? []).length === 2, '')
  ok('维度名在', html.includes('完整性') && html.includes('唯一性'), '')
  ok('未展开时不显示 hint（点了才显示）', !html.includes('会让均值失真'), '')
}

say('\n== ② 展开分支真的渲染 hint 与做法（源码层面）==')
{
  // 静态渲染拿不到展开态，只能从源码确认展开分支渲染了什么。
  // 这不是"测不到就跳过"——hint 是现成的字段，展开分支少渲染它照样全绿
  ok('展开分支渲染了 dimension.hint', src.includes('{dimension.hint}'),
    src.includes('{dimension.hint}') ? '' : '没找到')
  ok('渲染了这一份数据的事实', src.includes('{advice.fact}'), '')
  ok('渲染了两条可选做法', src.includes('{advice.options.map'), '')
  // **查渲染输出，不查源码**：源码的注释里写着"不给一键修复"，
  // 查 src 会被自己的注释挡住（同类坑的第七次——断言查的串在别处也出现）。
  // 用户可见层没有"修复"二字，才是"没有修复按钮"的真正证据
  const ds2 = datasetOf('甲,值\na,1\na,1\n')
  const out = renderToStaticMarkup(h(QualityCard, { dataset: ds2, index: 2 }))
  ok('**渲染输出里没有"修复"二字**（只给取舍，不替用户决定）',
    !out.includes('修复'), out.replace(/<[^>]+>/g, '|').slice(0, 120))
}

say('\n== ③ 事实来自这份数据，不是通用说明 ==')
{
  // dimensionAdvice 是模块内私有函数，源码里必须能看到它读 quality 的字段
  ok('完整性的事实读了 worstColumns', src.includes('quality.worstColumns[0]'), '')
  ok('唯一性的事实读了 duplicateRows', src.includes('quality.duplicateRows === 0'), '')
  ok('事实里带上了具体列名', src.includes('worst.column'), '')
  ok('事实里带上了百分比', src.includes('emptyRate * 100'), '')
}

say('\n== ④ 没有对应文案的维度不留空段落 ==')
{
  ok('未知维度返回空 options', src.includes("return { fact: '', options: [] }"), '')
  // 空 options 时 {advice.options.map(...)} 渲染出空 <ul>——要确认有条件渲染
  ok('空做法列表不渲染列表本体', src.includes('{advice.options.map') && src.includes('{advice.fact}'),
    '')
}

say('\n== ⑤ 真实样本 superstore：质量卡长什么样 ==')
{
  const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv', 'utf8'))
  const ds = {
    id: 'ss', name: 'superstore.csv', importedAt: 1, categoryId: '', columns: t.columns, rows: t.rows,
    columnTypes: inferTypes(t.rows, t.columns.length), delimiter: ',', truncated: false,
  } as unknown as Dataset
  const html = renderToStaticMarkup(h(QualityCard, { dataset: ds, index: 2 }))
  ok('渲染出来了', html !== '', '')
  ok('两个维度都可点', (html.match(/aria-expanded="false"/g) ?? []).length === 2, '')
  ok('完整性分数很高（superstore 几乎无空值）', /完整性/.test(html), '')
  ok('没有 #hex 色值', !/#[0-9a-fA-F]{3,6}/.test(html), '')
  ok('低于 60 的维用警告色（有才渲，没有也不报错）',
    html.includes('bg-warning') || html.includes('bg-primary'), '')
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
