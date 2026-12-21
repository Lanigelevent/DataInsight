/* 分章草稿的存储卫生：键前缀、孤儿清理、与数据集生命周期的联动。
 *
 * chapter-draft.ts 原先写死 `shudu.chapter-draft.` 前缀、绕过 storage 模块，
 * 于是「清除本机数据」扫不到它——用户点完"已清除"，盘上还留着中断生成的草稿
 * （实测每份 159KB，且用户改几次偏好就攒一批）。
 *
 * 这里固化四件事：
 *   ① 草稿走 storage 模块（`app.chapter-draft.`），与工程其它数据同一前缀
 *   ② 删数据集时按 datasetId 扫掉它的草稿
 *   ③ 「清除本机数据」清掉全部草稿，**含旧版 `shudu.` 前缀**
 *   ④ 续传本身没被改坏：签名 / 逐章读写 / 写完即清都照旧 */
import {
  chapterDraftSignature,
  saveChapterDraft,
  loadChapterDraft,
  clearChapterDraft,
  clearChapterDraftsForDataset,
  clearAllChapterDrafts,
  type ChapterDraft,
} from '@/shared/lib/chapter-draft.ts'
import {
  saveDataset,
  deleteDataset,
  clearDataset,
} from '@/shared/lib/dataset.ts'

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

const sig = (datasetId: string, extra = ''): string =>
  chapterDraftSignature({
    datasetId,
    typeId: 'standard',
    styleId: 'indepth',
    industryId: 'general',
    targetChars: 120_000,
    useWeb: false,
    chapters: [{ title: `第1章${extra}`, chars: 5000 }, { title: '第2章', chars: 5000 }],
  })

const draftOf = (signature: string, text = '正文'): ChapterDraft => ({
  signature,
  plan: [{ title: '第1章', chars: 5000 }, { title: '第2章', chars: 5000 }],
  parts: [{ title: '第1章', chars: 4, text }, null],
  savedAt: Date.now(),
})

const has = (key: string) => store.has(key)

say('== ① 草稿走 storage 模块（键前缀统一）==')
{
  store.clear()
  const signature = sig('ds-1')
  saveChapterDraft(draftOf(signature))
  ok('落在 app.chapter-draft.* 下', has('app.chapter-draft.' + signature),
    [...store.keys()].join(','))
  ok('不再写 shudu.chapter-draft.*（旧前缀）',
    ![...store.keys()].some((key) => key.startsWith('shudu.')), '')
  const back = loadChapterDraft(signature)
  ok('读得回来', back?.parts[0]?.text === '正文', back?.parts[0]?.text ?? 'undefined')
  ok('没写完的章仍是 null', back?.parts[1] === null, String(back?.parts[1]))
}

say('\n== ② 删数据集时扫掉它的草稿 ==')
{
  store.clear()
  const mine = sig('ds-mine')
  const other = sig('ds-other')
  saveChapterDraft(draftOf(mine))
  saveChapterDraft(draftOf(other))
  ok('两份草稿都在', has('app.chapter-draft.' + mine) && has('app.chapter-draft.' + other), '')
  // **本体存取是异步的**（搬到 IndexedDB 了，见 idb.ts）——不 await 的话
  // 断言会在删除完成之前跑，测的是"还没删"而不是"删干净了"
  await saveDataset({
    id: 'ds-mine', name: 'mine.csv', importedAt: 1, categoryId: '',
    columns: ['a'], rows: [['1']], columnTypes: ['number'], delimiter: ',', truncated: false,
  })
  await deleteDataset('ds-mine')
  ok('自己的草稿被扫掉', !has('app.chapter-draft.' + mine), '')
  ok('别人的草稿没被误删', has('app.chapter-draft.' + other), '')
}

say('\n== ③ 「清除本机数据」清掉全部草稿（含旧前缀）==')
{
  store.clear()
  const a = sig('ds-a')
  const b = sig('ds-b')
  saveChapterDraft(draftOf(a))
  saveChapterDraft(draftOf(b))
  // 旧版遗留：绕过 storage 模块写的前缀
  store.set('shudu.chapter-draft.legacy-signature', JSON.stringify(draftOf('legacy-signature')))
  ok('三份草稿都在', store.size === 3, `${store.size} 份`)

  clearDataset()
  const left = [...store.keys()].filter((key) => key.includes('chapter-draft'))
  ok('一份不剩', left.length === 0, left.join(','))
}

say('\n== ④ 续传本身没被改坏 ==')
{
  store.clear()
  const signature = sig('ds-resume', 'v2')
  saveChapterDraft(draftOf(signature, '第一章正文'))
  // 签名不符 → 当没有（坏草稿比没草稿危险）
  ok('签名不符读不到', loadChapterDraft('别的签名') === null, '')
  // 章节数与 parts 不符 → 当没有
  store.set('app.chapter-draft.' + signature, JSON.stringify({
    signature, plan: [{ title: 'x', chars: 1 }], parts: [null, null], savedAt: 1,
  }))
  ok('章节数不符读不到', loadChapterDraft(signature) === null, '')
  // JSON 坏 → 当没有，不抛
  store.set('app.chapter-draft.' + signature, '{ 坏 JSON')
  let threw = false
  try { loadChapterDraft(signature) } catch { threw = true }
  ok('坏 JSON 不抛，返回 null', !threw && loadChapterDraft(signature) === null, '')
  // 写完即清（generateInsight 收尾那一步）
  saveChapterDraft(draftOf(signature))
  clearChapterDraft(signature)
  ok('clearChapterDraft 照旧生效', !has('app.chapter-draft.' + signature), '')
}

say('\n== ⑤ clearAllChapterDrafts 直接调也安全 ==')
{
  store.clear()
  saveChapterDraft(draftOf(sig('ds-x')))
  store.set('shudu.chapter-draft.old', 'x')
  const removed = clearAllChapterDrafts()
  ok('返回删掉的条数', removed === 2, `${removed} 条`)
  ok('盘上干净', store.size === 0, `${store.size} 条`)
  // 空盘上再调一次不抛
  let threw = false
  try { clearAllChapterDrafts() } catch { threw = true }
  ok('空盘上调用不抛', !threw, '')
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
