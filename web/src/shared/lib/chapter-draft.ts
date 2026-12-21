/* =============================================================================
 * 分章草稿：长报告生成过程中的断点续传。
 *
 * 为什么必须有：分章把一次生成拆成最多 32 次调用，墙钟时间是分钟级。
 * 中途断网、切后台、页面被回收，**已写完的章全部作废**——用户等了几分钟
 * 什么都拿不到，而且重来一遍还是几分钟。这与"报告长短"无关，是可用性硬伤。
 *
 * 三条设计约束：
 *
 * ① **签名失效，不靠时间**。偏好（行业 / 类型 / 风格）、目标篇幅、章节表
 *    任何一项变了，草稿立即失效。用时间戳判"过期"是错的——同一份数据
 *    隔一天再生成，旧草稿该接着用还是该丢取决于内容变没变，不是过了多久。
 *
 * ② **逐章落盘，不是整份落盘**。整份要在全部章写完才存一次，那样第 31 章
 *    断了还是全丢。逐章存的代价是 32 次 localStorage 写，可忽略。
 *
 * ③ **只存正文，不存 prompt**。prompt 由 brief + 章节表现算，存了反而会
 *    与代码改动脱节（改了 prompt 却用旧 prompt 的产出）。签名里带章节表
 *    就够挡掉"章节表变了但草稿还在"这一种不一致。
 *
 * ④ **孤儿必须有人收**。中断的生成留下草稿是设计意图（续传），但用户中断后
 *    改偏好、删数据集、重新导入，签名就变了——旧草稿从此没人认领，实测每份
 *    159KB。所以删数据集要按 datasetId 扫掉它的草稿，「清除本机数据」要扫掉
 *    全部；否则清完设置页显示"已清除"，草稿还在盘上。
 * ========================================================================== */

import { storage } from './storage'

/** 键前缀（storage 会再加 `app.`）。旧版写死 `shudu.chapter-draft.`，
 *  绕过 storage 模块——「清除本机数据」因此扫不到它，这里一并收尸。 */
const KEY_PREFIX = 'chapter-draft.'
const LEGACY_PREFIX = 'shudu.chapter-draft.'
/** storage 加了 `app.` 之后的完整前缀（removeByPrefix 要匹配完整键名） */
const FULL_PREFIX = 'app.' + KEY_PREFIX

/** 单章已写完的正文 */
export interface ChapterDraftPart {
  title: string
  chars: number
  text: string
}

export interface ChapterDraft {
  /** 签名：任何一项偏好 / 目标 / 章节变化都让它失效 */
  signature: string
  /** 完整章节表（用于校验草稿与当前计划是同一份） */
  plan: { title: string; chars: number }[]
  /** 按下标存；没写完的章是 null */
  parts: (ChapterDraftPart | null)[]
  savedAt: number
}

/**
 * 草稿签名。把"什么变了算失效"显式列出来——
 * 漏一项的后果是用户改完偏好，拿到的还是旧偏好的半成品。
 */
export function chapterDraftSignature(args: {
  datasetId: string
  typeId: string
  styleId: string
  industryId: string
  targetChars: number
  chapters: { title: string; chars: number }[]
  useWeb: boolean
}): string {
  const plan = args.chapters.map((chapter) => `${chapter.title}@${chapter.chars}`).join('|')
  return [
    args.datasetId,
    args.typeId,
    args.styleId,
    args.industryId,
    args.targetChars,
    args.useWeb ? 'web' : 'local',
    plan,
  ].join('§')
}

/** 读草稿。签名不符、JSON 坏、章节数不符一律当没有——坏草稿比没草稿危险 */
export function loadChapterDraft(signature: string): ChapterDraft | null {
  const draft = storage.get<ChapterDraft | null>(KEY_PREFIX + signature, null)
  if (draft === null) return null
  if (draft.signature !== signature) return null
  if (!Array.isArray(draft.parts) || !Array.isArray(draft.plan)) return null
  if (draft.plan.length !== draft.parts.length) return null
  return draft
}

/** 存草稿。容量超限 / 被禁用时静默失败——续传是优化，不是功能前提 */
export function saveChapterDraft(draft: ChapterDraft): void {
  storage.set(KEY_PREFIX + draft.signature, draft)
}

export function clearChapterDraft(signature: string): void {
  storage.remove(KEY_PREFIX + signature)
}

/**
 * 删掉某个数据集的全部草稿（数据集被删时调）。
 *
 * 签名第一段就是 datasetId，所以按 `app.chapter-draft.<datasetId>§` 前缀扫。
 * 不清的后果：用户删掉一份 2MB 的数据集，盘上还留着它中断生成的 159KB 草稿，
 * 而且「清除本机数据」之外没有任何路径能碰到它。
 */
export function clearChapterDraftsForDataset(datasetId: string): void {
  if (datasetId === '') return
  storage.removeByPrefix(FULL_PREFIX + datasetId + '§')
}

/**
 * 删掉全部草稿（设置页「清除本机数据」用）。
 *
 * 连旧版前缀一起扫：老草稿写的是 `shudu.chapter-draft.`，不扫就永远留着。
 */
export function clearAllChapterDrafts(): number {
  return storage.removeByPrefix(FULL_PREFIX) + storage.removeByPrefix(LEGACY_PREFIX)
}
