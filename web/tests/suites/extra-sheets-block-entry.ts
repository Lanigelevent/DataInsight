/* 其他工作表块：同一份文件里还有几张表，用户必须知道
 *
 * 补的是第五个断线：`ExtraSheetDigest` 导入时就算好了每张非主表的概要，
 * `buildDatasetBrief` 也把它写进了 brief（生成报告时模型看得见），
 * 但 App 里一个字都没有——`extraSheets` 只在 DataPage 的导入路径里传递保存，
 * ProjectDetailPage 从来不引用它。用户导入一个 21 张表的 xlsx，
 * 只能看到第 1 张，其余 20 张连提都没提。
 *
 * 测试重点：
 *   ① **必须说清"这只是概要，不能下钻"**——不说这句，用户会以为能像主表
 *      一样分析它，点了发现什么都没有，比一开始就告诉他更糟
 *   ② 宽表讲"测点 × 观测日期 + 跨度"，不把上千个日期列名列出来
 *   ③ 表数 / 数值列数 / 分组数都要限（监测文件 20+ 张、单张上千列）
 *   ④ 一张都没有时不渲染（不留空块）
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'

import { ExtraSheetsBlock } from '@/app/components/ExtraSheetsBlock'
import { parseDelimited, inferTypes } from '@/shared/lib/csv'
import type { Dataset, ExtraSheetDigest } from '@/shared/lib/dataset'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

const render = (sheets: ExtraSheetDigest[] | undefined): string => {
  const t = parseDelimited('主表列,值\n甲,1\n')
  const ds = {
    id: 'p', name: 'p.xlsx', importedAt: 1, categoryId: '', columns: t.columns, rows: t.rows,
    columnTypes: inferTypes(t.rows, t.columns.length), delimiter: ',', truncated: false,
    extraSheets: sheets,
  } as unknown as Dataset
  return renderToStaticMarkup(h(ExtraSheetsBlock, { dataset: ds }))
}

const sheet = (
  name: string,
  patch: Partial<ExtraSheetDigest> = {},
): ExtraSheetDigest => ({
  name,
  rows: 120,
  columns: ['编号', '深度', '水位'],
  numeric: [{ name: '水位', mean: 3.25, min: 1.2, max: 5.8 }],
  groups: [{ column: '区段', top: [{ label: '一区', count: 40 }, { label: '二区', count: 30 }] }],
  head: [['编号', '深度', '水位']],
  dateColumns: 0,
  ...patch,
})

say('== ① 普通表：形态 + 数值列量级 + 分组结构 ==')
{
  const html = render([sheet('二区监测')])
  ok('渲染出了标题', html.includes('同一文件还有'), '')
  ok('说出了总张数（含主表）', html.includes('共 2 张'), html.replace(/<[^>]+>/g, '|').slice(0, 90))
  ok('带上了表名', html.includes('二区监测'), '')
  ok('形态是"行 × 列"', html.includes('120 行 × 3 列'), '')
  ok('列少时带上列清单', html.includes('编号') && html.includes('水位'), '')
  ok('带上了数值列量级', html.includes('水位 均值 3.25'), html.replace(/<[^>]+>/g, '|'))
  ok('带上了范围', html.includes('范围 1.2 ~ 5.8'), '')
  ok('带上了分组结构', html.includes('区段 前几位 一区 40 行'), '')
}

say('\n== ② 宽表：讲"测点 × 观测日期 + 跨度"，不列上千列名 ==')
{
  // 监测宽表：一列一个观测日，实测一张表能有一千多列。
  // 把列名列出来对任何人都没有信息量——形态必须换一套说法
  const wide = sheet('沉降监测', {
    rows: 67,
    dateColumns: 787,
    dateRange: ['2021-01-04', '2023-12-28'],
    // 宽表的 columns 只留**非日期列**（spreadsheet.ts 的口径），
    // 日期列用 dateColumns / dateRange 表达。第一版给了 787 个列名，
    // 于是 dateColumns > columns.length 不成立，形态走了普通表分支
    columns: ['测点编号', '初始高程'],
  })
  const html = render([wide])
  ok('讲的是"多少个测点"', html.includes('67 个测点'), html.replace(/<[^>]+>/g, '|').slice(0, 140))
  ok('讲的是"多少个观测日期"', html.includes('787 个观测日期'), '')
  ok('带上了跨度', html.includes('2021-01-04 ~ 2023-12-28'), '')
  ok('**没有把列名罗列出来**', !html.includes('D-0') && !html.includes('D-786'), '')
}

say('\n== ③ 必须说清"这只是概要，不能下钻" ==')
{
  const html = render([sheet('二区监测')])
  // 纪律 a：digest 里没有全量行，只有统计与前几行样本。不说这一句，
  // 用户会以为能像主表一样下钻、画图、切换维度
  ok('说明了这是概要', html.includes('概要'), html.replace(/<[^>]+>/g, '|').slice(-160))
  ok('说明了不能下钻或画图', html.includes('不能像主表那样下钻或画图'), '')
  ok('指出了正确做法（重新导入该工作表）', html.includes('重新导入该工作表'), '')
}

say('\n== ④ 表数 / 列数都要限 ==')
{
  const many = Array.from({ length: 20 }, (_unused, i) => sheet(`表${i + 1}`))
  const html = render(many)
  ok('说出了总张数', html.includes('同一文件还有 20 张表'), '')
  ok('**只列 5 张**（手机上读得下）',
    (html.match(/表\d+/g) ?? []).filter((name) => /^表([1-9]|1\d|20)$/.test(name)).length === 5,
    (html.match(/表\d+/g) ?? []).join(','))
  ok('说出了"另有 M 张未列出"', html.includes('另有 15 张表未列出'), '')
  ok('没列出的表名不出现', !html.includes('表20'), '')

  // 每张表的数值列最多 3 个、分组最多 2 组
  const fat = sheet('肥表', {
    numeric: Array.from({ length: 8 }, (_unused, i) => ({ name: `列${i}`, mean: 1, min: 0, max: 2 })),
    groups: Array.from({ length: 6 }, (_unused, i) => ({ column: `维${i}`, top: [{ label: 'a', count: 1 }] })),
  })
  const fatHtml = render([fat])
  ok('数值列最多给 3 个', (fatHtml.match(/列\d/g) ?? []).length === 3,
    (fatHtml.match(/列\d/g) ?? []).join(','))
  ok('分组最多给 2 组', (fatHtml.match(/维\d/g) ?? []).length === 2,
    (fatHtml.match(/维\d/g) ?? []).join(','))
}

say('\n== ⑤ 一张都没有时不渲染（不留空块）==')
{
  ok('undefined → 空串', render(undefined) === '', render(undefined).slice(0, 60))
  ok('空数组 → 空串', render([]) === '', render([]).slice(0, 60))
}

say('\n== ⑥ 没有 #hex 色值 ==')
{
  const html = render([sheet('二区监测')])
  ok('没有 #hex 色值', !/#[0-9a-fA-F]{3,6}/.test(html), '')
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
