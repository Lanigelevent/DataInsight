/* 口径记忆的两块 UI：CaliberHintBar（候选确认）与 CaliberCard（口径清单）
 *
 * 为什么要有这个套件：本工程反复强调「每个数字要说清出处」，而口径卡就是
 * 那句话的载体——它是用户的话被**存下来、带来源、带时间、能删**的地方。
 * 但它零测试（5KB、`src/app/components/CaliberCard.tsx`）。
 *
 * 它的三条纪律都写在源码注释里，而且都是"看起来对、实际错了也不报错"的：
 *
 *   a) **空清单时整张卡不渲染**（不留空壳）——一条都没存却显示一张空卡，
 *      用户会以为存失败了。
 *   b) **存失败不弹错**（重复 / 超长时收起提示条而不是弹 error）——
 *      重复意味着它已经在生效，超长意味着这句话不适合当口径，
 *      两种情况下用户都不需要额外操作。
 *   c) **每条带来源与时间**——用户得看得见自己的话存在了哪里、什么时候说的，
 *      才敢用它；也才可能在口径变了的时候回来删。
 *
 * 测试方式与 quality-advice 同源：静态渲染验结构与文案，交互分支（点"存为口径"
 * 之后走哪条路）从**源码层面**验——`renderToStaticMarkup` 不跑事件。
 * 这不是"测不到就跳过"：分支少一个照样能全绿，所以必须两条都查。
 */
import fs from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'

import { CaliberCard, CaliberHintBar } from '@/app/components/CaliberCard'
import { addCaliberNote, caliberHintReason } from '@/shared/lib/caliber-memory'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

// storage 层用 localStorage；与其余套件同样地 mock 一份
const store = new Map<string, string>()
;(globalThis as any).window = {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, String(v)),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i],
    get length() { return store.size },
  },
}
;(globalThis as any).localStorage = (globalThis as any).window.localStorage

/** 直接往存储里塞构造好的口径（addCaliberNote 的 savedAt 是 Date.now()，控不了） */
function seed(projectId: string, notes: { id: string; text: string; source: string; savedAt: number }[]) {
  // **必须带 `app.` 前缀**：storage.ts 在内部统一加，直接写裸 key 读不到
  store.set(`app.project.caliber.${projectId}`, JSON.stringify(notes))
}

const src = fs.readFileSync('src/app/components/CaliberCard.tsx', 'utf8')
const renderCard = (projectId: string, revision = 0) =>
  renderToStaticMarkup(h(CaliberCard, { projectId, index: 2, revision, onChange: () => {} }))

say('== ① 空清单：整张卡不渲染（不留空壳） ==')
{
  const html = renderCard('empty-project')
  ok('**返回 null，一个字都不渲染**', html === '', html.slice(0, 60))
  ok('源码层面也是 `notes.length === 0` 时 return null',
    /if \(notes\.length === 0\) return null/.test(src), '')
}

say('\n== ② 有清单：条数 / 文本 / 来源 / 时间都在 ==')
{
  seed('p1', [
    { id: 'a', text: '销售额要扣除退货部分', source: 'followup', savedAt: 1_700_000_000_000 },
    { id: 'b', text: '华东区不含上海', source: 'manual', savedAt: 1_700_000_100_000 },
  ])
  const html = renderCard('p1')
  ok('标题在', html.includes('口径修正'), '')
  ok('条数徽标写 2 条', html.includes('2 条'), '')
  ok('两条文本都渲染了',
    html.includes('销售额要扣除退货部分') && html.includes('华东区不含上海'), '')
  ok('**来源分得清**：追问 vs 手动',
    html.includes('来自追问确认') && html.includes('手动添加'), '')
  ok('**每条都带时间**（toLocaleString zh-CN，24 小时制）',
    (html.match(/\d{4}\/\d{1,2}\/\d{1,2} \d{2}:\d{2}:\d{2}/g) ?? []).length === 2,
    (html.match(/\d{4}\/\d{1,2}\/\d{1,2} \d{2}:\d{2}:\d{2}/g) ?? []).join(' / '))
  ok('说明文字讲清了"与统计冲突时以这里为准"',
    html.includes('与统计描述冲突时以这里为准'), '')
}

say('\n== ③ 排序：新的在前（savedAt 降序） ==')
{
  seed('p2', [
    { id: 'old', text: '较早的口径', source: 'manual', savedAt: 1_600_000_000_000 },
    { id: 'new', text: '较晚的口径', source: 'manual', savedAt: 1_800_000_000_000 },
  ])
  const html = renderCard('p2')
  ok('**较晚的排在前面**', html.indexOf('较晚的口径') < html.indexOf('较早的口径'),
    `晚 ${html.indexOf('较晚的口径')} / 早 ${html.indexOf('较早的口径')}`)
}

say('\n== ④ 删除按钮可访问（aria-label 含这一条的内容） ==')
{
  seed('p3', [{ id: 'x', text: '把赠品排除在销量之外', source: 'followup', savedAt: 1_700_000_000_000 }])
  const html = renderCard('p3')
  ok('按钮带 aria-label', /aria-label="删除口径：[^"]+"/.test(html),
    (/aria-label="([^"]*)"/.exec(html) ?? [])[1])
  ok('**aria-label 里带上了这一条的原文**（读屏能说清删的是哪条）',
    html.includes('aria-label="删除口径：把赠品排除在销量之外"'), '')
  ok('按钮满足 44px 最小点击区（size-11）', html.includes('size-11'), '')
}

say('\n== ⑤ 候选确认条：文案、判据、两个动作 ==')
{
  const hint = '销售额要扣除退货部分'
  const html = renderToStaticMarkup(
    h(CaliberHintBar, { projectId: 'p4', hint, onDismiss: () => {}, onSaved: () => {} }),
  )
  ok('问句在', html.includes('要把这句话存为口径吗？'), '')
  ok('候选原文在（不改写用户的话）', html.includes(hint), '')
  ok('两个动作都在', html.includes('存为口径') && html.includes('不用了'), '')
  ok('说明了存下的后果', html.includes('之后每次生成报告都会遵守它'), '')
  ok('**说明了不存的后果**（只对本次对话有效）', html.includes('不存则只对本次对话有效'), '')

  // 命中判据：只有真的命中信号词才显示。用 caliberHintReason 交叉验证，
  // 而不是硬编一个"命中了"——那样改 SIGNALS 时两边会一起错
  const reason = caliberHintReason(hint)
  ok('命中判据与 caliberHintReason 一致',
    reason === undefined
      ? !html.includes('命中判据')
      : html.includes(`命中判据：${reason}`),
    reason ?? '无判据')

  // 没有信号词的普通句子：不显示"命中判据："这一截（不留一个空括号）
  const plain = '这个数据看起来还不错'
  const plainHtml = renderToStaticMarkup(
    h(CaliberHintBar, { projectId: 'p5', hint: plain, onDismiss: () => {}, onSaved: () => {} }),
  )
  ok('**无判据时不显示空的「命中判据：」**', !plainHtml.includes('命中判据'),
    caliberHintReason(plain) ?? '无')
}

say('\n== ⑥ 交互分支：存失败走 dismiss，不弹错 ==')
{
  // 静态渲染不跑事件，只能从源码确认分支。这不是"测不到就跳过"——
  // 少这个分支的话"重复口径被再存一次"时会弹出一个莫名其妙的错误。
  ok('**成功才调 onSaved**', /if \(addCaliberNote\([^)]*\)\) onSaved\(\)/.test(src), '')
  ok('**失败走 onDismiss（不静默失败、也不弹错）**',
    /else onDismiss\(\)/.test(src), '')
  // **查调用形态，不查裸词**：文件头注释里就写着「放在对话区里而不是 toast」
  // ——查裸词会被这句注释自己撞红（同类坑第十次）
  ok('源码里没有为了这个分支引入 toast / 弹错',
    !/\btoast\(|\balert\(|useToast/.test(src), '')
  // 中间是**两行**注释（第一版只允许一行，于是自己的正确代码把断言搞红了）
  ok('删除后无条件重读（删到与没删到都由重读呈现，不在这里分支）',
    /removeCaliberNote\([^)]*\)(?:\s*\/\/[^\n]*\n)*\s*onChange\(\)/.test(src), '')
}

say('\n== ⑦ 真实链路：addCaliberNote 写入后卡片能读到 ==')
{
  // 用真实存储路径而不是手工塞 JSON：验证 seed 与真实格式一致，
  // 也验证"存了之后能看到"这条链路是通的
  ok('长文本能存进去', addCaliberNote('p6', '华北区的销售额不含赠品', 'manual') === true, '')
  const html = renderCard('p6')
  ok('**存进去就能渲染出来**', html.includes('华北区的销售额不含赠品'), '')
  ok('重复存同一条返回 false（不会出现两条一样的口径）',
    addCaliberNote('p6', '华北区的销售额不含赠品', 'manual') === false, '')
  // **数列表项，不数文本出现次数**：同一条文本在正文与删除按钮的 aria-label
  // 里各出现一次，数总次数会得到 2（同类坑第十一次，与 stat-grid 的 4 行结构同理）
  const again = renderCard('p6')
  ok('重复存之后列表仍只有 1 条', (again.match(/<li /g) ?? []).length === 1,
    `列表项 ${(again.match(/<li /g) ?? []).length} 个`)
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
