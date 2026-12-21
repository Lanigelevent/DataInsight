#!/usr/bin/env node
/* =============================================================================
 * 把工程导出成**可复制粘贴的文本**（配合 scripts/import-sources.mjs 还原）
 *
 * 为什么需要它：平台的开发环境没法直接下载整个工程。而人工复制 100 多个文件
 * 既容易漏，也没法保证逐字一致。所以这里把源码打成少量 Markdown 分卷——
 * 每个文件是一段带语言标记的代码块，读者可以在任何地方粘贴回来，再用
 * import-sources.mjs 一次性还原成目录结构。
 *
 * 导出什么 / 不导出什么：
 *   导出  package.json / 配置 / scripts / src / tests/suites / tests/say.ts / tests/run.sh
 *   不导出 node_modules / dist / .git / .test-build / attachments
 *   不导出 .env.local（含后端凭据）
 *   不导出 capsule/signing/*.p12（私钥）
 *   不导出 tests/sample（16 MB 公开数据集）与 tests/baseline（可由 dump 重新生成）
 *         —— 见导出产物里的 README，那两份有各自的重新获取方式
 *
 * 用法：
 *   node scripts/export-sources.mjs            # 产出到 export/
 *   node scripts/export-sources.mjs --max-kb 400   # 每卷上限（默认 400 KB）
 * ========================================================================== */

import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, existsSync } from 'node:fs'
import { join, relative, extname } from 'node:path'

const ROOT = process.cwd()
const OUT = join(ROOT, 'export')

/** 每卷的目标上限。留余量是因为聊天窗口 / 编辑器的粘贴上限通常比"看起来"更小 */
const argMax = process.argv.indexOf('--max-kb')
const MAX_BYTES = (argMax > 0 ? Number(process.argv[argMax + 1]) : 400) * 1024

/** 逐字导出的文件。顺序即分卷顺序（配置在前，业务在后） */
const INCLUDE = [
  'package.json',
  'tsconfig.json',
  'vite.config.ts',
  'vite.shared.ts',
  'tailwind.config.js',
  'postcss.config.js',
  'index.html',
  'capability.json',
  'capsule/manifest.json',
  'capsule/icon/ic_launcher_background.xml',
  'capsule/icon/ic_launcher_foreground.xml',
  'capsule/signing/capsule.properties',
]

/** 整个目录都导出（按扩展名过滤） */
const INCLUDE_DIRS = ['scripts', 'src', 'tests/suites', 'tests/say.ts', 'tests/run.sh']

const TEXT_EXT = new Set(['.ts', '.tsx', '.js', '.mjs', '.jsx', '.css', '.json', '.md', '.sh', '.html', '.xml', '.yaml', '.yml', '.properties', '.txt'])

/** 明确排除：私钥、凭据、体积巨大的二进制 */
const EXCLUDE = [
  /\.p12$/, /\.jks$/, /\.keystore$/,
  /^\.env/, /^attachments\//, /^node_modules\//, /^dist\//, /^\.git\//, /^\.test-build\//, /^export\//,
]

const langOf = (path) => {
  switch (extname(path)) {
    case '.ts': case '.tsx': return 'ts'
    case '.js': case '.mjs': case '.jsx': return 'js'
    case '.css': return 'css'
    case '.json': return 'json'
    case '.md': return 'md'
    case '.sh': return 'bash'
    case '.html': return 'html'
    case '.xml': return 'xml'
    case '.yml': case '.yaml': return 'yaml'
    default: return 'text'
  }
}

const isExcluded = (rel) => EXCLUDE.some((pattern) => pattern.test(rel))

function walk(rel) {
  const abs = join(ROOT, rel)
  if (!existsSync(abs)) return []
  if (isExcluded(rel)) return []
  const stat = statSync(abs)
  if (stat.isFile()) {
    return TEXT_EXT.has(extname(rel)) ? [rel] : []
  }
  const out = []
  for (const name of readdirSync(abs)) {
    if (name === 'node_modules' || name === '.git') continue
    out.push(...walk(join(rel, name)))
  }
  return out
}

/** 代码块里出现 ``` 会提前闭合围栏——改用更长的围栏 */
function fenceFor(content) {
  const longest = Math.max(0, ...[...content.matchAll(/`+/g)].map((m) => m[0].length))
  return '`'.repeat(Math.max(3, longest + 1))
}

function renderSection(rel) {
  const content = readFileSync(join(ROOT, rel), 'utf8')
  const fence = fenceFor(content)
  return [
    `### \`${rel}\``,
    '',
    `${fence}${langOf(rel)}`,
    content.replace(/\n$/, ''),
    fence,
    '',
  ].join('\n')
}

// ---------- 收集 ----------

const files = new Set()
for (const rel of INCLUDE) if (existsSync(join(ROOT, rel))) files.add(rel)
for (const rel of INCLUDE_DIRS) for (const f of walk(rel)) files.add(f)

const ordered = [...files].sort()
const totalBytes = ordered.reduce((sum, rel) => sum + statSync(join(ROOT, rel)).size, 0)

// ---------- 分卷 ----------

mkdirSync(OUT, { recursive: true })

const volumes = []
let current = { name: '', body: [], bytes: 0 }

const flush = () => {
  if (current.body.length === 0) return
  volumes.push(current)
  current = { name: '', body: [], bytes: 0 }
}

for (const rel of ordered) {
  const section = renderSection(rel)
  const size = Buffer.byteLength(section)
  // 单文件就该独占一卷时（超过上限的一半），先 flush 再放
  if (current.bytes > 0 && current.bytes + size > MAX_BYTES) flush()
  current.body.push(section)
  current.bytes += size
}
flush()

const written = []
volumes.forEach((vol, index) => {
  const file = join(OUT, `part-${String(index + 1).padStart(2, '0')}.md`)
  const header = [
    `# 源码导出 · 第 ${index + 1} / ${volumes.length} 卷`,
    '',
    '> 由 `scripts/export-sources.mjs` 生成。**逐字导出，未做任何改写。**',
    '> 还原：把所有卷放进同一目录，运行 `node scripts/import-sources.mjs <该目录>`。',
    '',
  ].join('\n')
  writeFileSync(file, `${header}${vol.body.join('\n')}`)
  written.push({ file, bytes: vol.bytes, files: vol.body.length })
})

// ---------- 清单 ----------

const manifest = [
  '# 导出清单',
  '',
  `- 文件数：**${ordered.length}**`,
  `- 合计：**${(totalBytes / 1024).toFixed(1)} KB**`,
  `- 分卷：**${volumes.length}** 个（每卷上限 ${MAX_BYTES / 1024} KB）`,
  '',
  '## 分卷',
  '',
  ...written.map((w, i) => `- \`${relative(ROOT, w.file)}\` — ${w.files} 个文件，${(w.bytes / 1024).toFixed(0)} KB`),
  '',
  '## 文件清单',
  '',
  ...ordered.map((rel) => `- \`${rel}\` (${statSync(join(ROOT, rel)).size} B)`),
  '',
  '## 没有导出的东西，以及怎么补回来',
  '',
  '### 1. `tests/sample/`（58 个文件，约 17 MB）',
  '',
  '- **43 个真实数据集**：都是公开数据（superstore / iris / tips / titanic / penguins …），',
  '  从原始来源重新下载，文件名保持一致即可。',
  '- **11 个手写边界样本**（`bom_crlf` / `percent` / `scientific` / `boolean` / `mixed_dates` /',
  '  `high_cardinality` / `chinese_biz` / `shuffled` / `dup_headers` / `negatives` / `cross_small`）：',
  '  内容小且是构造出来的，按下面的用途重建：',
  '',
  '  | 样本 | 造它的目的 |',
  '  | --- | --- |',
  '  | `bom_crlf` | UTF-8 BOM + CRLF 换行（Windows 用户最常见的两种脏格式） |',
  '  | `percent` | 百分数列（85% / 120.5%），触发 `parseNumber` 的 % 剥离 |',
  '  | `scientific` | 科学计数法（1.5e3 / 2.3E-4） |',
  '  | `boolean` | 是/否布尔列 |',
  '  | `mixed_dates` | 同一列三种日期写法（2024-01-05 / 2024\\/1\\/6 / 01/07/2024） |',
  '  | `high_cardinality` | 60 个唯一值，超过 `pickDefaultColumns` 的 min(50, rows) 上限 |',
  '  | `chinese_biz` | 24 个月 × 4 区域 × 2 渠道，能进全部五个分析模块 |',
  '  | `shuffled` | `superstore.csv` 前 60 行打乱（测聚合与行序无关） |',
  '  | `dup_headers` | 两列同名 |',
  '  | `negatives` | 负值与零（极值定位的 min、行均都可能为负） |',
  '  | `cross_small` | 240 行 6 区域 × 4 渠道（专门验证交叉格折价） |',
  '',
  '  `shuffled` 是从 `superstore.csv` 派生的——**先有 superstore 再重建它**。',
  '  其余十个与数据集无关，按表格内容重写即可（列名要一致，套件按列名断言）。',
  '',
  '### 2. `tests/baseline/`（3 份契约基线，约 1.4 MB）',
  '',
  '**全部可以由代码重新生成**，不要手写：',
  '',
  '```bash',
  '# 先打包三个 contract 套件（见 tests/run.sh 里的 esbuild 命令），然后：',
  'node .test-build/contract.cjs dump          # → tests/baseline/label-baseline.json',
  'node .test-build/brief-contract.cjs dump    # → tests/baseline/brief-baseline.json',
  'node .test-build/analysis-contract.cjs dump # → tests/baseline/analysis-baseline.json',
  '```',
  '',
  '⚠️ 基线是**在正确行为下**拍的快照。如果你的代码与原始工程有差异，dump 出来的',
  '基线也会不同——那时套件会变绿，但绿的是"你的行为"，不是"原工程的行为"。',
  '',
  '### 3. `tests/reports/`（3 批真实报告）',
  '',
  '是 AI 生成的完整报告原文（关于 superstore 数据集）。用于校验器与 Markdown 渲染的',
  '端到端测试。**没有它时，`census` 与 `markdown-toc` 的部分断言会跳过或失败**——',
  '可以用任意 3 份你自己写的长报告替代，只要含同名章节（触发锚点去重）。',
  '',
  '### 4. `.env.local`',
  '',
  '平台注入的后端连接信息（`VITE_SUPABASE_ANON_KEY` / `VITE_PROJECT_ID` 等）。',
  '**本工程 `capability.json` 全 false，没有接入后端**，所以本地开发不需要它。',
  '真要接后端时由平台重新注入，不要手抄。',
  '',
  '### 5. `capsule/signing/capsule.p12`',
  '',
  '签名私钥，**刻意不导出**。打 APK 时用 `npm run signing:debug` 重新生成调试证书，',
  '或用你自己的正式证书替换。',
  '',
].join('\n')

writeFileSync(join(OUT, 'README.md'), manifest)

const log = (line = '') => process.stdout.write(`${line}\n`)
log(`已导出 ${ordered.length} 个文件，${(totalBytes / 1024).toFixed(1)} KB`)
log(`分 ${volumes.length} 卷，写入 export/`)
for (const w of written) log(`  ${relative(ROOT, w.file)}  ${w.files} 文件 / ${(w.bytes / 1024).toFixed(0)} KB`)
log('')
log('还原：把所有 part-*.md 放进同一目录，运行 node scripts/import-sources.mjs <该目录>')
