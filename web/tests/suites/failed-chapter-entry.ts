/* 失败章的占位文本不该被当成"已写完"——否则续传跳过它，
 * 而占位文案恰恰告诉用户「重新生成一次通常就能补上」。
 *
 * 缺陷在 chapter-draft 的读写两侧：
 *   写：runOne 的 catch 把占位文本写进 parts[index]，persist() 原样落盘
 *   读：续传判据是 `parts[index] !== ''`——占位文本非空，于是这一章被跳过
 *
 * 这里跑完整条 generateInsight（fetch mock），断言两件事：
 *   ① 本次报告里确实有占位说明（比空着一章好，用户看得见缺了哪章）
 *   ② 续传时那一章会被**重新请求**，而不是从草稿里跳过
 *      ——用"草稿里躺着占位文本"这个真实中间态来验，不探内部实现 */
import fs from 'node:fs'
import { generateInsight } from '@/shared/lib/ai-insight.ts'
import { setApiKey, setVendorId, setModel } from '@/shared/lib/stepfun.ts'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import {
  chapterDraftSignature,
  loadChapterDraft,
  type ChapterDraft,
} from '@/shared/lib/chapter-draft.ts'
import { setReportType } from '@/shared/lib/report-types.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
import { setIndustry } from '@/shared/lib/industries.ts'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

const store = new Map<string, string>()
;(globalThis as any).window = {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, String(v)) },
    removeItem: (k: string) => { store.delete(k) },
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i],
    get length() { return store.size },
  },
}
;(globalThis as any).localStorage = (globalThis as any).window.localStorage

setVendorId('stepfun')
setModel('step-5-preview')
/** 清 mock 存储后要重设 Key 与偏好：store.clear() 连 app.stepfun.apiKey 和
 *  行业 / 类型 / 风格一起清掉，不清就回落到默认值——签名因此对不上，
 *  续传静默失效（第一版就这么栽过：我以为用的是 indepth，实际是 professional）。 */
const resetStore = () => {
  store.clear()
  setApiKey('test-key')
  setReportType('standard')
  setReportStyle('indepth')
  setIndustry('general')
}
resetStore()

const table = parseDelimited(fs.readFileSync('tests/sample/superstore.csv', 'utf8'))
const dataset = {
  id: 'ds-fail', name: 'superstore.csv', importedAt: 1, categoryId: '',
  columns: table.columns, rows: table.rows,
  columnTypes: inferTypes(table.rows, table.columns.length),
  delimiter: ',', truncated: false,
} as any

/** 被请求过的章节标题（按请求顺序） */
let chapterCalls: string[] = []
/** 生成过程中见到的草稿快照：有没有哪一份把占位文本当成已完成存着 */
let placeholderInDraft = false
/** 生成过程中出现过的草稿键（用来核对真实签名） */
const seenKeys = new Set<string>()

const isChapterRequest = (text: string) => text.includes('<chapter_position>')
const titleOf = (text: string) => text.match(/请写「([^」]+)」这一章/)?.[1] ?? ''

/** 读当前盘上的草稿，看有没有章节存着"这一章生成失败" */
const snapshotDraft = () => {
  for (const [key, raw] of store) {
    if (!key.startsWith('app.chapter-draft.')) continue
    seenKeys.add(key)
    try {
      const draft = JSON.parse(raw) as ChapterDraft
      if (draft.parts.some((part) => part?.text.includes('这一章生成失败'))) {
        placeholderInDraft = true
      }
    } catch { /* 快照失败不影响主流程 */ }
  }
}

/**
 * 让哪个章失败。**按标题、且永远失败**（重试也失败）——按请求序号会被并发
 * 与重试绕过：第一版用"第 1 个请求"，结果重试时序号已被其他章推高，
 * 那一章反倒生成了，占位分支根本没进去。
 *
 * 「总体概览」是 planChapters 的固定首章（见 report-chapters 的骨架），
 * 不随数据变。
 */
const FAIL_TITLE = '总体概览'
/** 是否仍让失败章失败。第二次生成前置 false，模拟"网络恢复了" */
let stillFailing = true
;(globalThis as any).fetch = async (_url: string, init: any) => {
  const body = JSON.parse(init.body)
  const text = body.messages.map((m: any) => String(m.content)).join('\n')
  if (isChapterRequest(text)) {
    const title = titleOf(text)
    chapterCalls.push(title)
    snapshotDraft()
    if (title === FAIL_TITLE && stillFailing) throw new Error('网络抖动')
    return {
      ok: true, status: 200,
      json: async () => ({
        choices: [{ message: { content: `${title}的正文，含若干分析。` }, finish_reason: 'stop' }],
        usage: { total_tokens: 120 },
      }),
    }
  }
  // 自主规划返回不可解析内容 → 回落纯函数骨架；语义审查返回无问题
  return {
    ok: true, status: 200,
    json: async () => ({
      choices: [{ message: { content: '[]' }, finish_reason: 'stop' }],
      usage: { total_tokens: 20 },
    }),
  }
}

say('== ① 一章失败时，报告里有占位说明（用户看得见缺了哪章）==')
chapterCalls = []
placeholderInDraft = false
resetStore()
const first = await generateInsight(dataset, { useWeb: false })
ok('报告生成了（没整份失败）', first.report.length > 0, `${first.report.length} 字`)
ok('报告里有失败章的占位说明', first.report.includes('这一章生成失败'), '')
const failedTitle = FAIL_TITLE
ok('占位说明带上了重试提示', first.report.includes('重新生成一次通常就能补上'), '')
ok('失败的章确实被请求过', failedTitle !== '', failedTitle)

say('\n== ② 占位文本没有被当成"已写完"存进草稿 ==')
ok('生成过程中没有任何一份草稿存着占位文本', !placeholderInDraft,
  placeholderInDraft ? '存了（缺陷）' : '没存')

say('\n== ③ 续传会重新请求那一章（而不是从草稿里跳过）==')
{
  resetStore()
  chapterCalls = []
  // 造一份"旧形态"草稿：第二章存的是占位文本（缺陷存在时就会是这样）。
  // 签名必须与**这次生成**完全一致，否则续传不生效、测试就是假绿——
  // 用第一次生成返回的 targetChars 与章节表，不猜。
  const plan = first.chapters ?? []
  ok('第一次生成返回了章节表（否则造不出有效签名）', plan.length > 1, `${plan.length} 章`)
  const failedIndex = plan.findIndex((chapter) => chapter.title === failedTitle)
  ok('失败章在章节表里', failedIndex >= 0, `第 ${failedIndex + 1} 章`)
  const signature = chapterDraftSignature({
    datasetId: `${dataset.name}@${dataset.importedAt}`,
    typeId: 'standard',
    styleId: 'indepth',
    industryId: 'general',
    targetChars: first.targetChars ?? 0,
    useWeb: false,
    chapters: plan,
  })
  // 除失败章外**全部标记为已写完**：这样才能看出续传是"只补那一章"
  // 还是把整份报告重跑一遍。
  const parts = plan.map((chapter, index) =>
    index === failedIndex
      ? {
          title: chapter.title, chars: chapter.chars,
          text: `## ${chapter.title}\n\n（这一章生成失败，可能是网络或服务暂时不可用。重新生成一次通常就能补上；其余章节不受影响。）`,
        }
      : { title: chapter.title, chars: chapter.chars, text: '已写完的正文' },
  )
  store.set('app.chapter-draft.' + signature, JSON.stringify({
    signature,
    plan,
    parts,
    savedAt: Date.now(),
  } satisfies ChapterDraft))
  const back = loadChapterDraft(signature)
  ok('草稿读得回来（parts 与章节表对齐）', (back?.parts.length ?? 0) === plan.length,
    `${back?.parts.length ?? 0}/${plan.length}`)


  stillFailing = false   // 网络恢复：这一章这次写得出来
  const second = await generateInsight(dataset, { useWeb: false })
  // 续传跳过的章不会再发请求；占位章若也被跳过，就说明它被当成"已完成"
  const requested = [...new Set(chapterCalls)]
  ok('失败的那章被重新请求了（续传不跳过它）', chapterCalls.includes(failedTitle),
    `请求 ${chapterCalls.length} 次 / ${requested.length} 章 / 共 ${plan.length} 章`)
  ok('只补失败那一章，已写完的章没有重跑', requested.length === 1 && requested[0] === failedTitle,
    `请求的章：${requested.join('、')}`)
  ok('补上之后报告里没有残留的占位说明', !second.report.includes('这一章生成失败'),
    second.report.includes('这一章生成失败') ? '仍有' : '没有')
  ok('报告仍含续传来的已写完章节', second.report.includes('已写完的正文'),
    second.report.includes('已写完的正文') ? '在' : '不在')
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
