#!/usr/bin/env node
/* prepare-context-pin.mjs —— 离线重建 DataInsight 的 str-agent pin。
 *
 * v4：以 str-agent master c839043（1.4.2）为基线，按顺序叠加十三枚 DataInsight 补丁：
 *   ① 稳定异常扫描公共接口（2026-12-11）；
 *   ② 报告证据简报 + 文本复核/总结硬化（2026-12-13，含 ReportEvidenceBrief.kt 新文件）；
 *   ③ 质量门禁校准：派生数字算式、写体精度半差与引号字段启发（2026-12-13）；
 *   ④ 报告断点续传与抖动韧性（2026-12-17）：综述草稿/要点缓存落盘、传输异常保留断点续跑、runKey 含正文；
 *   ⑤ 要点 map 增量落盘 + 传输 IOException 立即上抛（2026-12-17）：长文批次未收敛也能按块续跑；
 *   ⑥ 要点 map 传输失败 fail-fast 扇出（2026-12-17）：IOException 立即取消排队块并上抛，不等整批；
 *   ⑦ 取消只认 cancelSignal（2026-12-17）：模型自抛 GenerationCancelled 在未取消时按块失败处理；
 *   ⑧ 综述分章有界并发 2（2026-12-17）：章节撰写走 Parallel.mapLimited(concurrency=2)，草稿落盘加锁、进度回调保序。
 *   ⑨ 质量残差修复（2026-12-23）：简报覆盖扩面（非主/次指标分组聚合）+ 关系归属三处误报；
 *   ⑩ 分节聚合阈值 12→24（2026-12-24）：内容要点节从 10 节收到 ~4 节（少 6 次调用、每次不再重付 3.6K 字符 system）；
 *   ⑪ 第二刀（2026-12-24）：阈值 24→36 + 合并「关键事实与数字」「结论与疑点」为一节 + 语义审查跳过开关。
 *   ⑫ 分章标题规范化（2026-12-25）：各节统一 `## <title>` 开头并清理 `### ## 未答问题` 等重复井号残渣；正常输出逐字不变。
 *   ⑬ 本地简略快路径（2027-01-01，Q-2）：analysis.localBrief=1 时综述目标收口到宿主一页纸 400 字并走单发；map 走精简提示（≤4 要点/独立 textpoints.brief. 缓存命名空间）。
 * 上下文契约已被上游合入，不再重复；工具链保持上游当前版本，由 DataInsight 根 Gradle 组合构建。
 * 输入：冻结上游 c839043 的本地副本（默认 android/build/upstream-base-c839043）。
 * 输出：android/build/upstream-pin-context-v4，HEAD 必须逐字等于 a96e279…。
 * 不联网、不碰外部上游仓；补丁与提交元信息都在本仓，clean checkout 可复现。
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const BASE = 'c8390437065d85843447d034d56d1e8d5133bd77'
const PIN = 'a96e2794d53245d9a1dacd3de4d8057bfb617ddf'
const PATCHES = [
  path.join(ROOT, 'android/patches/str-agent-public-anomaly-api.patch'),
  path.join(ROOT, 'android/patches/str-agent-report-evidence-brief.patch'),
  path.join(ROOT, 'android/patches/str-agent-report-verify-calibration.patch'),
  path.join(ROOT, 'android/patches/str-agent-checkpoint-resilience.patch'),
  path.join(ROOT, 'android/patches/str-agent-incremental-map-cache.patch'),
  path.join(ROOT, 'android/patches/str-agent-map-failfast.patch'),
  path.join(ROOT, 'android/patches/str-agent-cancel-semantics.patch'),
  path.join(ROOT, 'android/patches/str-agent-review-parallel-chapters.patch'),
  path.join(ROOT, 'android/patches/str-agent-quality-residual-fix.patch'),
  path.join(ROOT, 'android/patches/str-agent-section-batching.patch'),
  path.join(ROOT, 'android/patches/str-agent-deep-opt2.patch'),
  path.join(ROOT, 'android/patches/str-agent-heading-normalize.patch'),
  path.join(ROOT, 'android/patches/str-agent-local-brief-fastpath.patch'),
]
const arg = (name, fallback) => {
  const i = process.argv.indexOf(name)
  return i >= 0 && process.argv[i + 1] ? path.resolve(process.argv[i + 1]) : fallback
}
const source = arg('--source', path.join(ROOT, 'android/build/upstream-base-c839043'))
const dest = arg('--dest', path.join(ROOT, 'android/build/upstream-pin-context-v4'))

function git(cwd, args, env = {}) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...env } })
  if (r.status !== 0) throw new Error(`${args.join(' ')} 失败：${String(r.stderr || r.stdout || r.error || '')}`)
  return String(r.stdout || '').trim()
}

function head(repo) { return git(repo, ['rev-parse', 'HEAD']) }
function clean(repo) { return git(repo, ['status', '--porcelain']) === '' }

for (const patch of PATCHES) {
  if (!fs.existsSync(patch)) throw new Error(`补丁不在：${patch}`)
}
if (!fs.existsSync(source)) throw new Error(`上游基线副本不在：${source}（先用 cde7d938 准备本地副本）`)
if (head(source) !== BASE) throw new Error(`上游基线 HEAD 不是 ${BASE}：${head(source)}`)
if (!clean(source)) throw new Error('上游基线副本不是干净树，拒绝叠补丁')

if (fs.existsSync(dest)) {
  if (head(dest) === PIN && clean(dest)) {
    console.log(`CONTEXT_PIN_READY=${PIN}`)
    process.exit(0)
  }
  throw new Error(`目标已存在但不是预期干净 pin：${dest}（HEAD=${head(dest)}）`)
}

let created = false
try {
  git(ROOT, ['clone', '--local', '--no-hardlinks', source, dest])
  created = true
  for (const patch of PATCHES) {
    git(dest, ['am', '--committer-date-is-author-date', patch], {
      GIT_COMMITTER_NAME: 'shudu-migration',
      GIT_COMMITTER_EMAIL: 'shudu-migration@local',
    })
  }
  if (head(dest) !== PIN) throw new Error(`重建 SHA 不一致：期望 ${PIN}，实得 ${head(dest)}`)
  if (!clean(dest)) throw new Error('重建后工作树不干净')
  console.log(`CONTEXT_PIN_READY=${PIN}`)
} catch (e) {
  if (created) fs.rmSync(dest, { recursive: true, force: true })
  console.error(`CONTEXT_PIN_FAILED=${e.message}`)
  process.exit(1)
}
