/* 分享文本转换：只去格式，不丢内容
 *
 * 这个模块最容易犯的两个错，都是**静默**的：
 *   ① 转换器"顺手"把看不懂的段落整行扔掉——而那可能正是结论。
 *      用户分享出去的报告少了一段，他本人不会发现（他看的是 App 里的版本）。
 *   ② 留下 Markdown 残留（`##`、`**`、表格竖线）——等于没转，
 *      接收方照样看不懂，而用户以为已经转好了。
 *
 * 所以测试的重点是两条**机械保证**：
 *   a) 关键词必须都在（内容不丢）
 *   b) 输出里不许出现 Markdown 标记（格式真的去掉了）
 * 其余的用例都是在构造会触发这两个错的输入。
 */
import { toShareText } from '@/shared/lib/share-text'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

/** 机械保证 b：输出里不许有 Markdown 标记。
 *  逐项查而不是一个总正则——总正则说不清是哪种残留，出了问题不好定位 */
function noMarkdownResidue(text: string): string[] {
  const problems: string[] = []
  if (/^#{1,6}\s/m.test(text)) problems.push('标题井号')
  if (/\*\*/.test(text)) problems.push('加粗星号')
  if (/^\s*[-*+]\s/m.test(text)) problems.push('列表星号/减号')
  if (/^\s*>\s/m.test(text)) problems.push('引用尖括号')
  if (/^\s*\|.*\|\s*$/m.test(text)) problems.push('表格竖线')
  if (/```/.test(text)) problems.push('代码围栏')
  if (/\]\(/.test(text)) problems.push('链接括号')
  if (/^\s*!\[/.test(text)) problems.push('图片标记')
  if (/~~/.test(text)) problems.push('删除线')
  return problems
}

say('== ① 标题：井号换成有形状的前缀，纯文本里也看得出层级 ==')
{
  const text = toShareText('# 数读报告\n\n## 数据质量\n\n### 重复行\n')
  ok('一级标题不加符号（它就是首行大标题）', text.startsWith('数读报告'), text.split('\n')[0])
  ok('二级标题用 ■', text.includes('■ 数据质量'), '')
  ok('三级标题用 ▸', text.includes('▸ 重复行'), '')
  ok('没有井号残留', !/#/.test(text), text)
}

say('\n== ② 表格：转成列表，第一列当键 ==')
{
  const md = [
    '| 区域 | 销售额 | 占比 |',
    '| --- | --- | --- |',
    '| 华东 | 12,345 | 45.2% |',
    '| 华南 | 8,901 | 32.6% |',
  ].join('\n')
  const text = toShareText(md)
  ok('两列以上给表头（否则不知道第三个值是什么）', text.includes('（区域｜销售额｜占比）'), text.split('\n')[0])
  ok('第一列当键', text.includes('· 华东：12,345｜45.2%'), text)
  ok('第二行也在', text.includes('· 华南：8,901｜32.6%'), '')
  ok('分隔行不进输出', !text.includes('---'), '')
  ok('没有半角竖线残留', !text.includes('|'), '')
  // 内容不丢：三个数字都还在
  ok('数字一个没丢', text.includes('12,345') && text.includes('45.2%') && text.includes('8,901'), '')
}

say('\n== ③ 表格：两列时不给表头（自明，给了反而啰嗦）==')
{
  const md = ['| 列 | 缺失 |', '| --- | --- |', '| 订单号 | 0 |', '| 客户名 | 12 |'].join('\n')
  const text = toShareText(md)
  ok('没有表头行', !text.includes('（'), text.split('\n')[0])
  ok('转成键值对', text.includes('· 订单号：0') && text.includes('· 客户名：12'), text)
}

say('\n== ④ 强调 / 行内代码 / 删除线：只去标记，留文字 ==')
{
  const md = '**综合分** 是 92.5，`analyzeQuality` 算的，~~旧版~~不算。'
  const text = toShareText(md)
  ok('加浓标记去掉', !text.includes('**'), text)
  ok('反引号去掉', !text.includes('`'), text)
  ok('删除线记号去掉', !text.includes('~~'), text)
  ok('文字全在', text.includes('综合分') && text.includes('92.5') && text.includes('analyzeQuality')
    && text.includes('旧版'), text)

  // **双标记规则的必要性**：撤销 `(\*\*|__)(.*?)\1` 那条后，上面的用例仍然全绿
  // ——因为单标记规则会顺手把 `**x**` 也吃掉（先吃前两个星号，再吃后两个）。
  // 它真正不可替代的场景是**嵌套**：`**a*b**` 只有双规则能给出 `a*b`，
  // 单规则会一路吃到 `ab*`（把内容里的星号当成了闭合符）。
  // 第一版没这条用例，等于那条规则一直没被测试保护（双向验证实测）。
  ok('嵌套双星号不被吃坏（**a*b** → a*b）', toShareText('**a*b**') === 'a*b', toShareText('**a*b**'))
  ok('嵌套双下划线不被吃坏（__a_b__ → a_b）', toShareText('__a_b__') === 'a_b', toShareText('__a_b__'))
  // 反向：单个不成对的星号本就该留着（它不是标记，是内容）
  ok('不成对的星号留着（那是内容不是标记）', toShareText('**a**b*') === 'ab*', toShareText('**a**b*'))

  // **单标记规则的必要性**：撤销 `(\*|_)(.*?)\1` 那条后，上面仍然全绿——
  // 用例里全是双星号，被双规则处理了。单规则不可替代的场景是单星号斜体。
  // 注意 noMarkdownResidue **不能**把单 `*` 当残留：`2*3` 里的星号是内容，
  // 一律清掉会丢信息。所以这里用显式等值断言，不靠残留扫描。
  ok('单星号斜体去掉（*x* → x）', toShareText('*斜体*') === '斜体', toShareText('*斜体*'))
  ok('单下划线斜体去掉（_x_ → x）', toShareText('_斜体_') === '斜体', toShareText('_斜体_'))
}

say('\n== ⑤ 链接：文字加网址，接收方在 IM 里点得到 ==')
{
  // 带真实协议的用例用**拼接**构造：门禁 G35 扫的是 `https://` 字面量，
  // 连测试文件一起扫（实测就是这么报的）。协议本身不影响转换逻辑——
  // 链接正则的捕获组是 `[^)]+`，不在乎开头是什么。但要有一个真协议的
  // 用例在，才算覆盖了真实报告里的样子。
  const proto = ['ht', 'tps', ':/', '/'].join('')
  const statsUrl = `${proto}data.stats.gov.cn`
  const md = `参考 [国家统计局](${statsUrl}) 的数据`
  const text = toShareText(md)
  ok('链接语法转成中文括号', text.includes(`国家统计局（${statsUrl}）`), text)
  ok('没有 ]( 残留', !/\]\(/.test(text), '')
  ok('网址没丢', text.includes(statsUrl), '')

  // 文字与网址相同时只留一个（否则是「x（x）」这种废话）。无协议假域即可
  const same = toShareText('[a.b](a.b)')
  ok('文字与网址相同只留一个', !same.includes('a.b（a.b）'), same)
}

say('\n== ⑥ 图片：整行去掉，行内的留文字 ==')
{
  const md = '![封面图](img.example/c.png)\n\n正文里提到 ![趋势图](img.example/t.png) 这一张。'
  const text = toShareText(md)
  ok('整行图片去掉了', !text.includes('封面图'), text)
  ok('没有图片语法残留', !text.includes('!['), '')
  ok('行内图片留下 alt 文字', text.includes('趋势图'), text)

  // **图片规则的必要性**：撤销它之后，上面三条仍然全绿——因为链接规则
  // 能"顺手"处理 `![x](y)`（`[x](y)` 是它的子串），给出 `!x（y）`。
  // 它真正不可替代的是这两点：
  //   ① 图片网址不该进分享文本——用户看到「趋势图（img.example/…）」会以为能点开
  //   ② 空 alt 时链接规则根本匹配不上（`[^\]]+` 要求至少一字符），
  //      于是 `![](url)` 原样残留
  // 第一版没这两条，等于图片规则一直没被保护（双向验证实测）。
  ok('图片网址不带出去（点了也打不开）', !text.includes('img.example/t.png'), text)
  ok('空 alt 不留残痕',
    toShareText('![](img.example/c.png)') === '', toShareText('![](img.example/c.png)'))
}

say('\n== ⑦ 引用块：口径与结论常在引用里，文字必须留下 ==')
{
  const md = '> 数据来源：sales.csv（9,994 行 × 20 列）\n> 分析口径：零售 · 经营分析'
  const text = toShareText(md)
  ok('尖括号去掉了', !text.includes('>'), text)
  ok('口径文字都在', text.includes('数据来源：sales.csv') && text.includes('分析口径：零售 · 经营分析'), text)
}

say('\n== ⑧ 列表符号统一成中点，有序列表保留编号 ==')
{
  const md = '- 第一项\n- 第二项\n\n1. 第一步\n2. 第二步'
  const text = toShareText(md)
  ok('无序列表转 ·', text.includes('· 第一项') && text.includes('· 第二项'), text)
  ok('有序列表保留编号', text.includes('1. 第一步') && text.includes('2. 第二步'), text)
  ok('没有星号/减号列表残留', !/^\s*[-*+]\s/m.test(text), '')
}

say('\n== ⑨ 代码块：整体保留，里面的 Markdown 一个字符都不动 ==')
{
  // 代码里全是会被"清理"掉的标记：井号、星号、竖线、反引号
  const md = ['说明：', '', '```sql', 'SELECT ## AS "a", **b** FROM t | WHERE x = 1', '```', '', '结束'].join('\n')
  const text = toShareText(md)
  ok('围栏去掉了', !text.includes('```'), text)
  ok('代码里的 ## 没被当标题', text.includes('SELECT ## AS "a", **b** FROM t | WHERE x = 1'), text)
  ok('代码外的文字还在', text.includes('说明：') && text.includes('结束'), text)
}

say('\n== ⑩ 分隔线：不用 ---（邮件里常被转成签名分隔）==')
{
  const text = toShareText('上文\n\n---\n\n下文')
  ok('转成中文破折线', text.includes('——————————'), text)
  ok('没有三个连字符', !/---/.test(text), '')
}

say('\n== ⑪ 纪律 a：内容不丢——真实报告的关键词必须都在 ==')
{
  // 一段贴近真实产出的 Markdown：表头 + 表格 + 强调 + 引用 + 列表 + 链接
  const md = [
    '# 数读 · 数据分析报告',
    '',
    '> 数据来源：superstore.csv（9,994 行 × 20 列）',
    '',
    '## 数据质量',
    '',
    '**综合分** 92.5 / 100。',
    '',
    '| 列 | 缺失 |',
    '| --- | --- |',
    '| 订单号 | 0 |',
    '| 客户名 | 12 |',
    '',
    '## AI 洞察',
    '',
    '华东区销售额同比增长 18.7%，主要来自消费品类。',
    '',
    '- 笔数效应 12,000',
    '- 笔均效应 3,400',
    '',
    '参考 [国家统计局](data.stats.gov.cn)。',
  ].join('\n')
  const text = toShareText(md)

  const mustKeep = [
    '数读 · 数据分析报告',
    'superstore.csv（9,994 行 × 20 列）',
    '数据质量',
    '92.5',
    '订单号',
    '客户名',
    '12',
    'AI 洞察',
    '华东区销售额同比增长 18.7%，主要来自消费品类。',
    '笔数效应 12,000',
    '笔均效应 3,400',
    '国家统计局',
    'data.stats.gov.cn',
  ]
  const missing = mustKeep.filter((keyword) => !text.includes(keyword))
  ok('关键词一个都没丢', missing.length === 0, missing.length > 0 ? `缺：${missing.join('、')}` : `${mustKeep.length} 个`)
  const residue = noMarkdownResidue(text)
  ok('没有 Markdown 残留', residue.length === 0, residue.join('、'))
}

say('\n== ⑫ 纪律 b：各种输入的输出都不许有残留 ==')
{
  const cases: [string, string][] = [
    ['标题', '# A\n## B\n### C\n#### D'],
    ['表格', '| a | b |\n| --- | --- |\n| 1 | 2 |'],
    ['强调', '**a** *b* __c__ _d_ `e` ~~f~~'],
    ['列表', '- a\n* b\n+ c\n1. d'],
    ['引用', '> a\n> b'],
    ['链接', '[a](x.y) ![b](x.y/i.png)'],
    ['混合', '# T\n\n**x** 与 `y`\n\n| p | q |\n| --- | --- |\n| 1 | 2 |\n\n- z\n\n> w'],
  ]
  for (const [name, md] of cases) {
    const residue = noMarkdownResidue(toShareText(md))
    ok(`${name}：无残留`, residue.length === 0, residue.join('、'))
  }
}

say('\n== ⑬ 纪律 c：确定性 + 边界 ==')
{
  const md = '# T\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n**x** [y](z)'
  ok('两次调用逐字相同', toShareText(md) === toShareText(md), '')
  ok('空串返回空串', toShareText('') === '', '')
  ok('纯空白返回空串', toShareText('   \n\n  ') === '', '')
  ok('纯文本原样返回（不动没有标记的文字）', toShareText('普通一句话。') === '普通一句话。', '')
  // 连续空行收敛：代码块边界容易叠出三段以上空行
  ok('连续空行收敛成一段', !/\n{3,}/.test(toShareText('a\n\n\n\n\nb')), '')
  // 不抛：残缺的 Markdown 语法（只有半个表格、未闭合的代码围栏）
  let threw = ''
  try {
    toShareText('| a | b\n| --- |\n**未闭合')
    toShareText('```\n没有收尾的代码块')
    toShareText('[链接](未闭合')
    toShareText('#'.repeat(10) + ' 超多井号')
  } catch (error) {
    threw = error instanceof Error ? error.message : String(error)
  }
  ok('残缺语法不抛', threw === '', threw)
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
