/* 极值定位块：定位了「哪一行」，就要告诉用户「是哪一笔」
 *
 * 这个组件补的是第四个断线：`computeExtremes` 早就把「值 + 行号 + 对象 + 日期」
 * 算好了，但它只接进 brief。用户在 App 里看到的是异常检测卡那句
 * 「第 2698 行 22638 偏高 X IQR」——**定位了，却没告诉他是哪个月、哪个组**。
 *
 * 测试重点：
 *   ① 对象名与期间必须出现（本轮的理由，缺一个都等于没定位）
 *   ② 日期能规范化就规范化（美式 3/18/2015 → 2015-03），不能就原样给
 *   ③ 口径写在标题旁：全量多少行 / 截断后基于前多少行
 *   ④ 宽表的「量值较大点位清单」：top[0] 就是 max，不能重复显示
 *   ⑤ 一条都定位不出来时不渲染（不留空块）
 */
import fs from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'

import { ExtremesBlock } from '@/app/components/ExtremesBlock'
import { resolveExtremes } from '@/shared/lib/extremes'
import { parseDelimited, inferTypes } from '@/shared/lib/csv'
import type { Dataset } from '@/shared/lib/dataset'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

const render = (dataset: Dataset, groupIndex = 0, dateIndex = 1): string =>
  renderToStaticMarkup(h(ExtremesBlock, { dataset, groupIndex, dateIndex }))

function datasetOf(csv: string, patch: Partial<Dataset> = {}): Dataset {
  const t = parseDelimited(csv)
  return {
    id: 'p', name: 'p.csv', importedAt: 1, categoryId: '', columns: t.columns, rows: t.rows,
    columnTypes: inferTypes(t.rows, t.columns.length), delimiter: ',', truncated: false,
    ...patch,
  } as unknown as Dataset
}

say('== ① 对象名与期间必须出现 ==')
{
  // max 与 min 必须落在**不同对象、不同期**上，否则"带上了对象名"这条
  // 只能验到其中一个——第一版 max 与 min 都是甲，乙根本没参与极值，
  // 断言查「乙在输出里」虽然会红，但红的原因不是"对象名丢了"
  const ds = datasetOf('组,日期,值\n甲,2018-01,50\n甲,2018-02,90\n乙,2018-01,20\n乙,2018-02,60\n')
  const html = render(ds)
  const text = html.replace(/<[^>]+>/g, '|')
  ok('渲染出了极值定位标题', html.includes('极值定位'), '')
  ok('带上了列名', html.includes('值'), '')
  // 分别验：最大那一行有对象名、最小那一行也有
  ok('**最大那一行带对象名与期间**', text.includes('最大 |90| — 甲 · 2018-02 · 第 2 行'), text)
  ok('**最小那一行带对象名与期间**', text.includes('最小 |20| — 乙 · 2018-01 · 第 3 行'), text)
  ok('标了"最大 / 最小"', html.includes('最大') && html.includes('最小'), '')
}

say('\n== ② 日期能规范化就规范化，不能就原样给 ==')
{
  const us = datasetOf('组,日期,值\n甲,3/18/2015,10\n甲,6/19/2018,90\n')
  const html = render(us)
  ok('美式日期规范化成 YYYY-MM', html.includes('2015-03') && html.includes('2018-06'),
    html.replace(/<[^>]+>/g, '|'))
  ok('原文不出现在输出里（不留两种格式）', !html.includes('3/18/2015'), '')

  // 解析不出月份的标签：原样留着。为了格式统一丢掉它比格式乱更糟
  const odd = datasetOf('组,日期,值\n甲,第3期,10\n甲,第7期,90\n')
  const oddHtml = render(odd)
  ok('解析不出月份的标签原样显示', oddHtml.includes('第7期'), oddHtml.replace(/<[^>]+>/g, '|'))
}

say('\n== ③ 口径写在标题旁 ==')
{
  const full = datasetOf('组,日期,值\n甲,2018-01,10\n甲,2018-02,90\n')
  ok('未截断时说"全量 N 行"', render(full).includes('全量 2 行'),
    render(full).replace(/<[^>]+>/g, '|').slice(0, 120))

  // 截断 + 全量定位：要说清基于多少行、源文件多少行
  const cut = datasetOf('组,日期,值\n甲,2018-01,10\n', {
    sourceRows: 500,
    fullStats: {
      totalRows: 500, validRows: 480,
      extremes: [{ column: '值', max: { value: 90, row: 7, group: '甲', date: '2018-02' } }],
    },
  } as unknown as Partial<Dataset>)
  const cutHtml = render(cut)
  ok('截断时说"基于前 N 行"', cutHtml.includes('基于前 480 行'), cutHtml.replace(/<[^>]+>/g, '|').slice(0, 140))
  ok('并说出源文件多少行', cutHtml.includes('源文件 500 行'), '')
  // 全量定位的值必须在（不是现场剩下的 10）
  ok('用的是全量定位的值', cutHtml.includes('90'), '')
}

say('\n== ④ 一条都定位不出来时不渲染（不留空块）==')
{
  // 截断且没有全量定位 —— resolveExtremes 给 undefined
  const cut = datasetOf('组,日期,值\n甲,2018-01,10\n甲,2018-02,90\n', { sourceRows: 500 })
  ok('截断且无全量定位 → 空串', render(cut) === '', render(cut).slice(0, 80))
  // 没有数值列
  ok('没有数值列 → 空串', render(datasetOf('组,日期,备注\n甲,2018-01,晴\n')) === '', '')
}

say('\n== ⑤ 宽表的"量值较大点位清单" ==')
{
  // top[0] 就是 max：已经显示过，不能再来一遍
  const ds = datasetOf('组,日期,值\n甲,2018-01,10\n甲,2018-02,90\n', {
    fullStats: {
      totalRows: 2, validRows: 2,
      extremes: [{
        column: '全部 24 个观测列',
        max: { value: 243.09, row: 56, group: 'D-12', column: '2021-07-15' },
        min: { value: 0.31, row: 8, group: 'D-03', column: '2021-01-04' },
        top: [
          { value: 243.09, row: 56, group: 'D-12', column: '2021-07-15' },
          { value: 198.5, row: 61, group: 'D-08', column: '2021-08-02' },
        ],
      }],
    },
  } as unknown as Partial<Dataset>)
  const html = render(ds)
  ok('最大那一行在', html.includes('243.09'), '')
  ok('**其余较大观测也列出来**（监测报告的核心一张表）', html.includes('198.5'),
    html.replace(/<[^>]+>/g, '|'))
  ok('标了"较大"以区别于"最大"', html.includes('较大'), '')
  // 243.09 只出现一次：作为 max 一次，不该在"较大"里重复
  ok('**top[0] 不重复显示**', html.split('243.09').length === 2,
    `出现 ${html.split('243.09').length - 1} 次`)
  ok('宽表的观测列名出现了', html.includes('2021-07-15'), '')
}

say('\n== ⑥ 没有 #hex 色值 / 不靠颜色传达信息 ==')
{
  const html = render(datasetOf('组,日期,值\n甲,2018-01,10\n甲,2018-02,90\n'))
  ok('没有 #hex 色值', !/#[0-9a-fA-F]{3,6}/.test(html), '')
  ok('用文字标了最大/最小（不只靠样式）', html.includes('最大') && html.includes('最小'), '')
}

say('\n== ⑦ 真实样本 superstore：定位长什么样 ==')
{
  const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv', 'utf8'))
  const ds = {
    id: 'ss', name: 'superstore.csv', importedAt: 1, categoryId: '', columns: t.columns, rows: t.rows,
    columnTypes: inferTypes(t.rows, t.columns.length), delimiter: ',', truncated: false,
  } as unknown as Dataset
  const html = render(ds, ds.columns.indexOf('Segment'), ds.columns.indexOf('Order Date'))
  ok('渲染出来了', html !== '', '')
  ok('口径是全量 9994 行', html.includes('全量 9,994 行'), html.replace(/<[^>]+>/g, '|').slice(0, 100))
  ok('Sales 最大 22,638.48', html.includes('22,638.48'), '')
  ok('对象是 Home Office', html.includes('Home Office'), '')
  ok('期间规范化成 2015-03', html.includes('2015-03'), '')
  ok('行号 2698', html.includes('第 2698 行'), '')
  ok('最小 0.44 是 Consumer / 2018-06', html.includes('Consumer') && html.includes('2018-06'), '')
  ok('最多列 3 列（手机上读得下）',
    (html.match(/<p class="truncate text-label font-medium/g) ?? []).length <= 3,
    String((html.match(/<p class="truncate text-label font-medium/g) ?? []).length))
  ok('没有美式日期残留', !html.includes('3/18/2015'), '')
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
