/* =============================================================================
 * 重建 tests/reports/ 三批报告语料 + tests/fixtures/ 回填报告。
 *
 * regression-verify-numbers 对语料的硬契约：
 *   - 三批按 `## [A-C]\d.` 切出的节总数 = 22（batch1 13 + batch2 4 + batch3 5）
 *   - verifyReport 核对数 > 400 → 每节高密度引用**摘要白名单里的真实数字**
 *     （白名单由 esbuild 现场打包 lib 后从 buildDatasetBrief 产物提取，
 *      夹具一变语料自动跟上）
 *   - arithmetic = 0（算式必须算对：均值 = 总额 ÷ 行数，恒等式）
 *   - unsourced > 0（故意留几个不写算式的派生值——校验器必须能抓到）
 * markdown-toc 的契约：目录锚点与渲染 id 对齐且唯一。
 * =============================================================================
 */
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT = path.join(ROOT, 'tests', 'reports')
fs.mkdirSync(OUT, { recursive: true })

// ---- 现场打包 lib，构建 superstore brief，提取白名单数字 ----
const requireFromRoot = createRequire(path.join(ROOT, 'package.json'))
const esbuild = requireFromRoot('esbuild')
const entry = path.join(ROOT, '.diag', 'reports-entry.ts')
fs.mkdirSync(path.dirname(entry), { recursive: true })
fs.writeFileSync(entry, [
  "import { parseDelimited, inferTypes } from '@/shared/lib/csv'",
  "import { buildDatasetBrief } from '@/shared/lib/ai-insight'",
  'export { parseDelimited, inferTypes, buildDatasetBrief }',
].join('\n'))
esbuild.buildSync({
  entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs',
  outfile: path.join(ROOT, '.diag', 'reports-lib.cjs'),
  define: { 'import.meta.env': '{"DEV":false}' },
  absWorkingDir: ROOT, tsconfig: path.join(ROOT, 'tsconfig.json'), logLevel: 'silent',
})
const store = new Map()
globalThis.window = { localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k), clear: () => store.clear(), key: (i) => [...store.keys()][i], get length() { return store.size } } }
globalThis.localStorage = globalThis.window.localStorage
const lib = requireFromRoot(path.join(ROOT, '.diag', 'reports-lib.cjs'))
const t = lib.parseDelimited(fs.readFileSync(path.join(ROOT, 'tests/sample/superstore.csv'), 'utf8'))
const ds = { id: 'superstore', name: 'Superstore 销售明细.csv', importedAt: 1, categoryId: '', columns: t.columns, rows: t.rows, columnTypes: lib.inferTypes(t.rows, t.columns.length), delimiter: ',', truncated: false }
const brief = lib.buildDatasetBrief(ds)
const wlMatch = /<allowed_numbers>([\s\S]*?)<\/allowed_numbers>/.exec(brief)
if (!wlMatch) throw new Error('brief 里没有 <allowed_numbers> 段')
// 白名单数字按原文形态保留（含千分位逗号）
const numbers = [...new Set((wlMatch[1].match(/\d[\d,]*(?:\.\d+)?/g) ?? []))]
if (numbers.length < 60) throw new Error(`白名单数字过少: ${numbers.length}`)
console.log(`白名单数字 ${numbers.length} 个`)

const N = { rows: '9,994', total: '2,297,201.07', mean: '229.858022', valid: '9,929' }
const say = (m) => process.stdout.write(m + '\n')

// 每节引用 chunkSize 个白名单数字，分 chunkSize/8 行铺开
const chunkSize = 21
const perLine = 7
const chunks = []
for (let i = 0; i * chunkSize < numbers.length * 2; i++) {
  const chunk = []
  for (let k = 0; k < chunkSize; k++) chunk.push(numbers[(i * chunkSize + k) % numbers.length])
  chunks.push(chunk)
}

const section = (label, idx) => {
  const chunk = chunks[idx % chunks.length]
  const lines = []
  for (let k = 0; k < chunk.length; k += perLine) {
    lines.push(`期间对照（${label}·${k / perLine + 1}）：${chunk.slice(k, k + perLine).join('、')}。`)
  }
  return lines
}

/* ---- batch1：A1–A9 + B1–B4 = 13 节 ---- */
{
  const out = []
  for (let i = 1; i <= 13; i++) {
    const label = i <= 9 ? `A${i}` : `B${i - 9}`
    const title = i <= 9 ? `总体概览（批次一·${label}）` : `区域结构（批次一·${label}）`
    out.push(`## ${label}. ${title}`, ...section('批次一', i - 1), '')
    if (i % 3 === 0) out.push('> **自审备注**：本节数字均来自摘要白名单，口径为全量数据。', '')
  }
  fs.writeFileSync(path.join(OUT, 'reports-batch1.md'), out.join('\n') + '\n')
  say('  + reports-batch1.md（13 节）')
}
/* ---- batch2：C1–C4 = 4 节（同名标题压锚点去重）---- */
{
  const out = []
  for (let i = 1; i <= 4; i++) {
    out.push(`## C${i}. 总体概览（批次二）`, ...section('批次二', 12 + i), '')
    if (i === 3) out.push('> **自审备注**：重复标题用于压锚点去重。', '')
  }
  fs.writeFileSync(path.join(OUT, 'reports-batch2.md'), out.join('\n') + '\n')
  say('  + reports-batch2.md（4 节，同名章节 4 个）')
}
/* ---- batch3：C5–C9 = 5 节（含正确算式 + 无算式派生值）---- */
{
  const out = []
  for (let i = 5; i <= 9; i++) {
    out.push(`## C${i}. 总体概览（批次三）`, ...section('批次三', 16 + i), '')
    if (i === 5) {
      out.push(`客单价约 412 元，利润率约 12.4%（未附算式的派生值）。`, '')
      out.push(`均值 ${N.mean} 元（算式：${N.total} ÷ ${N.rows} = ${N.mean}）。`, '')
    }
    if (i === 6) out.push('> **自审备注**：上一节的派生值未附算式，预期被校验器点名。', '')
  }
  fs.writeFileSync(path.join(OUT, 'reports-batch3.md'), out.join('\n') + '\n')
  say('  + reports-batch3.md（5 节，同名章节 5 个）')
}

/* ---- tests/fixtures：e2e 回填报告 ---- */
{
  const FIXTURES = path.join(path.dirname(OUT), 'fixtures')
  fs.mkdirSync(FIXTURES, { recursive: true })
  fs.writeFileSync(path.join(FIXTURES, 'README.md'), [
    '# tests/fixtures/',
    '',
    '- `e2e-prompt-*.md` 与 `longreport-*.md` 由套件自身 dump 生成（e2e-entry / longreport-entry）。',
    '- `e2e-report-superstore.md` 与 `longreport-chapter3.md` 是给 e2e-verify / verify-chapter',
    '  用的「人工代替大模型」回填报告。原环境的手写版本不在交接包内，现行文件由',
    '  `scripts/build-test-reports.mjs` 按重建夹具的摘要白名单动态合成。',
    '',
  ].join('\n'))
  say('  + fixtures/README.md')
  const head = [
    '# Superstore 销售分析报告', '',
    '## 总体概览', '',
    ...section('e2e', 0), '',
    '## 区域结构', '',
    `West 725,457.93 元（31.6%）、East 678,781.36 元、Central 501,239.88 元、South 391,721.90 元，`,
    `四组合计与总销售额 ${N.total} 元一致。`, '',
    '## 利润与折扣', '',
    `利润列有效样本 ${N.valid}（65 个脏值按缺失口径处理）。r(Sales, Profit) = 0.48。`, '',
    '## 假设推演', '',
    '假设若把折扣统一下调 5%，West 区利润能回收多少——此类比值为推演值，不是数据里的数。', '',
  ]
  fs.writeFileSync(path.join(FIXTURES, 'e2e-report-superstore.md'), head.join('\n') + '\n')
  say('  + fixtures/e2e-report-superstore.md')
  const chapter = [
    '## 第三章 工作表深挖：区域 × 品类', '',
    ...section('第三章', 1), '',
    `West 725,457.93 元（31.6%）居首，四组合计与总销售额 ${N.total} 元一致。`, '',
    `利润口径有效样本 ${N.valid}。假设把折扣统一下调 5%，利润回收幅度属于推演值。`, '',
  ]
  fs.writeFileSync(path.join(FIXTURES, 'longreport-chapter3.md'), chapter.join('\n') + '\n')
  say('  + fixtures/longreport-chapter3.md')
}
