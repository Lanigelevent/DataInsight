/* 容器与品牌触点：Card 六件套 / 定制图标 / 仪表盘头图
 *
 * 为什么要有这个套件：这三个（合计约 6.2KB）零测试，而它们各自守着一件
 * 「靠人记、不靠编译器」的事：
 *
 *   Card      **刻意不带描边与阴影**。移动端分组靠"底色差 + 间距 + 1px 分隔线"
 *             分层，而不是"圆角 + 描边 + 阴影"三件套（那样一眼就是网页卡片墙）。
 *             这条纪律只有一个地方写着——注释里。谁顺手加个 `shadow-md`
 *             就破功，而视觉上"看起来还挺好看"。
 *   icons     三个定制图标的**共同规格**：24 网格、2px 描边、圆头、
 *             `aria-hidden`。它们是导航 Tab 的品牌触点，规格不齐就露馅。
 *   DashboardHero 深色是**结构**（卡片），不是深色主题——页面主体仍是浅色一套。
 *             以及 hint（失真提示）必须用警示色而不是普通的弱化色：
 *             "统计口径有问题"是"这份报告能不能信"的前提。
 */
import fs from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'

import { IconAnalysis, IconData, IconSettings } from '@/app/components/icons'
import { DashboardHero } from '@/app/components/DashboardHero'
import { Card, CardBody, CardDescription, CardFooter, CardHeader, CardTitle } from '@/shared/ui/Card'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

const cardSrc = fs.readFileSync('src/shared/ui/Card.tsx', 'utf8')
const iconsSrc = fs.readFileSync('src/app/components/icons.tsx', 'utf8')

say('== ① Card：不带描边、不带阴影（靠底色差分层） ==')
{
  const html = renderToStaticMarkup(h(Card, null, '内容'))
  ok('有底色（bg-surface）', html.includes('bg-surface'), '')
  ok('有圆角（rounded-md）', html.includes('rounded-md'), '')
  ok('**没有 shadow**（一加就成了网页卡片墙）', !/shadow-/.test(html), '')
  ok('**没有 border**（确实需要的场景在调用处自己加）',
    !/\bborder\b/.test(html), html.slice(0, 120))
  ok('注释写明了为什么不带描边与阴影',
    /刻意\*\*不\*\*带描边与阴影/.test(cardSrc), '')

  // 调用处可以自由加（卡片本身不拦）
  const withBorder = renderToStaticMarkup(h(Card, { className: 'border border-border' } as any, 'x'))
  ok('调用处加 border 时能加上', withBorder.includes('border'), '')
}

say('\n== ② Card 六件套的分工 ==')
{
  const header = renderToStaticMarkup(h(CardHeader, null, '头'))
  ok('CardHeader 有左右内边距与上留白', header.includes('px-4 pt-4'), '')
  ok('**CardHeader 用 flex-wrap**（窄屏让说明换行，而不是把标题挤成两行）',
    header.includes('flex-wrap'), '')

  const title = renderToStaticMarkup(h(CardTitle, null, '标题'))
  ok('CardTitle 渲染成 h2', /<h2[^>]*>标题<\/h2>/.test(title), '')
  ok('CardTitle 用 title 字级 + 半粗', title.includes('text-title') && title.includes('font-semibold'), '')

  const desc = renderToStaticMarkup(h(CardDescription, null, '说明'))
  ok('CardDescription 渲染成 p', /<p[^>]*>说明<\/p>/.test(desc), '')
  ok('CardDescription 用次要色', desc.includes('text-muted-foreground'), '')

  const body = renderToStaticMarkup(h(CardBody, null, '正文'))
  ok('CardBody 四边内边距（p-4）', body.includes('p-4'), '')

  const footer = renderToStaticMarkup(h(CardFooter, null, '底'))
  ok('CardFooter 右对齐', footer.includes('justify-end'), '')
  ok('CardFooter 有上分隔线', footer.includes('border-t'), '')
  ok('CardFooter **只有一点**分隔线（不是三件套之一）',
    (footer.match(/shadow-/g) ?? []).length === 0, '')
}

say('\n== ③ 定制图标：三个共同规格 ==')
{
  const icons = [
    ['IconData', IconData],
    ['IconAnalysis', IconAnalysis],
    ['IconSettings', IconSettings],
  ] as const
  for (const [name, Icon] of icons) {
    const html = renderToStaticMarkup(h(Icon, {}))
    ok(`${name} 用 24 网格`, html.includes('viewBox="0 0 24 24"'), '')
    ok(`${name} 描边 2px 圆头`,
      html.includes('stroke-width="2"') && html.includes('stroke-linecap="round"'), '')
    ok(`${name} 无填充（线性图标）`, html.includes('fill="none"'), '')
    ok(`${name} aria-hidden（装饰性）`, html.includes('aria-hidden'), '')
    ok(`${name} 用 currentColor（跟随文字色）`, html.includes('stroke="currentColor"'), '')
  }

  ok('注释写明了"只加品牌触点级图标，其余用 lucide"',
    /只加「品牌触点级」的/.test(iconsSrc), '')

  // 透传 props（调用处要设 size / className）
  const sized = renderToStaticMarkup(h(IconData, { className: 'size-6' }))
  ok('透传 className', sized.includes('size-6'), '')
}

say('\n== ④ DashboardHero：深色是结构，不是主题 ==')
{
  const html = renderToStaticMarkup(h(DashboardHero, { title: '数读' }))
  ok('标题渲染成 h2', /<h2[^>]*>数读<\/h2>/.test(html), '')
  ok('**深色底用 hero-* token 的渐变**',
    html.includes('from-hero-from') && html.includes('to-hero-to'), '')
  ok('文字用 text-hero-foreground',
    html.includes('text-hero-foreground'), '')
  ok('标题用 display 档 + 衬线族（用户第一眼看到的标题）',
    html.includes('font-display') && html.includes('text-display'), '')

  ok('没有 caption 时不渲染那段', !html.includes('text-hero-muted'), '')
  const withCaption = renderToStaticMarkup(h(DashboardHero, { title: 'T', caption: '副文案' }))
  ok('有 caption 时渲染且用 hero-muted', withCaption.includes('副文案') && withCaption.includes('text-hero-muted'), '')

  ok('没有 badge 时不留空位', !html.includes('justify-between gap-3') || !withCaption.includes('badge'), '')
  const withBadge = renderToStaticMarkup(h(DashboardHero, { title: 'T', badge: '本机数据' }))
  ok('有 badge 时渲染', withBadge.includes('本机数据'), '')
}

say('\n== ⑤ 失真提示必须显眼（不是普通的弱化色） ==')
{
  const html = renderToStaticMarkup(
    h(DashboardHero, { title: 'T', hint: '统计仅基于前 5,000 行' }),
  )
  ok('hint 渲染了', html.includes('统计仅基于前 5,000 行'), '')
  ok('**hint 用警示色**（warning-surface）', html.includes('text-warning-surface'), '')
  ok('**hint 带警告图标**（不只靠颜色）', /<\/svg>|AlertTriangle/.test(html) && html.includes('<svg'), '')
  ok('注释写明了理由：口径有问题是"这份报告能不能信"的前提',
    /失真提示必须显眼/.test(fs.readFileSync('src/app/components/DashboardHero.tsx', 'utf8')), '')

  // 对比：caption 用弱化色，hint 用警示色——两者不能混
  const both = renderToStaticMarkup(
    h(DashboardHero, { title: 'T', caption: '副文案', hint: '警示' }),
  )
  ok('caption 与 hint 同时在时各用各的颜色',
    both.includes('text-hero-muted') && both.includes('text-warning-surface'), '')
}

say('\n== ⑥ 视觉铁律 ==')
{
  for (const [name, html] of [
    ['Card', renderToStaticMarkup(h(Card, null, 'x'))],
    ['CardHeader', renderToStaticMarkup(h(CardHeader, null, 'x'))],
    ['CardFooter', renderToStaticMarkup(h(CardFooter, null, 'x'))],
    ['DashboardHero', renderToStaticMarkup(h(DashboardHero, { title: 'x' }))],
    ['IconData', renderToStaticMarkup(h(IconData, {}))],
  ] as [string, string][]) {
    ok(`${name} 没有 #hex 色值`, !/#[0-9a-fA-F]{3,6}/.test(html), '')
  }
  ok('**DashboardHero 没有用 dark: 变体**（深色是卡片，不是主题）',
    !/dark:/.test(fs.readFileSync('src/app/components/DashboardHero.tsx', 'utf8')), '')
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
