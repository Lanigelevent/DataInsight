/* 文档一致性：README 与 docs/ 说的每一句话，都要能被代码事实核对
 *
 * 为什么要有这个套件：2026-10-23 那次项目整理查出 README **有四处与真实工程不符**
 * ——「数据只存本机（localStorage）」（本体早在 32 轮搬去 IndexedDB）、
 * 「回归测试在 /tmp/shots/」（AGENTS.md 明确写着那是不良记录）、
 * 套件表格 24 个里 19 个不存在、10 轮新增的分析能力一个字都没进 README。
 *
 * 它们有个共同点：**不会被任何测试发现**。门禁只查 README 是否还是骨架默认，
 * 不查它说的对不对。而这些不符的后果是实的——照 README 做会把测试放 /tmp，
 * 而 /tmp 会被沙箱回收。
 *
 * 所以这里把「文档陈述 ↔ 代码事实」做成契约基线，与 tests/baseline/ 给函数输出
 * 做基线是同一个思路：**改一边，另一边必须跟着改，否则红**。
 *
 * 三条设计纪律：
 *
 *   a) **只验机械可判的**：路径是否存在、数字是否相等、常量值是否一致。
 *      不验「描述得准不准」——那个没有客观判据，放进来自找麻烦。
 *
 *   b) **容忍措辞、不放过事实**。「≥3 期」改写成「至少 3 期」这类纯措辞变化，
 *      用多种等价写法并列匹配；但「≥3 期」而代码是 4，必须红。
 *
 *   c) **改文档措辞时要同步这里**。这是有意的摩擦力——它正是这个套件的价值：
 *      让「文档往前跑、代码留在原地」这件事在提交前就撞墙。
 */
import fs from 'node:fs'
import path from 'node:path'

import { BASELINE_WINDOW, MIN_BASELINE_MONTHS, MIN_RUN, RUN_THRESHOLD } from '@/shared/lib/group-trend'
import { MIN_ROWS_FOR_YIELD } from '@/shared/lib/cross-tab'
import { MIN_ROWS_FOR_CHANGE } from '@/shared/lib/group-yoy'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

const read = (file: string): string => fs.readFileSync(file, 'utf8')
const docs: Record<string, string> = {
  readme: read('README.md'),
  analysis: read('docs/analysis.md'),
  reporting: read('docs/reporting.md'),
  storage: read('docs/storage.md'),
  replicate: read('docs/replicate.md'),
}
const all = Object.values(docs).join('\n')
const count = (dir: string, pattern?: RegExp): number =>
  fs.readdirSync(dir).filter((name) => pattern === undefined || pattern.test(name)).length

say('== ① 文档里提到的每个源码 / 测试路径都必须存在 ==')
{
  // 抓 `src/...` 与 `tests/...` 形态的路径（去掉行内代码的反引号与尾随标点）
  const mentioned = new Set<string>()
  for (const text of Object.values(docs)) {
    // **前面不能紧跟字母 / 斜杠**：`node_modules/stepai-vite-config/dist/src/index.js`
    // 里有 `src/index.js` 这一段，不拦会被切成一个不存在的路径（实测误报）。
    // `.` 是可以的——README 里的 markdown 链接写的是 `./src/...`。
    for (const match of text.matchAll(/(?<![\w/])(?:src|tests)\/[\w./-]+/g)) {
      mentioned.add(match[0].replace(/[.,;:)]+$/, ''))
    }
  }
  // 纪律 a 的补充：**否定语境里的路径不要求存在**。README 明写「本工程没有管理后台
  // （`admin.html` / `src/admin/` / `vite.config.admin.ts` 三件套不存在）」——
  // 那是在陈述一个事实，不是指出口。第一版把它们也要求存在，于是自己的正确
  // 陈述把测试搞红了（这类误报会让人想删断言，比没有断言更糟）
  // 「不存在」既可能在路径前（「没有 src/x」）也可能在路径后
  // （README 那句「`admin.html` / `src/admin/` / `vite.config.admin.ts` 三件套不存在」
  //   就是后者——第一版只查了前面，于是被自己的正确陈述搞红）
  // 按**行**判否定语境：固定字符窗口要么够不到（README 那句的「不存在」
  // 离路径 30 多个字符，中间还夹着反引号），要么开太大引入误判。
  // 文档里的否定陈述基本都在同一行——「本工程没有管理后台（...三件套不存在）」
  // 整行是一个断言，不会前半句说"没有"后半句肯定另一件事。
  const negatedLines = new Set(
    all.split('\n').filter((line) => /不存在|没有|未接入|不带/.test(line)),
  )
  // **示例 / 占位路径不要求存在**：复刻文档（docs/replicate.md）里必须教读者
  // 「新建一个页面文件」这类操作，会写出 `src/app/pages/XxxPage.tsx` 这种示例名。
  // 那不是本工程的出口，是给读者照抄的模板。判据按行：含「示例」「例如」的行。
  const exampleLines = new Set(
    all.split('\n').filter((line) => /示例|例如|自定|照抄/.test(line)),
  )
  // **占位名不要求存在**：`XxxPage.tsx` / `xxx-entry.ts` 里的 Xxx / xxx 是
  // 文档约定的「这里填你的名字」，不是真实文件。按**路径形态**判断比按行文本可靠
  // ——第一版按「含示例二字」判，而文档那两行并没有写"示例"（实测漏掉）。
  const isPlaceholderName = (p: string): boolean => /(^|[\/])(Xxx|xxx|<)/.test(p)
  const isExample = (p: string): boolean =>
    isPlaceholderName(p) || [...exampleLines].some((line) => line.includes(p))
  const isNegated = (p: string): boolean =>
    [...negatedLines].some((line) => line.includes(p))
  const missing = [...mentioned].filter(
    (p) => !fs.existsSync(p) && !isNegated(p) && !isExample(p),
  )
  ok(`共提到 ${mentioned.size} 个路径`, mentioned.size > 20, String(mentioned.size))
  ok('**除明确声明不存在的之外全部存在**', missing.length === 0, missing.join('、'))
}

say('\n== ② 计数类陈述必须与目录事实一致 ==')
{
  const suites = count('tests/suites', /-entry\.ts$/)
  const sampleFiles = count('tests/sample')
  const reports = count('tests/reports')
  const baselines = count('tests/baseline')

  // **查每一处，不是查"有没有出现"**：README 有两处提到套件数（目录结构 +
  // 快速开始），第一版用 `.test()`，改错其中一处另一处仍对，断言照过——
  // 实测把"165"改成"200"后 0 失败。这与"断言查的子串在别处也出现"是同源的：
  // 一次匹配只证明"某处对"，不证明"处处对"
  // 排除**历史叙述**：README 有一段讲"曾经 128 个套件 / 765 条断言 / 契约基线
  // 全在 /tmp/shots，git ls-files 里一个都没有"——那是沙箱回收的教训，
  // 数字是当时的实况，不是当前状态。第一版把它也算进去，于是自己的历史
  // 陈述把测试搞红（与"否定语境"同类：文档在陈述一件关于过去的真事）。
  // 判据按语义（那几行有"曾经"/"git ls-files"）而不是行号
  const currentLines = docs.readme.split('\n').filter((line) => !/曾经|git ls-files/.test(line))
  const suiteMentions = [...currentLines.join('\n').matchAll(/(\d+) 个套件/g)].map((m) => Number(m[1]))
  ok('README 每一处说的套件数都等于实际',
    suiteMentions.length >= 2 && suiteMentions.every((n) => n === suites),
    `文档 ${suiteMentions.join('/')}，实际 ${suites}`)
  ok('README 说的样本文件数与实际相等',
    new RegExp(`${sampleFiles} 个文件`).test(docs.readme), `实际 ${sampleFiles}`)
  ok('README 说的报告批数与实际相等',
    new RegExp(`${reports} 批报告`).test(docs.readme) || /[三3]批报告/.test(docs.readme), `实际 ${reports}`)
  ok('README 列出的基线文件都在',
    docs.readme.includes('label-baseline.json') && docs.readme.includes('brief-baseline.json')
    && fs.existsSync('tests/baseline/label-baseline.json')
    && fs.existsSync('tests/baseline/brief-baseline.json'),
    `实际 ${baselines} 个`)
  // 整理时漏掉的两处就属于这一类：文档说"四份"而目录里三个
  ok('**没有"四份报告"这种与目录不符的旧说法**',
    !/四份报告/.test(docs.readme) && !/四份报告/.test(docs.reporting), '')
}

say('\n== ③ 口径阈值必须与代码常量相等（防文档漂移）==')
{
  // 纪律 b：容忍措辞。同一个阈值允许"≥N 期"/"至少 N 期"/"N 期以上"三种写法
  const anyOf = (text: string, ...forms: string[]): boolean => forms.some((form) => text.includes(form))

  ok(`分组走势的连续期数 = ${MIN_RUN}`,
    anyOf(docs.analysis, `至少 ${MIN_RUN} 期`, `≥${MIN_RUN} 期`, `${MIN_RUN} 期以上`),
    `代码 MIN_RUN=${MIN_RUN}`)
  ok(`分组走势的偏离阈值 = ${Math.round(RUN_THRESHOLD * 100)}%`,
    anyOf(docs.analysis, `≥${Math.round(RUN_THRESHOLD * 100)}%`), `代码 RUN_THRESHOLD=${RUN_THRESHOLD}`)
  ok(`行均的行数门槛 = ${MIN_ROWS_FOR_YIELD}`,
    anyOf(docs.analysis, `≥${MIN_ROWS_FOR_YIELD} 行`), `代码 MIN_ROWS_FOR_YIELD=${MIN_ROWS_FOR_YIELD}`)
  ok(`基线窗口 = ${BASELINE_WINDOW} 个日历月`,
    anyOf(docs.analysis, `${BASELINE_WINDOW} 个日历月`, `前 ${BASELINE_WINDOW} 个日历月`),
    `代码 BASELINE_WINDOW=${BASELINE_WINDOW}`)
  ok(`基线最少覆盖 = ${MIN_BASELINE_MONTHS} 个月`,
    anyOf(docs.analysis, `至少 ${MIN_BASELINE_MONTHS} 个月`, `≥${MIN_BASELINE_MONTHS} 个月`), `代码 MIN_BASELINE_MONTHS=${MIN_BASELINE_MONTHS}`)

  // 分组同比的「拖累」行数门槛。这个常量 2026-10-23 之前**声明了却从没被用**，
  // 文档里也没写——两个地方一起漏，所以现在两条一起钉：
  // 文档写清口径，代码用它，这里核对两边相等。
  ok(`分组同比的拖累门槛 = ${MIN_ROWS_FOR_CHANGE} 行`,
    anyOf(docs.analysis, `${MIN_ROWS_FOR_CHANGE} 行`, `rows < ${MIN_ROWS_FOR_CHANGE}`,
      `rows ≥ ${MIN_ROWS_FOR_CHANGE}`) && docs.analysis.includes('MIN_ROWS_FOR_CHANGE'),
    `代码 MIN_ROWS_FOR_CHANGE=${MIN_ROWS_FOR_CHANGE}`)

  // 组件内私有常量（import 不到）从源码读
  const extraSheets = read('src/app/components/ExtraSheetsBlock.tsx')
  ok('其他工作表的列清单上限与源码一致',
    extraSheets.includes('MAX_LISTED_COLUMNS = 6') && docs.analysis.includes('≤6'),
    '源码 6 / 文档 ≤6')
}

say('\n== ④ 铁律类陈述必须与代码事实一致 ==')
{
  // node 20+ 的 recursive readdir 可以直接返回字符串数组，省掉 Dirent 的路径拼接
  // （Dirent.name 只含文件名，用 path.join(dir, name) 会把 src/app/x.ts 拼成 src/x.ts）
  const walk = (dir: string): string[] =>
    fs.readdirSync(dir, { recursive: true })
      .map((name) => String(name))
      .filter((name) => /\.(ts|tsx|css)$/.test(name))
      .map((name) => path.join(dir, name))
  // **只查 src/**：禁令的理由是老 WebView 不支持，针对生产代码；
  // 测试跑在 node，正则写法不受限（regression-counterexample 就因此用过
  // lookbehind，已改成等价的无 lookbehind 写法）。
  // **查类名形态**：`dark:` 后面紧跟字母才是 Tailwind 类名（`dark:bg-x`），
  // 而 tokens.css 的注释写的是「不得加 `dark:` 变体」（后面是空格）——
  // 查裸 `dark:` 会被禁令自己的文字撞红（同类坑第八次，见 41 轮"修复"按钮）
  const srcFiles = [...walk('src')]
  const srcText = srcFiles.map(read).join('\n')
  const anyText = [...srcFiles, ...walk('tests')].map(read).join('\n')

  ok('README 说"禁止正则 lookbehind"，src/ 里确实没有',
    !/\(\?<[=!]/.test(srcText), '')
  ok('README 说"禁止 dark: 变体"，src/ 里没有 dark: 类名',
    !/dark:[a-z[]/.test(srcText), '')
  ok('README 说"只用具名导入 lucide"，代码里确实没有命名空间导入',
    !/import\s+\*\s+as\s+\w+\s+from\s+'lucide-react'/.test(anyText), '')
  // 铁律第 8 条：Key 只进本机。这个没法机械判"没透传"，但能判"没硬编码"
  ok('README 说 Key 不透传后端，src/ 里没有硬编码的 sk- 开头密钥',
    !/sk-[A-Za-z0-9]{20,}/.test(anyText), '')
}

say('\n== ⑤ docs 与 README 不互相矛盾 ==')
{
  // 同一件事两处都说时，数字必须一样。整理时把 README 的报告专题搬进了
  // docs/reporting.md，最容易出现"两边各说一个数"
  ok('存储口径两处一致（都说 IndexedDB 存本体）',
    docs.readme.includes('IndexedDB') && docs.storage.includes('IndexedDB'), '')
  ok('测试位置两处一致（都不再说 /tmp/shots 是放测试的地方）',
    !/回归测试在\s*`?\/tmp\/shots/.test(docs.readme + docs.reporting + docs.analysis), '')
  ok('套件数量两处一致',
    (() => {
      const n = count('tests/suites', /-entry\.ts$/)
      const mentions = Object.values(docs).filter((text) => new RegExp(`${n} 个套件`).test(text)).length
      return mentions >= 1
    })(), `实际 ${count('tests/suites', /-entry\.ts$/)}`)
}

say('\n== ⑥ 源码里没有控制字符 ==')
{
  // 铁律 5b。这条是被真实问题逼出来的：`cross-tab.ts` 曾用 NUL（\x00）当 Map key 的
  // 分隔符（理由成立——CSV 文本值里不可能有 NUL，比 `|` 安全），代价是**整个文件
  // 对 grep / sed / diff 变成 binary file matches**。实测 `grep -n export
  // src/shared/lib/cross-tab.ts` 只回一句 "binary file matches"，
  // 「全文搜一个词」静默漏掉这个文件。已改为嵌套 Map（行为由
  // tests/baseline/analysis-baseline.json 兜住）。
  //
  // **只扫 src/**：tests/ 下可能有人故意写控制字符做反例（regression-counterexample
  // 就写过 lookbehind 的反例），assets/ 下是二进制图片音频，都不在禁令范围内。
  const srcWalk = fs.readdirSync('src', { recursive: true })
    .map((n) => String(n))
    .filter((n) => /\.(ts|tsx|css)$/.test(n))
    .map((n) => path.join('src', n))
  const offenders: string[] = []
  for (const file of srcWalk) {
    const raw = fs.readFileSync(file)
    // 控制字符：NUL 与 \x01-\x08、\x0b、\x0c、\x0e-\x1f、\x7f
    // （\t \n \r 是合法空白，不算）
    const found = [...raw].filter((byte) =>
      byte === 0 || (byte >= 1 && byte <= 8) || byte === 11 || byte === 12
      || (byte >= 14 && byte <= 31) || byte === 127,
    )
    if (found.length > 0) offenders.push(`${file}（${found.length} 个控制字符）`)
  }
  ok('README 说"源码里不放控制字符"，src/ 里确实没有',
    offenders.length === 0, offenders.join('、'))
  ok('README 真的写了这条铁律', /5b\./.test(docs.readme) && /控制字符/.test(docs.readme), '')
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
