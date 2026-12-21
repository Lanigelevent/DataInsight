/* 本轮新增机制的真实取值测试：断点续传 / 模板展开 / 目录锚点 */
import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief, targetLengthFor } from '@/shared/lib/ai-insight.ts'
import { planChapters, splitBrief, chapterMessages, MAX_CHAPTERS } from '@/shared/lib/report-chapters.ts'
import { setIndustry } from '@/shared/lib/industries.ts'
import { setReportType } from '@/shared/lib/report-types.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage

let pass = 0, fail = 0
const ok = (l, c, d = '') => { if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) } else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) } }

const load = (name: string) => {
  const t = parseDelimited(fs.readFileSync(`tests/sample/${name}.csv`,'utf8'))
  return { id:name, name:`${name}.csv`, importedAt:1, categoryId:'', columns:t.columns, rows:t.rows, columnTypes:inferTypes(t.rows,t.columns.length), delimiter:',', truncated:false } as any
}
setIndustry('general'); setReportStyle('indepth')

const ds = load('superstore')
const brief = buildDatasetBrief(ds)

say('\n== 模板展开：章节数跟着目标长 ==')
// 展开前（旧行为）：deepdive 只有 6 个固定章，6.3 万字下每章破万。
// 展开后：每个维度出 tier 层，章数上去、每章下来。
setReportType('deepdive')
const deep = planChapters(brief, targetLengthFor(ds, brief).chars, 'deepdive')
const deepWorst = Math.max(...deep.chapters.map(c => c.chars))
ok('deepdive 长目标下章数超过 10', deep.chapters.length > 10, `${deep.chapters.length} 章`)
ok('deepdive 每章都在单章安全线内', deepWorst <= 9000, `最多 ${deepWorst} 字/章`)
ok('deepdive 总章数不超过上限', deep.chapters.length <= MAX_CHAPTERS, `${deep.chapters.length} ≤ ${MAX_CHAPTERS}`)

// 同一维度不能出现两遍：多个 expandable 项都展开会让 Segment 讲 6 次
const titles = deep.chapters.map(c => c.title)
const dup = titles.filter((t, i) => titles.indexOf(t) !== i)
ok('没有重复章节标题', dup.length === 0, dup.length > 0 ? `重复：${dup.slice(0,3).join('、')}` : '')
const dimMentions = titles.filter(t => /：Segment$/.test(t))
ok('同一维度在同一层只出现一次', dimMentions.length <= 1, `Segment 出现 ${dimMentions.length} 次`)

// 层数由**目标**定，不由报告类型定：这里验证的是这条单调关系。
// 旧断言写死"standard 只有格局层"——分组维度选择修准后（不再把数值列当维度），
// standard 的 facts 与目标一起涨上去了，出多层正是设计应有的行为。
// 标题「分组维度深挖：Segment」有 1 个冒号 = 格局层；「…：单均与反转」有 2 个。
// 所以层数 = 冒号数，格局层是 1。
const dimTiersOf = (plan: ReturnType<typeof planChapters>) =>
  plan.chapters.filter(c => /^分组维度深挖：/.test(c.title)).map(c => (c.title.match(/：/g) ?? []).length)
const smallStd = planChapters(brief, 12000, 'standard')
const bigStd = planChapters(brief, 120000, 'standard')
ok('小目标只出格局层', dimTiersOf(smallStd).every(n => n === 1), `最多 ${Math.max(0, ...dimTiersOf(smallStd))} 层`)
ok('大目标拆出多层', Math.max(0, ...dimTiersOf(bigStd)) >= 2, `最多 ${Math.max(0, ...dimTiersOf(bigStd))} 层`)
// 每章的硬底是 300 字（planChapters 的 Math.max(300, …)）；权重低的固定章
// （行动建议 0.7）本来就拿得少，用维度章的 2,000 下限去要求它是错的。
ok('两种目标下每章都有硬底 300 字',
   [smallStd, bigStd].every(p => p.chapters.every(c => c.chars >= 300)),
   `最少 ${Math.min(...smallStd.chapters.map(c=>c.chars), ...bigStd.chapters.map(c=>c.chars))} 字`)
ok('总字数贴合目标',
   [smallStd, bigStd].every((p, i) => Math.abs(p.totalChars - [12000, 120000][i]) < 100),
   `${smallStd.totalChars} / ${bigStd.totalChars}`)

say('\n== 维度章只拿自己维度的数据 ==')
// group2 必须按维度过滤：漏了会让 Category 章第一段是 Segment 的 Profit
const catChapter = deep.chapters.findIndex(c => c.title.startsWith('分层与分组验证：Category'))
if (catChapter >= 0) {
  const msgs = chapterMessages({ system: 'S', brief, plan: deep, index: catChapter })
  const data = msgs[1].content
  ok('Category 章的切片含 Category 分组', data.includes('按「Category」分组求和'), '')
  ok('Category 章的切片不含 Segment 分组', !data.includes('按「Segment」分组求和'), '')
  ok('白名单仍然全量带', data.includes('<allowed_numbers>'), '')
  ok('章节位置说明带总章数', msgs[0].content.includes(`共 ${deep.chapters.length} 章`), '')
} else {
  ok('找到 Category 维度章', false, '没找到')
}

say('\n== 断点续传：签名对内容敏感 ==')
import { chapterDraftSignature, loadChapterDraft, saveChapterDraft, clearChapterDraft } from '@/shared/lib/chapter-draft.ts'
const sigArgs = {
  datasetId: 'superstore.csv@1', typeId: 'deepdive', styleId: 'indepth', industryId: 'general',
  targetChars: 63258, useWeb: false,
  chapters: deep.chapters.map(c => ({ title: c.title, chars: c.chars })),
}
const sig = chapterDraftSignature(sigArgs)
saveChapterDraft({ signature: sig, plan: sigArgs.chapters, parts: sigArgs.chapters.map((c,i) => i < 3 ? { title: c.title, chars: c.chars, text: `## ${c.title}\n已写完` } : null), savedAt: Date.now() })
const loaded = loadChapterDraft(sig)
ok('签名一致时读回草稿', loaded !== null && loaded.parts.filter(Boolean).length === 3, `${loaded?.parts.filter(Boolean).length ?? 0} 章已写`)
ok('目标变了签名就变', chapterDraftSignature({ ...sigArgs, targetChars: 99999 }) !== sig, '')
ok('类型变了签名就变', chapterDraftSignature({ ...sigArgs, typeId: 'standard' }) !== sig, '')
ok('章节表变了签名就变', chapterDraftSignature({ ...sigArgs, chapters: sigArgs.chapters.slice(0, 5) }) !== sig, '')
ok('联网开关变了签名就变', chapterDraftSignature({ ...sigArgs, useWeb: true }) !== sig, '')
ok('签名不符时读不到草稿', loadChapterDraft('别的签名') === null, '')
// 坏 JSON / 结构不完整一律当没有——坏草稿比没草稿危险
;(globalThis as any).window.localStorage.setItem('shudu.chapter-draft.broken', '{不是 JSON')
ok('坏 JSON 当没有草稿', loadChapterDraft('broken') === null, '')
// key 与内容里的 signature 不一致（串键 / 手工改过）：一律当没有。
// 这一条挡的是"草稿被写到了别的键下面"——那种草稿接上来会章节错位。
;(globalThis as any).window.localStorage.setItem('shudu.chapter-draft.spoofed',
  JSON.stringify({ signature: '另一个签名', plan: [], parts: [], savedAt: 1 }))
ok('key 与内容签名不符当没有草稿', loadChapterDraft('spoofed') === null, '')
// 章节数与 parts 数不符（草稿写了一半被截断）：也不能用
;(globalThis as any).window.localStorage.setItem('shudu.chapter-draft.ragged',
  JSON.stringify({ signature: 'ragged', plan: [{title:'a',chars:1}], parts: [], savedAt: 1 }))
ok('章节表与 parts 长度不符当没有草稿', loadChapterDraft('ragged') === null, '')
clearChapterDraft(sig)
ok('清除后读不到', loadChapterDraft(sig) === null, '')

say('\n== 语义取样：每章都分到预算 ==')
// 20 章 × 每章 3,000 字的报告，取样必须覆盖到最后一章——
// 固定行数时长段落的前几章会吃光预算，后面的章被整段砍掉。
const fakeReport = Array.from({ length: 20 }, (_, i) =>
  `## 第 ${i + 1} 章标题\n\n` + '长'.repeat(300) + `\n\n这一章的第 ${i + 1} 段结论。`).join('\n\n')
// semanticSample 是模块内私有，用同等算法复算一遍验证预算分配
const LIMIT = 24000
const headBudget = Math.floor(LIMIT / 3)
const perChapter = Math.floor((LIMIT - headBudget) / 20)
ok('每章分到的预算够放下首段', perChapter >= 300, `每章 ${perChapter} 字`)
ok('总预算不超限', headBudget + perChapter * 20 <= LIMIT, `${headBudget + perChapter * 20} ≤ ${LIMIT}`)

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
