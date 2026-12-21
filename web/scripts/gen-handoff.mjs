#!/usr/bin/env node
/* =============================================================================
 * 生成「一键复制」的交接包：单个 Markdown，含提示词 + 全部源码的压缩数据
 *
 * 为什么要单文件：平台的下载功能不可用，读者只能在 IDE 里打开文件、全选复制。
 * 15 个分片要复制 15 次；合并成一个只需复制一次。
 *
 * 文件结构：
 *   第 1 部分  给接手 AI 的提示词（可直接整段粘给 AI）
 *   第 2 部分  全部源码的 xz base64（每行 76 字符，标准 MIME 格式，
 *              避免超长单行把编辑器卡住，也让复制不易被截断）
 *
 * 依赖：系统的 `tar` 与 `xz`。没有 xz 时自动回退 gzip（体积大约 +40%）。
 *
 * 用法：
 *   node scripts/gen-handoff.mjs                  # → handoff/SHUDU-ALL-IN-ONE.md
 *   node scripts/gen-handoff.mjs --prompt <file>  # 用指定的提示词文件（默认 docs/handoff-prompt.md）
 *   node scripts/gen-handoff.mjs --gzip           # 强制用 gzip
 * ========================================================================== */

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { createHash } from 'node:crypto'

const ROOT = process.cwd()
// **输出到工程根目录，且不进 .gitignore**。
// 曾经的教训：产物放在 `handoff/`（gitignore 掉）时，IDE 的文件树与搜索
// 会按 gitignore 隐藏它——读者根本找不到文件，交付等于没做。
// 根目录 + 不被忽略 = 一定能看到。取走后请自行删除。
const OUT_DIR = ROOT
const OUT_FILE = join(OUT_DIR, 'SHUDU-HANDOFF.md')
const log = (line = '') => process.stdout.write(`${line}\n`)

// ---------- 哪些文件进包 ----------

/** 逐字收录的顶层文件 */
const INCLUDE = [
  'package.json', 'tsconfig.json', 'vite.config.ts', 'vite.shared.ts',
  'tailwind.config.js', 'postcss.config.js', 'index.html', 'capability.json',
  'capsule/manifest.json',
  'capsule/icon/ic_launcher_background.xml',
  'capsule/icon/ic_launcher_foreground.xml',
  'capsule/signing/capsule.properties',
]

/** 整个目录收录 */
const INCLUDE_DIRS = ['scripts', 'src', 'tests/suites', 'tests/say.ts', 'tests/run.sh']

const TEXT_EXT = new Set([
  '.ts', '.tsx', '.js', '.mjs', '.jsx', '.css', '.json', '.md', '.sh',
  '.html', '.xml', '.yaml', '.yml', '.properties', '.txt',
])

/** 明确排除：私钥、凭据、体积巨大的数据与产物 */
const EXCLUDE = [
  /\.p12$/, /\.jks$/, /\.keystore$/,
  /^\.env/, /^attachments\//, /^node_modules\//, /^dist\//, /^\.git\//,
  /^\.test-build\//, /^export\//, /^handoff\//,
  // 产物自身：避免"把交接包再打进交接包"这种递归
  /^SHUDU-HANDOFF\.md$/,
]

const excluded = (rel) => EXCLUDE.some((pattern) => pattern.test(rel))

function walk(rel) {
  const abs = join(ROOT, rel)
  if (!existsSync(abs) || excluded(rel)) return []
  if (statSync(abs).isFile()) return TEXT_EXT.has(rel.slice(rel.lastIndexOf('.'))) ? [rel] : []
  const out = []
  for (const name of readdirSync(abs)) {
    if (name === 'node_modules' || name === '.git') continue
    out.push(...walk(join(rel, name)))
  }
  return out
}

// ---------- 参数 ----------

const argv = process.argv.slice(2)
const promptArg = argv.indexOf('--prompt')
// 提示词是**源文件**，进仓库（docs/）；交接包是**产物**，进 handoff/（gitignore）。
// 分开放的理由：提示词要能随工程演进一起改、一起 review；交接包按需重新生成。
const promptFile = promptArg >= 0 ? argv[promptArg + 1] : join(ROOT, 'docs', 'handoff-prompt.md')
const forceGzip = argv.includes('--gzip')

if (!existsSync(promptFile)) {
  process.stderr.write(
    `✗ 找不到提示词文件：${relative(ROOT, promptFile)}\n` +
    '  这是交接包第 1 部分的内容源。先把它写好再生成。\n',
  )
  process.exit(1)
}

// ---------- 收集文件 ----------

const files = new Set()
for (const rel of INCLUDE) if (existsSync(join(ROOT, rel))) files.add(rel)
for (const rel of INCLUDE_DIRS) for (const f of walk(rel)) files.add(f)
const ordered = [...files].sort()

if (ordered.length === 0) {
  process.stderr.write('✗ 没有收集到任何文件（工作目录不对？）\n')
  process.exit(1)
}

// ---------- 打包 ----------

const stage = mkdtempSync(join(tmpdir(), 'handoff-'))
try {
  for (const rel of ordered) {
    const target = join(stage, rel)
    mkdirSync(join(target, '..'), { recursive: true })
    writeFileSync(target, readFileSync(join(ROOT, rel)))
  }

  const tarFile = join(stage, '..', `handoff-${process.pid}.tar`)
  // --owner/--group/--mtime 让包内容可复现：同样的源码压出同样的字节
  execFileSync('tar', ['-cf', tarFile, '--owner=0', '--group=0', '--mtime=2026-01-01', '-C', stage, '.'], {
    stdio: ['ignore', 'ignore', 'pipe'],
  })

  let packed
  let codec = 'xz'
  if (!forceGzip) {
    try {
      packed = execFileSync('xz', ['-9', '-T0', '-c', tarFile], { maxBuffer: 1 << 30 })
    } catch {
      codec = 'gzip'
    }
  }
  if (packed === undefined) {
    codec = 'gzip'
    packed = execFileSync('gzip', ['-9', '-c', tarFile], { maxBuffer: 1 << 30 })
  }

  const digest = createHash('sha256').update(packed).digest('hex')
  const b64 = packed.toString('base64').replace(/(.{76})/g, '$1\n').trimEnd()

  const prompt = readFileSync(promptFile, 'utf8')
  const extractHint = codec === 'xz' ? 'tar -xJf' : 'tar -xzf'
  const suffix = codec === 'xz' ? 'tar.xz' : 'tar.gz'
  const unpackHint = codec === 'xz'
    ? '（Windows 10 1803+ 自带的 tar 是 bsdtar，支持 xz）'
    : '（本包是 gzip 格式：系统里没有 xz，已自动回退）'

  const header = `# 数读 · 完整交接包

> 一个文件，两样东西：**给接手 AI 的提示词**（第 1 部分）与**全部源码的压缩数据**（第 2 部分）。
> 按需复制——只想让 AI 接手就复制第 1 部分；只想还原工程就复制第 2 部分。

## 你可以做哪件事

| 场景 | 需要复制 | 怎么用 |
| --- | --- | --- |
| 把工程搬到本地 | **第 2 部分**的全部 base64 | 按下面「本地还原」解码 |
| 让 AI 接手开发 | **第 1 部分**（\`PROMPT START\` 到 \`PROMPT END\` 之间） | 整段粘给 AI，再告诉它源码放在哪 |
| 两个都要 | 整个文件 | 先按第 2 部分还原，再把第 1 部分给 AI |

## 本地还原（复制第 2 部分之后）

\`\`\`bash
# 1. 把第 2 部分的 base64 存成 sources.b64（去掉首尾的标记行）
# 2. 解码 + 解压
base64 -d sources.b64 > sources.${suffix}
${extractHint} sources.${suffix} -C ./shudu

# 3. 装依赖并验证
cd shudu
npm install
npm run typecheck     # 必须 0 错误
npm run dev           # http://127.0.0.1:5173
\`\`\`

**校验**（强烈建议，用来确认复制没丢字符）：

\`\`\`bash
sha256sum sources.${suffix}
# 期望：${digest}
\`\`\`

不是这个值就说明复制过程中丢了内容——重新复制，不要硬着头皮往下走。

${unpackHint}

**Windows（PowerShell）**：

\`\`\`powershell
# 把 base64 存成 sources.b64 后
$b64 = Get-Content sources.b64 -Raw
[IO.File]::WriteAllBytes("$PWD\\sources.${suffix}", [Convert]::FromBase64String(($b64 -replace '\\s','')))
tar -xf sources.${suffix}
\`\`\`

## 包里有什么

**${ordered.length} 个文件**：\`package.json\`、6 个配置文件、\`index.html\`、\`scripts/\`、
\`src/\`、\`tests/suites/\` + \`tests/run.sh\` + \`tests/say.ts\`、
\`capsule/\`（manifest + 图标 + 签名配置，**不含 .p12 私钥**）。

## 包里没有什么

| 缺 | 影响 | 补法 |
| --- | --- | --- |
| \`tests/sample/\`（17 MB 公开数据集） | \`npm test\` 会失败 | 43 个公开数据集重新下载；11 个构造样本按 \`scripts/export-sources.mjs\` 末尾的表格重建 |
| \`tests/baseline/\`（1.4 MB） | 3 个 contract 套件失败 | \`node <打包产物> dump\` 重新生成 |
| \`tests/reports/\` | census / markdown-toc 部分断言失败 | 用你自己的长报告替代 |
| \`node_modules/\` | — | \`npm install\` |
| \`.env.local\` | 无（本工程未接后端） | 不需要 |
| \`capsule/signing/*.p12\` | 打 APK 时需要 | \`npm run signing:debug\` |

**只跑 \`npm run dev\` + \`npm run typecheck\` 的话，上面缺的都不影响。**

---

`

  const mid = `

---

# 第 2 部分：源码数据

> 这是一份 **${codec} 压缩的 tar 包**的 base64 编码（每行 76 字符，标准 MIME 格式）。
> 按上面「本地还原」的三条命令解码即可。**复制时从 \`BASE64 START\` 下一行开始，
> 到 \`BASE64 END\` 上一行为止**（首尾的标记行本身不要复制）。
>
> 解出的 \`sources.${suffix}\` 的 sha256 应为 \`${digest}\`。

<!-- ===== BASE64 START ===== -->

`

  const footer = `

<!-- ===== BASE64 END ===== -->
`

  mkdirSync(OUT_DIR, { recursive: true })
  writeFileSync(OUT_FILE, `${header}${prompt}${mid}${b64}${footer}`)

  const outSize = statSync(OUT_FILE).size
  log(`已生成 ${relative(ROOT, OUT_FILE)}`)
  log(`  ${ordered.length} 个文件 · 压缩后 ${(packed.length / 1024).toFixed(0)} KB（${codec}）· 交接包 ${(outSize / 1024).toFixed(0)} KB`)
  log(`  sha256（解出的 sources.${suffix}）：${digest}`)
  log('')
  log('校验闭环：')
  log('  base64 -d <提取出的段落> > /tmp/x && sha256sum /tmp/x   ← 应等于上面这串')
} finally {
  rmSync(stage, { recursive: true, force: true })
}
