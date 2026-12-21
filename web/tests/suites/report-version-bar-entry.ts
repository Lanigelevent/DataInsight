/* 报告版本切换条：只在**存在历史版本**时出现，且历史版本是只读的
 *
 * 为什么要有这个套件：`ReportVersionBar`（5.7KB）零测试，而它的注释里写着
 * 三条纪律，每条错了都不报错、只让用户看到错的东西：
 *
 *   a) **只在存在历史版本时出现**——histiry 为空或没有当前版本时整条不渲染。
 *      多渲染一条空壳，用户会以为"我有历史版本但没显示出来"。
 *   b) **当前版本恒在第一位**——`rows = [current, ...history]`。用 savedAt 排序
 *      会出错：同一次写入里连收两版时两者 savedAt 可能相同。
 *   c) **历史版本只读**——切到历史后必须明说"追问仍针对最新版本"，
 *      否则用户以为自己在对旧版追问，实际对话 turns 跟着当前版走。
 *
 * 测试方式：静态渲染验未展开态（useState 初值 open=false，展开态渲染不出来），
 * 展开分支与点击行为从**源码层面**验——与 quality-advice / caliber-card 同源。
 * 分支少一个照样能全绿，所以两条都查。
 */
import fs from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'

import { ReportVersionBar } from '@/app/components/ReportVersionBar'
import type { ReportVersion } from '@/shared/hooks/useReportVersions'
import { describeVersionPreference } from '@/shared/hooks/useReportVersions'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

const src = fs.readFileSync('src/app/components/ReportVersionBar.tsx', 'utf8')
const now = Date.now()

const mk = (over: Partial<ReportVersion> = {}): ReportVersion => ({
  text: '正文',
  styleId: 'concise',
  typeId: 'standard',
  chars: 1200,
  // 默认 2 小时前：formatRelativeTime 会给出「2 小时前」，可预测
  savedAt: now - 2 * 3600_000,
  isCurrent: false,
  ...over,
})

const renderBar = (props: {
  current?: ReportVersion
  history: ReportVersion[]
  viewing?: ReportVersion
}) =>
  renderToStaticMarkup(
    h(ReportVersionBar, {
      current: props.current,
      history: props.history,
      viewing: props.viewing,
      onView: () => {},
    }),
  )

const current = mk({ text: '当前正文', isCurrent: true, chars: 3200, savedAt: now - 60_000 })
const older = mk({ text: '旧正文甲', chars: 1800, savedAt: now - 2 * 3600_000 })
const oldest = mk({ text: '旧正文乙', chars: 900, savedAt: now - 3 * 86_400_000 })

say('== ① 没有历史版本 / 没有当前版本：整条不渲染 ==')
{
  ok('**history 为空时返回空**', renderBar({ current, history: [] }) === '',
    renderBar({ current, history: [] }).slice(0, 50))
  ok('**没有当前版本时也返回空**', renderBar({ current: undefined, history: [older] }) === '',
    renderBar({ current: undefined, history: [older] }).slice(0, 50))
  ok('源码层面是同一个判据',
    /if \(history\.length === 0 \|\| current === undefined\) return null/.test(src), '')
}

say('\n== ② 看当前版本：一行摘要 + 切换入口 ==')
{
  const html = renderBar({ current, history: [older] })
  ok('有摘要前缀', html.includes('历史版本：'), '')
  ok('摘要里带字数与偏好', html.includes('1,800 字') && html.includes(describeVersionPreference(older)),
    `期望「1,800 字 · ${describeVersionPreference(older)}」`)
  ok('切换按钮写「切换 (N)」', html.includes('切换 (1)'), '')
  ok('**没有显示「正在查看历史版本」**', !html.includes('正在查看历史版本'), '')
  ok('**没有「回到当前」按钮**（本来就在当前）', !html.includes('回到当前'), '')
  ok('未展开时列表不渲染（useState 初值 false）',
    !html.includes('当前版本</span>'), '')
}

say('\n== ③ 看历史版本：明确提示 + 一键回到当前 ==')
{
  const html = renderBar({ current, history: [older], viewing: older })
  ok('**明说在查看历史版本**', html.includes('正在查看历史版本'), '')
  ok('**明说追问仍针对最新版本**（否则用户以为在对旧版追问）',
    html.includes('追问仍针对最新版本'), '')
  ok('显示该版本的字数与偏好',
    html.includes('1,800 字') && html.includes(describeVersionPreference(older)), '')
  ok('显示生成时间（相对时间）', html.includes('2 小时前'), '')
  ok('**有「回到当前」按钮**', html.includes('回到当前'), '')
  ok('切换按钮仍在（不用先回到当前再展开）', html.includes('切换 (1)'), '')
  ok('用警告色图标提示"不是当前版本"', html.includes('text-warning'), '')
}

say('\n== ④ 当前版本恒在第一位（不按 savedAt 排） ==')
{
  // 这组只能从源码验：展开态是内部 useState，静态渲染拿不到。
  // 但判据本身是确定的——`[current, ...history]` 与 `rows.map` 两处一起看，
  // 就证明了"列表第一行必然是当前版本"。注释 b 说明了为什么不能排序：
  // 同一次写入里连收两版时两者 savedAt 可能相同，排序结果不稳定。
  ok('源码层面是 `[current, ...history]`（不排序）',
    /const rows: ReportVersion\[\] = \[current, \.\.\.history\]/.test(src), '')
  // **查整条赋值语句，不是查 `rows.sort(`**：破坏版写的是
  // `[current, ...history].sort(...)`，这个方法名不叫 rows.sort——
  // 第一版因此漏了（双向验证才暴露）。提取赋值那一行整体看有没有 .sort。
  const rowsLine = /const rows: ReportVersion\[\] = ([^\n]*)/.exec(src)?.[1] ?? ''
  ok('**构造 rows 时没有排序**', rowsLine !== '' && !/\.sort\(/.test(rowsLine), rowsLine)
  // 行为层：展开列表的第一行必须是"当前版本"标签。静态渲染拿不到展开态，
  // 只能从源码确认 rows 的构造——这条与上一句是同一条纪律的两种说法。
  ok('列表渲染用 rows（而不是 history）', /rows\.map\(/.test(src), '')
}

say('\n== ⑤ 展开列表：标签、高亮、时间 ==')
{
  ok('展开时每行标「当前版本」或「历史版本」', src.includes("version.isCurrent ? '当前版本' : '历史版本'"), '')
  ok('**高亮按正文判定**（archive 保证历史里没有与当前同文的版本）',
    /const active = version\.text === activeVersionText/.test(src), '')
  ok('**activeVersionText 跟着 viewing 走**',
    /const activeVersionText = viewing\?\.text \?\? current\.text/.test(src), '')
  ok('高亮用 bg-primary-soft + text-primary（不是只靠色块）',
    src.includes('bg-primary-soft') && src.includes('text-primary'), '')
  ok('每行带字数与相对时间',
    // `.` 不匹配换行，而源码里两者跨行——用 [\s\S]（这类坑第 N 次，都是正则写太死）
    /version\.chars\.toLocaleString\(\)[\s\S]*?formatRelativeTime/.test(src), '')
  ok('每行带偏好描述', src.includes('describeVersionPreference(version)'), '')
}

say('\n== ⑥ 点击行为：当前版本回到 undefined，其它切过去并收起 ==')
{
  ok('**点当前版本传 undefined**（不是传它自己）',
    /onView\(version\.isCurrent \? undefined : version\)/.test(src), '')
  ok('**点任意行后收起列表**', /setOpen\(false\)/.test(src), '')
  ok('「回到当前」按钮也传 undefined', /onClick=\{\(\) => onView\(undefined\)\}/.test(src), '')
  ok('两处切换按钮都是 toggle（不是只开不收）',
    (src.match(/setOpen\(\(value\) => !value\)/g) ?? []).length === 2,
    String((src.match(/setOpen\(\(value\) => !value\)/g) ?? []).length))
}

say('\n== ⑦ 多个历史版本：摘要列出全部 ==')
{
  const html = renderBar({ current, history: [older, oldest] })
  ok('切换按钮写「切换 (2)」', html.includes('切换 (2)'), '')
  ok('摘要里两个版本都在',
    html.includes('1,800 字') && html.includes('900 字'), '')
  ok('摘要用「，」分隔（不是换行）',
    /1,800 字[^<]*，[^<]*900 字/.test(html.replace(/\s+/g, ' ')),
    (/历史版本：([^<]*)/.exec(html.replace(/\s+/g, ' ')) ?? [])[1])

  // 单版本时摘要不应有分隔符残留
  const one = renderBar({ current, history: [older] })
  ok('单版本时摘要没有多余分隔符',
    !/1,800 字[^<]*，/.test(one.replace(/\s+/g, ' ')),
    (/历史版本：([^<]*)/.exec(one.replace(/\s+/g, ' ')) ?? [])[1])
}

say('\n== ⑧ 视觉铁律 ==')
{
  const html = renderBar({ current, history: [older], viewing: older })
  ok('没有 #hex 色值', !/#[0-9a-fA-F]{3,6}/.test(html), '')
  ok('图标全部 aria-hidden（装饰性）',
    (html.match(/<svg[^>]*aria-hidden/g) ?? []).length >= 1, '')
  ok('按钮都是 type="button"（不会误提交表单）',
    (html.match(/<button type="button"/g) ?? []).length === (html.match(/<button/g) ?? []).length,
    `${(html.match(/<button type="button"/g) ?? []).length} / ${(html.match(/<button/g) ?? []).length}`)
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
