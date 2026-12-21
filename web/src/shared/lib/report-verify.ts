/* =============================================================================
 * 报告数字溯源校验：把「求模型别编数字」变成「编了能发现」。
 *
 * 为什么需要它：prompt 里的纪律（derived_stats / self_check ①）依赖模型自觉，
 * 而幻觉的定义就是模型不自觉地写了摘要里没有的数。只有程序化比对才可靠。
 *
 * 五层检查，从宽到严：
 *  1. **数字溯源**：报告里每个数字是否能在摘要里找到（支持万元/元换算、百分数/小数互换）；
 *  2. **算式验算**：`A ÷ B = C` 实际算一遍，算不通就是确定的错；
 *  3. **关系校验**：报告说「A 是 B 的 N 倍」「A 比 B 高 N%」时，用摘要里的两个标签值实算——
 *     数字可能都对，但被强加的关系不存在，这类错误读者最难察觉；
 *  4. **字段名校验**：报告以「XX 列 / XX 字段 /『XX』」明确点到、但数据里没有的列；
 *  5. **豁免规则**：假设句（"若该值真实为 X"）、结构性数字（年份 / 章节号 / 评分上限）不参与。
 *
 * 判定只报「疑似」，不报「确定」：摘要没有、但由摘要严格推导得出的数是合法的
 * （例如把两个已知占比相加）。误报由调用方决定如何处理——App 里提示用户，
 * 跑批里汇总成问题分布。
 * ========================================================================== */

/** 归一化：去千分位、去百分号、去单位前后缀，转数值 */
function normalize(raw: string): number | undefined {
  const text = raw
    .replace(/[,，\s]/g, '')
    .replace(/[%％]$/, '')
    .replace(/^[+＋]/, '')
  if (!/^-?\d*\.?\d+$/.test(text)) return undefined
  const value = Number(text)
  return Number.isFinite(value) ? value : undefined
}

/** 中文数量级 → 倍数（归一化到「元」口径，与摘要一致） */
const SCALE: Record<string, number> = { 万: 1e4, 亿: 1e8, 千: 1e3, 百万: 1e6 }

/**
 * 抽出所有数字 token。带数量级时同时给出两种值：
 * 报告写「39.17 万元」而摘要写「391721.9」——两种写法都应能命中（容差在 hitsBrief）。
 */
function extractNumbers(text: string): { raw: string; value: number }[] {
  const out: { raw: string; value: number }[] = []
  const pattern = /[+-]?\d[\d,]*(?:\.\d+)?\s*(万|亿|千|百万|%|％)?/g
  // 用 for 而不是 while + continue：continue 若跳过了末尾的 exec，
  // 全局正则的 lastIndex 不前进，匹配停在同一位置变成死循环（实测卡死 90s+）
  for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
    // 日期里的连字符不是负号：「2015-01-03」「3/18/2015」中的 -01、-03、-30
    // 会被读成负数，凭空多出一批"摘要里找不到"的数字。
    // 判据：匹配位的前一个字符是数字、斜杠或连字符 → 它是日期片段，跳过。
    const before = match.index > 0 ? text[match.index - 1] : ''
    if (/[\d/\-]/.test(before)) continue
    const base = normalize(match[0])
    if (base === undefined) continue
    const unit = match[1]
    const scale = unit && unit !== '%' && unit !== '％' ? (SCALE[unit] ?? 1) : 1
    const raw = match[0].trim()
    out.push({ raw, value: base * scale })
    if (scale !== 1) out.push({ raw, value: base })
  }
  return out
}

/**
 * 容差按**数量级分档**。
 *
 * 原实现统一用 0.5%，而 brief 里有几百个数字（行数 / 计数 / 统计值），
 * 0.5% 对中等数值就是几宽的窗口——攻击性测试实测：编造的
 * 「客单价达到 777.7 元」撞上 brief 里的「775 行」（窗口 [773.81, 781.59]）
 * 而整条放过。计数正密集在几百这一档，所以**中等数最容易撞上**。
 *
 * 分档：小数仍 0.5%（两位小数的四舍五入需要那么宽），中数 0.1%，
 * 大数 0.05%——大数的绝对四舍五入误差本来就小，不需要更宽的相对容差。
 * 实测四舍五入（229.8586→229.86、1161401.34→1161401.3、8.47→8.5、
 * 3932.8→3933）全部仍被容忍，而 777.7 这类撞数从"放过"变成"抓"。
 */
function tolerance(value: number): number {
  const magnitude = Math.abs(value)
  if (magnitude < 100) return Math.max(magnitude * 0.005, 0.05)
  if (magnitude < 10000) return magnitude * 0.001
  return magnitude * 0.0005
}

/**
 * 带容差的命中判定：摘要保留两位小数，报告可能四舍五入或换算数量级。
 *
 * **容差只在报告的精度不高于摘要时才生效**（decimals(value) <= decimals(candidate)）。
 * 理由：真实的四舍五入只会让精度**变低**——229.86 → 230、8.47 → 8.5、
 * 0.16 → 16%、1,161,401.34 → 1,161,401.3，报告的位数一律少于或等于摘要。
 * 反过来「摘要给 889、报告写 888.8」是精度**变高**，四舍五入解释不通：
 * 模型要么在笔误，要么在编一个更像实测值的数。实测这类撞数原先被容差
 * 放过（888.8 与 889 只差 0.02%，任何百分比容差都会命中），加上这道
 * 精度判据后能抓住，而全部真实四舍五入案例仍放行。
 */
function hitsBrief(value: number, briefSet: Set<number>): boolean {
  const toleranceOfValue = tolerance(value)
  const valueDecimals = decimalsOf(value)
  for (const candidate of briefSet) {
    if (candidate === value) return true
    if (Math.abs(candidate - value) > toleranceOfValue) continue
    if (valueDecimals > decimalsOf(candidate)) continue
    return true
  }
  return false
}

/** 小数位数（整数为 0）。用字符串而不是取模，避开浮点误差 */
function decimalsOf(value: number): number {
  const text = String(value)
  const dot = text.indexOf('.')
  return dot === -1 ? 0 : text.length - dot - 1
}

/**
 * 假设 / 举例句豁免：异常排查要求提可能原因，「若该值真实为 839.998」是举的例子。
 *
 * **只在数字少时整行豁免**（攻击性测试后收窄）。原实现只要行内出现「假设」
 * 就豁免整行，而模型完全可能无意触发——「明年销售额可能达到 X，假设产能
 * 跟得上」这样的句子在分析报告里很自然，编造数在句首、触发词在句尾，
 * 整行照样退出校验（实测绕过）。一行塞三个编造数也照样过。
 *
 * 判据：行内数字 ≤ 2 个才认为是纯举例（「若该值真实为 839.998」正是一个）；
 * 超过 2 个说明这句在陈述多项事实，不该因一个词整体放过。
 */
function isHypothetical(line: string): boolean {
  if (!/假设|若该|如果是|假如|例如|比如|打个比方|设 .{0,8} 为|待查/.test(line)) return false
  return countNumbers(line) <= 2
}

/** 行内数字 token 个数（与 extractNumbers 同口径，跳过日期片段） */
function countNumbers(line: string): number {
  const pattern = /[+-]?\d[\d,]*(?:\.\d+)?\s*(万|亿|千|百万|%|％)?/g
  let count = 0
  // 用 for 而不是 while + continue：continue 若跳过末尾的 exec，全局正则的
  // lastIndex 不前进会变成死循环（extractNumbers 里同样写法，实测卡死过 90s+）
  for (let match = pattern.exec(line); match !== null; match = pattern.exec(line)) {
    if (match.index > 0 && /[\d/\-]/.test(line[match.index - 1])) continue
    count += 1
  }
  return count
}

/**
 * 格式 / 书写形态举例的豁免。
 *
 * 实测误报来源：一份如实报告写「同一列里可能混着 '-383.03' 和 '(383.03)' 两种负号写法，
 * 后者解析不出来」——这是在说明数据脏在哪，不是在断言一个业务数字。
 * 而 `-383.03` 恰好来自样本行（白名单故意不含样本值），于是被当成凭空数字打码。
 * 数据质量类报告必须能引用样本值来说明形态，否则这段最有价值的说明永远写不了。
 *
 * **不含「形态」「格式」这两个通用词**（攻击性测试 + 覆盖率实测后收窄）。
 * 它们在数据分析语境里几乎必现，而豁免是**整行**的——于是
 * 「分布形态上，Sales 均值 229.86 是中位数 54.49 的 4.2 倍」这样一句话里的
 * 全部数字都退出校验。实测：这个词一个就放过了真实报告里 **105 个**数字，
 * 占该报告未校验数字总数的 78%；整份报告的未校验比例是 19.1%。
 *
 * 收窄前先量过影响：进入校验的数字 569 → 672（+18%），而新增的
 * 「摘要里找不到」为 **0**——那些行的数字本来就全有依据，收窄不引入误报。
 * 留下的是真正具体的脏数据指示词（混着 / 两种负号 / 解析不出 / 非数值 /
 * 文本型 / 千分位 / 百分号 / 记为 / 写作 / 写法 / 书写），它们不会在
 * 正常分析句里出现。
 */
function isFormatExample(line: string): boolean {
  return /写法|书写|混着|两种.{0,8}(负号|格式|写法|符号)|解析不出|非数值|文本型|千分位|百分号|记为|写作/.test(line)
}

/** 取「- 标签：…」行首的标签名（年度 × 维度段用） */
function label2Of(line: string): string {
  const match = /^-\s*([^：:]+)[：:]/.exec(line.trim())
  return match === null ? '' : match[1].trim()
}

/** 验证算式行里的 `A ÷ B = C` 是否成立；算不通就是确定的错 */
function checkArithmetic(line: string): { wrong: string; expected: number } | undefined {
  const div = /(-?[\d,]+(?:\.\d+)?)\s*[÷\/]\s*(-?[\d,]+(?:\.\d+)?)\s*[=＝]\s*(-?[\d,]+(?:\.\d+)?)\s*(%|％)?/.exec(line)
  if (!div) return undefined
  const a = Number(div[1].replace(/,/g, ''))
  const b = Number(div[2].replace(/,/g, ''))
  const raw = Number(div[3].replace(/,/g, ''))
  if (!Number.isFinite(a) || !Number.isFinite(b) || b === 0 || !Number.isFinite(raw)) return undefined
  // 右边带 % 时按百分数比：1,870 ÷ 9,929 = 0.1883，写成「18.8%」是对的
  const claimed = div[4] ? raw / 100 : raw
  const expected = a / b
  if (Math.abs(expected - claimed) > Math.max(Math.abs(expected) * 0.005, 0.0005)) {
    return { wrong: div[3] + (div[4] ?? ''), expected: Number((expected * 100).toFixed(2)) }
  }
  return undefined
}

/** 结构性数字：不是数据值，不该参与溯源 */
function isStructural(raw: string, line: string): boolean {
  const value = normalize(raw)
  if (value === undefined) return true
  // 年份（数据时间基准，不是被分析的数）
  if (/^[12]\d{3}$/.test(raw.replace(/[,，]/g, '')) && /年|Q[1-4]|月|日期|期间|基期/.test(line)) return true
  // 章节号 / 列表序号（"## 1." "①" "第 3 条"）
  if (/^(#{1,6}\s*)?\d+[.、)）]?\s*$/.test(line.trim().slice(0, Math.max(line.trim().indexOf(raw) + raw.length, 0)))) return true
  // 「100 分」是评分口径的上限，不是数据
  if (value === 100 && /分|满分/.test(line)) return true
  // 0 与 1 常作为基数、比率基准出现
  if (value === 0 || value === 1) return true
  // 纯序号（"三个""两点"这类中文数不在抽取范围内，这里只防 "1)" 开头）
  if (/^\d+\)$/.test(raw)) return true
  return false
}

/**
 * 从摘要里抽出列名（`- XXX（数值）` / `- XXX（文本）` / `- XXX（数值，标识列…）` 三种形态）。
 * 只收明确标记为列的行，避免把摘要里的其它文字当列名。
 */
function extractFields(brief: string): Set<string> {
  const fields = new Set<string>()
  for (const line of brief.split(/\r\n|\r|\n/)) {
    const match = /^-\s*([^（(]+)[（(](?:数值|文本|标识列)/.exec(line.trim())
    if (match) fields.add(match[1].trim())
  }
  return fields
}

/** 章节名 / 通用词不是字段名，出现时不报警 */
const NOT_A_FIELD = /总体概览|关键发现|风险|行动建议|数据质量|异常|趋势|对比|摘要|报告|样本|行号|统计|维度|指标$|口径|字段$|列$/

/**
 * 字段名校验：报告里以「XX 列」「XX 字段」「『XX』」形式**明确点到**、
 * 但数据里没有的名字。
 *
 * 只查显式引用：中文别名（"销售额"指 Sales）太常见，泛查会满篇误报。
 * 判为「疑似」而非「确定」——列名可能有同义改写（"销售额" vs "销售金额"）。
 *
 * **「」只收纯 ASCII 标识符**：中文引号在日常写作里主要用来强调和举例
 * （"看起来 X，其实 Y"、"哪个客户群更值钱"、"平均折扣率"），拿它当字段名候选
 * 会满篇误报——实测一份如实报告 8 处「」里 7 处被误判成"数据里没有的字段名"。
 * 真正的字段引用由 `XX 列 / XX 字段` 那条模式覆盖，它自带字段指示词，
 * 不会把强调短语卷进来。
 */
function checkFields(line: string, fields: Set<string>): FieldIssue[] {
  if (fields.size === 0) return []
  const issues: FieldIssue[] = []
  const seen = new Set<string>()
  const patterns = [/「([^」]{1,20})」/g, /\b([A-Za-z][A-Za-z0-9 _-]{1,24})\s*(?:列|字段)/g]
  for (const pattern of patterns) {
    for (const match of line.matchAll(pattern)) {
      const name = match[1].trim()
      if (name === '' || fields.has(name) || seen.has(name)) continue
      if (NOT_A_FIELD.test(name)) continue
      // 含非 ASCII 字符（中文、中文标点）的「」内容不是字段名
      if (/[^\x20-\x7E]/.test(name)) continue
      seen.add(name)
      issues.push({
        field: name,
        context: line.length > 90 ? `${line.slice(0, 90)}…` : line,
      })
    }
  }
  return issues
}

/** 该行是否在写算式（派生统计允许，但要求有锚点） */
function isFormulaLine(line: string): boolean {
  return /[=＝]|÷|×|\/\s*\d|相加|合计为|除以|之和/.test(line)
}

/**
 * 从摘要里抽出「标签 → 数值」：分组聚合的每一行（`- West：725,457.93（31.6%），3203 行`）。
 * 关系校验用它来实算「A 是 B 的几倍」。
 */
/**
 * 提取「标签 → 数值」映射，供关系校验实算「A 是 B 的几倍」。
 *
 * 导出是为了契约测试：下面把它重构成提取器列表时，必须保证 50 个样本的
 * 提取结果与重构前逐条一致——那是"重构不改行为"的唯一可信证据。
 *
 * 两种形态都要收：
 *  ① 「- 标签：数字」（列统计、附加表概要）
 *  ② **分组段**「- Consumer：合计 1,161,401.34（50.6%），5191 行，单组均值 223.73」
 *
 * ② 此前被漏掉了：旧正则要求冒号后直接是数字，而分组段冒号后是「合计」二字。
 * 后果是报告里最常比较的一批对象（各分组的合计 / 占比 / 单组均值）完全无法校验——
 * 关系校验只能验跨列的派生量，分组之间说反了方向也查不出来。
 *
 * 派生值（占比 / 单组均值）用「标签·种类」做 key，与合计数分开存：
 * 拿合计数去验「Consumer 的单组均值高于 Corporate」必然算错，必须分开。
 */
/* -----------------------------------------------------------------------------
 * 提取器列表：一行 brief → 若干「标签·种类 → 值」条目。
 *
 * 为什么从一串 if-continue 改成列表：原结构里每个分支都可能 `continue`，
 * 于是**改一个分支就改变后面所有分支的输入**，而副作用总在另一类数据形态上
 * 才暴露。这个会话里因此回归了四次——
 *   · 负向前查修「2015 被当标签值」，让月度行的「2016」被 [\d,]+ 咬住；
 *   · 允许无占比行进 grouped 修 dots，让 superstore 的 West 被 Profit 覆盖；
 *   · 段标题那道 continue 放在环比提取之后，让环比 / 同比整段失效；
 *   · pairByMetric 修跨指标误报，又让"成对全部相等"时漏 5 条。
 *
 * 列表化之后：新增提取器只影响自己，`test` 不认的行别的提取器照旧处理。
 * 判据与原分支**逐字一致**（含负向前查、量词排除、占比可选），
 * 50 个样本 2507 条提取结果由契约测试对照基线，证明重构不改行为。
 * -------------------------------------------------------------------------- */

/** 提取器产出的一条 */
interface ExtractItem {
  key: string
  value: number
  /** 覆盖段的指标名（环比 / 同比用自己的，不跟着分组段走） */
  metric?: string
}

interface Extractor {
  /** 这一行是不是我负责的形态 */
  test: (line: string) => boolean
  /** 产出条目（一行可能产多条，如年度 × 维度段有多个「组·年」） */
  extract: (line: string, metric: string) => ExtractItem[]
}

const MOM = /^\s*((?:19|20)\d{2}-\d{2})\s*环比[：:]\s*([+-]?[\d.]+)\s*%/
const YOY = /^\s*((?:19|20)\d{2})\s*年同比[：:]\s*([+-]?[\d.]+)\s*%/
/**
 * 年度 / 月度 × 维度段的两种单元格，**分成两个正则、不合并**。
 *
 * 实测合并踩过：图省事写成一个 `((?:19|20)\d{2}(?:-\d{2})?)\s*(?:年\s*)?…`，
 * 把年度的「年」字变成了可选——于是 car_crashes 的「9.08…：1999 999999999」、
 * housing 的「<1H OCEAN：1982 76.7」这些**没有「年」字的行**也被提取，
 * 契约测试报出 3 个样本各多 2 条。原来的两个正则各管一种形态，
 * 年度的那条要求「年」字，那不是多余的严格。
 */
const PERIOD_MONTH = /((?:19|20)\d{2}-\d{2})\s+([\d,]+(?:\.\d+)?)/g
/** 全体口径的月度汇总行（不以 `- ` 开头，「期维度」抓不到的那类） */
const MONTHLY_SUMMARY = /^\s*按月汇总/
const PERIOD_YEAR = /((?:19|20)\d{2})\s*年\s*([\d,]+(?:\.\d+)?)/g
/** 「- 标签：数字」，量词（个 / 行 / 列 / 项 / 条 / 次 / 年）表示计数，不是值 */
const SIMPLE =
  /^-\s*([^：:]+)[：:]\s*([+-]?[\d,]+(?:\.\d+)?)(?![\d-])\s*(个|行|列|项|条|次|年)?/
const RATIO = /^-\s*([^：:]+)[：:]\s*利润率\s*([\d.]+)\s*%/
/** 分组段。占比**可选**：第二指标段不带占比（`- dots：合计 100,680，394 行`） */
const GROUPED = /^-\s*([^：:]+)[：:]\s*合计\s*([\d,]+(?:\.\d+)?)(?:（([\d.]+)%）)?/
const MEAN = /单组均值\s*([\d,]+(?:\.\d+)?)/

const EXTRACTORS: Extractor[] = [
  {
    // 月度环比：符号在摘要里，方向说反可直接判。行是缩进两空格、不以 `- ` 开头，
    // 所以 test 不要求 `^-`——天然与下面几个隔离，也不会互相 continue。
    name: '环比',
    test: (line) => MOM.test(line),
    extract: (line) => {
      const m = MOM.exec(line)
      if (m === null) return []
      const value = Number(m[2])
      return Number.isFinite(value) ? [{ key: `${m[1]}·环比`, value, metric: '环比' }] : []
    },
  } as Extractor,
  {
    name: '同比',
    test: (line) => YOY.test(line),
    extract: (line) => {
      const m = YOY.exec(line)
      if (m === null) return []
      const value = Number(m[2])
      return Number.isFinite(value) ? [{ key: `${m[1]}·同比`, value, metric: '同比' }] : []
    },
  } as Extractor,
  {
    // 年度 / 月度 × 维度段。**必须在「简单标签」之前求值**：年度行
    // 「- Consumer：2015 年 266,096.88」会被 SIMPLE 命中（量词「年」）而不产出，
    // 但那条 continue 在原结构里会把后面全挡掉——列表化后不再有 continue，
    // 顺序只影响"谁先 put 同一个 key"，而这里的 key 是 `组·年`，与 SIMPLE 的
    // 裸标签不同键，无冲突。保留原顺序只为与基线逐条一致。
    name: '期维度',
    test: (line) => line.startsWith('- ') && label2Of(line) !== '',
    extract: (line) => {
      const label = label2Of(line)
      if (label === '') return []
      const out: ExtractItem[] = []
      for (const m of line.matchAll(PERIOD_MONTH)) {
        const value = Number(m[2].replace(/,/g, ''))
        if (Number.isFinite(value)) out.push({ key: `${label}·${m[1]}`, value })
      }
      for (const m of line.matchAll(PERIOD_YEAR)) {
        const value = Number(m[2].replace(/,/g, ''))
        if (Number.isFinite(value)) out.push({ key: `${label}·${m[1]}`, value })
      }
      return out
    },
  } as Extractor,
  {
    // 全体口径的月度汇总行。它**不以 `- ` 开头**（是段落说明行），所以上面的
    // 「期维度」抓不到——于是 brief 里明明有 2017-01 与 2018-12 的值，报告写
    // 「2017-01 的销售额高于 2018-12」（实际 18,542 < 83,829，说反了）时，
    // 两边都取不到对照物，整条放过。实测踩到：分组口径（`- Consumer：2017-12 …`）
    // 能抓，全体口径完全抓不到。
    //
    // key 用**裸期**（`2017-01`，不带 `·`）：findLabelHit 的派生分支要求报告文本
    // 包含 `·` 前的 label，而句子是「2017-01 的销售额」、不含「月度」二字；
    // 裸 key 才能被 pickNested 按子串命中，且 kind 为 undefined 时两侧
    // `(hitA.kind ?? '') === (hitB.kind ?? '')` 成立，判为可比。
    name: '月度汇总',
    test: (line) => MONTHLY_SUMMARY.test(line),
    extract: (line) => {
      const out: ExtractItem[] = []
      for (const m of line.matchAll(PERIOD_MONTH)) {
        const value = Number(m[2].replace(/,/g, ''))
        if (Number.isFinite(value)) out.push({ key: m[1], value })
      }
      return out
    },
  } as Extractor,
  {
    name: '简单标签',
    test: (line) => SIMPLE.test(line),
    extract: (line) => {
      const m = SIMPLE.exec(line)
      // 量词组有值 = 计数（「- Sales：1167 个，最极端」），不是标签值
      if (m === null || m[3] !== undefined) return []
      const value = Number(m[2].replace(/,/g, ''))
      const label = m[1].trim()
      return label !== '' && Number.isFinite(value) ? [{ key: label, value }] : []
    },
  } as Extractor,
  {
    name: '利润率',
    test: (line) => RATIO.test(line),
    extract: (line) => {
      const m = RATIO.exec(line)
      if (m === null) return []
      const label = m[1].trim()
      const value = Number(m[2])
      return label !== '' && Number.isFinite(value) ? [{ key: `${label}·利润率`, value }] : []
    },
  } as Extractor,
  {
    name: '分组合计',
    test: (line) => {
      const m = GROUPED.exec(line)
      return m !== null && m[1].trim() !== ''
    },
    extract: (line) => {
      const m = GROUPED.exec(line)
      if (m === null) return []
      const label = m[1].trim()
      if (label === '') return []
      const out: ExtractItem[] = []
      const total = Number(m[2].replace(/,/g, ''))
      if (Number.isFinite(total)) out.push({ key: label, value: total })
      if (m[3] !== undefined) {
        const share = Number(m[3])
        if (Number.isFinite(share)) out.push({ key: `${label}·占比`, value: share })
      }
      return out
    },
  } as Extractor,
  {
    // 单组均值**自己取标签**：原实现它挂在 grouped 分支里、用 grouped 的 label，
    // 于是 grouped 不匹配时（`if (grouped === null) continue`）它也被挡掉。
    // 独立后从行首自己取，不再依赖别的分支是否放过这一行。
    name: '单组均值',
    test: (line) => line.startsWith('- ') && MEAN.test(line),
    extract: (line) => {
      const label = /^-\s*([^：:]+)[：:]/.exec(line)?.[1].trim() ?? ''
      const m = MEAN.exec(line)
      if (label === '' || m === null) return []
      const value = Number(m[1].replace(/,/g, ''))
      return Number.isFinite(value) ? [{ key: `${label}·单组均值`, value }] : []
    },
  } as Extractor,
]

/** 标签的一个取值，连同它来自哪个指标段（Sales / Profit / …） */
interface LabelEntry {
  /** 段标题里的指标名；非分组段留空 */
  metric: string
  value: number
}

/**
 * 按指标把两边的取值**成对**：A 的 Sales 值与 B 的 Sales 值比，A 的 Profit
 * 与 B 的 Profit 比，不跨指标。
 *
 * 为什么不能做笛卡尔积：实测完全跨指标比会让方向"碰巧成立"——
 * Corporate 的 Sales(706,146) 大于 Consumer 的 Profit(134,119)，于是
 * 「Corporate 低于 Consumer」被放过，而两个指标**内部**都说反了。
 * 那一下把最核心的方向检查废掉了。
 *
 * 指标集不相交时（一边来自列统计、一边来自分组段）才退回全组合——
 * 那时没有可配对的指标，只能宽容。
 *
 * **成对全部相等时也退回**：实测 flights 的 January 只有一个指标段(23454)、
 * March 有两个(23454 / 3242)，共享的那个恰好同值 → 按指标比只剩
 * (23454, 23454) 一对、毫无区分度 → `comparable` 判"不可比"整条跳过，
 * 而 3242 那个口径下明明说得反。fmri 的 s13(684 / 0.29) vs s5(684) 同理。
 * 退回全组合不影响防误报的主目标：成对**有**区分度时仍按指标比，
 * 不会跨指标让方向"碰巧成立"（那是 Corporate-Sales vs Consumer-Profit 那条）。
 */
function pairByMetric(a: LabelEntry[], b: LabelEntry[]): [number, number][] {
  const shared = a.filter((x) => b.some((y) => y.metric === x.metric && x.metric !== ''))
  if (shared.length > 0) {
    const pairs = shared.map(
      (x) => [x.value, b.find((y) => y.metric === x.metric)!.value] as [number, number],
    )
    if (pairs.some(([x, y]) => x !== y)) return pairs
  }
  return a.flatMap((x) => b.map((y) => [x.value, y.value] as [number, number]))
}

export function extractLabelValues(brief: string): Map<string, LabelEntry[]> {
  // **一个标签可以对应多个值**，全部留着。
  //
  // 为什么不能只留一个：brief 会为**每个数值列**各生成一段分组聚合——
  // superstore 里 `- West：合计 725,457.93（31.6%）`（Sales 段）与
  // `- West：合计 108,733.42`（Profit 段）并存。报告写「West ÷ South 1.85 倍」
  // 时指的是 Sales 口径（实算正是 1.85），而程序从行本身看不出在说哪个指标
  // （指标名只在段标题里）。
  //
  // 试过并否掉的三种做法：
  //  · **后者覆盖前者**（Map 的原生行为）→ West 变成 Profit 的 108,733.42，
  //    一份如实报告被误报成「实际 2.32 倍」。
  //  · **同名不同值就整体剔除** → superstore 的 Consumer / Corporate 全退，
  //    百分比漏检从 1 条涨到 50 条。
  //  · **按"有无占比"定优先级取一个** → 多数样本有多个数值列、每列都带占比，
  //    同优先级照样冲突，覆盖率掉到 193/230。
  //
  // 现行做法：值全部留下，校验时**任一口径与报告说法相符就放过**，
  // 全部不符才报。漏掉的只是"在 A 口径下说反、B 口径下碰巧对"那种，
  // 而程序无法确定口径——宽容是唯一不误报的选择。
  const map = new Map<string, LabelEntry[]>()
  // **值必须记住自己来自哪个指标段**（Sales / Profit / …）。
  // 只留值不留下处，比较时就会跨指标做笛卡尔积——实测那会让方向"碰巧成立"：
  // Corporate 的 Sales(706,146) 大于 Consumer 的 Profit(134,119)，
  // 于是「Corporate 低于 Consumer」被放过，而两个指标**内部**都说反了。
  // 成对比较（A 的 Sales 与 B 的 Sales 比）才抓得到。
  const put = (key: string, value: number, metric: string) => {
    const list = map.get(key)
    if (list === undefined) {
      map.set(key, [{ metric, value }])
      return
    }
    if (!list.some((item) => item.metric === metric && Math.abs(item.value - value) < 1e-9)) {
      list.push({ metric, value })
    }
  }
  let metric = ''
  for (const line of brief.split(/\r\n|\r|\n/)) {
    const trimmed = line.trim()
    // 段标题 → 当前指标名。**不再 continue**：数据行由各提取器自己用 `^-`
    // 判断，标题行天然不会被它们匹配（见 EXTRACTORS 的 test）。
    if (!trimmed.startsWith('- ')) {
      const head = /分组求和[（(]([^，,）)]+)/.exec(trimmed)
      if (head !== null) metric = head[1].trim()
    }
    // **每个提取器独立判断，互不 continue、不依赖求值顺序。**
    for (const extractor of EXTRACTORS) {
      if (!extractor.test(trimmed)) continue
      for (const item of extractor.extract(trimmed, metric)) {
        put(item.key, item.value, item.metric ?? metric)
      }
    }
  }
  return map
}

/**
 * 派生量词：片段里出现这些词时，说明比较的对象是**派生值**（单行均值、占比、利润率…），
 * 而摘要的标签表只存原始合计数——拿合计数去验算必然算错。
 * 实例：「East 的单行均值反而高出 West 5.3%」比的是 238.4 ÷ 226.5，不是区合计。
 *
 * **四位数年份也算派生词**：「Technology 2018 年的销售额低于 2015 年」比的是
 * 年度 × 维度段里的「Technology·2018」与「Technology·2015」，不是全期合计。
 * 不认年份的后果是走原始标签分支取到合计数、kind 为 undefined，
 * 跨年方向的桥接因此不触发——实测句子写反了也没抓到。
 */
const DERIVED_NOUN =
  /均值|单行|平均|中位数|客单价|人均|环比|同比|利润率|占比|增长率|完成率|转化率|折扣率|(?:19|20)\d{2}\s*年|(?:19|20)\d{2}-\d{2}/

/** 片段是否在谈派生值（是则不参与关系校验） */
function isDerivedPhrase(text: string): boolean {
  return DERIVED_NOUN.test(text)
}

/**
 * 派生值 key 的种类 → 片段里可能出现的说法。
 * 「单组均值」在报告里常简写成「均值」「单均」，都要能认。
 */
const DERIVED_KIND_WORDS: Record<string, string[]> = {
  占比: ['占比', '比例', '份额'],
  单组均值: ['单组均值', '单均', '均值', '平均'],
  // 双指标派生段给的是「利润率 N%（算式）」，报告里会说「A 的利润率高于 B」。
  // 上一轮这类断言完全查不了（摘要里没有利润率），只能靠语义审查。
  利润率: ['利润率', '毛利', '收益率'],
}

/**
 * 从一段文本里找它指的是哪个标签。
 *
 * 为什么不直接用正则捕获组当标签名：报告写的是「West 区销售额 725,457.93 元，
 * 是 South 区（391,721.9 元）的 2.5 倍」——捕获组里混着指标名和数字，
 * 精确匹配必然失败。改成在片段里找**恰好出现一次**的标签：
 * 「West 区销售额 725,457.93 元」只含 West 一个标签 → 命中；
 * 同时含 West 和 East 的片段不校验（无法确定指谁，宁可放过）。
 *
 * **派生片段单独一路**：片段谈的是「X 的单组均值 / 占比」时，匹配「X·种类」条目，
 * 不匹配 X 的合计数——拿合计数验单均必然算错（旧实现直接放过这类片段，
 * 于是分组之间方向说反也查不出来；现在能查了）。
 */
function findLabelIn(labels: Map<string, LabelEntry[]>, text: string): LabelEntry[] | undefined {
  return findLabelHit(labels, text)?.values
}

/** 标签命中：值（可能多个，见 extractLabelValues）+ 种类 */
interface LabelHit {
  /** 组名或标签名（年度 × 维度段的省略写法要靠它补全 b） */
  label: string
  /** 该标签的所有候选取值，各带指标名（用于按指标成对比较） */
  values: LabelEntry[]
  kind?: string
}

function findLabelHit(
  labels: Map<string, LabelEntry[]>,
  text: string,
  /** 省略写法继承：A 是「X 的占比」而 B 只写「Y」时，按占比取 Y */
  fallbackKind?: string,
): LabelHit | undefined {
  // **省略写法优先**：「Corporate 的占比高于 Consumer」——后半句没重复"占比"，
  // 中文里这样写最自然。调用方传了 fallbackKind（说明正在比派生值）时，
  // 必须先按那个种类取 B；否则会走到下面的原始标签分支，取到 Consumer 的
  // 合计数——与占比不可比 → 整条放过，方向说反就查不出来（实测踩过）。
  if (fallbackKind !== undefined) {
    const inherited = [...labels.entries()].filter(([key]) => {
      const separator = key.indexOf('·')
      if (separator === -1) return false
      return key.slice(separator + 1) === fallbackKind && text.includes(key.slice(0, separator))
    })
    if (inherited.length === 1) {
      return { label: inherited[0][0].split('·')[0], values: inherited[0][1], kind: fallbackKind }
    }
  }
  if (isDerivedPhrase(text)) {
    // 片段里点了名具体的「期」（年份或年月）时，只认那一期。
    // 为什么必须收窄：一个组在摘要里同时有 `Technology·2015`、`Technology·2016`…
    // 与 `Technology·2017-06`…，而「Technology」和「2017-06」在同一片段里都会出现。
    // 不收窄的话两个条目都命中 → hits.length === 2 → 返回 undefined → 整条放过。
    // 实测「Technology 2018 年的销售额低于 2015 年」靠比较词把两个年份分到了
    // 不同片段才侥幸能查；写成「2018 年的 Technology 低于 2015 年」时两边同片段，
    // 不收窄就查不了。过滤后为空则回落到不收窄（不因这条更严格而漏掉）。
    const periods = [...new Set([...text.matchAll(/(?:19|20)\d{2}(?:-\d{2})?/g)].map((m) => m[0]))]
    const matchPeriod = (entries: [string, LabelEntry[]][]) => {
      if (periods.length === 0) return entries
      const narrowed = entries.filter(([key]) => periods.includes(key.slice(key.indexOf('·') + 1)))
      return narrowed.length > 0 ? narrowed : entries
    }
    const hits = matchPeriod(
      [...labels.entries()].filter(([key]) => {
        const separator = key.indexOf('·')
        if (separator === -1) return false
        const label = key.slice(0, separator)
        const kind = key.slice(separator + 1)
        const words = DERIVED_KIND_WORDS[kind] ?? [kind]
        return text.includes(label) && words.some((word) => text.includes(word))
      }),
    )
    if (hits.length === 1) {
      const separator = hits[0][0].indexOf('·')
      return { label: hits[0][0].slice(0, separator), values: hits[0][1], kind: hits[0][0].slice(separator + 1) }
    }
    // **派生分支查不到就回落到普通标签**（仅当没有 fallbackKind，见下）。
    //
    // 为什么必须回落：`isDerivedPhrase` 把四位数年份也算派生词（为了认
    // 「Technology 2018 年低于 2015 年」），而**「按年汇总」段的标签本身就叫
    // 「1949 年」**——于是任何涉及它的句子都进这个分支，而派生分支只找带 `·`
    // 的 key（`Technology·2018` 那种），`1949 年` 永远找不到 → 返回 undefined
    // → 整条放过。全量审计里 36 条「方向说反」漏检全出自这个原因。
    //
    // 为什么限定 fallbackKind === undefined：`findLabelHit(labels, '2015 年', '2018')`
    // 这种调用是在做「A 的占比高于 B」的省略继承，或等着跨期桥接补全 b。
    // 那时若回落拿到 `2015 年`（全量年度值），会与 A 的 `Technology·2018`
    // （分组年度值）口径不一致地比下去，而原本该发生的桥接被跳过。
    if (fallbackKind === undefined) {
      const plain = pickNested([...labels.entries()].filter(([label]) => !label.includes('·')), text)
      if (plain !== undefined) return { label: plain[0], values: plain[1] }
    }
  } else {
    const plain = pickNested([...labels.entries()].filter(([label]) => !label.includes('·')), text)
    if (plain !== undefined) return { label: plain[0], values: plain[1] }
  }
  return undefined
}

/**
 * 从命中的标签里挑出**该指的那个**，挑不出返回 undefined（宁可放过）。
 *
 * 两个规则，缺一不可：
 *
 * ① **嵌套取最长**。实测盲区：diamonds 有单字母颜色等级 I / E / F…，而
 * `'Ideal'.includes('I')` 为真——text='Ideal' 同时命中 `Ideal` 与 `I`，
 * hits.length === 2 → 整条放过，倍数 / 百分比 / 方向全部查不了。
 * 全量审计里 9 条倍数错、20 条百分比错出自这类样本（`'Very Good'` 含
 * `'Good'` 同理）。判据是「最长者包含其余每一个」，不是单纯取最长。
 *
 * ② **并列则放过**。text 里同时出现 West 与 East 时，两者不互为子串，
 * 无法确定这一句在指谁——原设计「宁可放过」的保护必须留着。
 */
function pickNested(entries: [string, LabelEntry[]][], text: string): [string, LabelEntry[]] | undefined {
  const hits = entries.filter(([label]) => text.includes(label))
  if (hits.length === 0) return undefined
  if (hits.length === 1) return hits[0]
  const longest = hits.reduce((best, item) => (item[0].length > best[0].length ? item : best))
  const nested = hits.every(([label]) => longest[0].includes(label))
  return nested ? longest : undefined
}

/**
 * 关系校验：报告说「A 是 B 的 N 倍」「A 比 B 高 N%」时，用摘要里的两个标签值实算一遍。
 *
 * 为什么单查数字不够：数字可能都确实来自摘要，但模型会在它们之间强加一个不存在的关系
 * （"West 是 South 的 2.5 倍"——两个数都对，倍数错）。这类错误读者最难察觉。
 */
function checkRelations(line: string, labels: Map<string, LabelEntry[]>): RelationIssue[] {
  if (labels.size < 2) return []
  const issues: RelationIssue[] = []

  // 「…是…的 N 倍」：捕获组放宽到 24 字，标签由 findLabelIn 在片段里定位
  const ratio = /(.{1,40}?)\s*是\s*(.{1,40}?)\s*的\s*([\d.]+)\s*倍/.exec(line)
  if (ratio) {
    const a = findLabelIn(labels, ratio[1])
    const b = findLabelIn(labels, ratio[2])
    const claimed = Number(ratio[3])
    // 按指标成对算（见 pairByMetric）：任一对算得通就放过，全不对才报
    const matched =
      a !== undefined && b !== undefined
        ? pairByMetric(a, b).some(([av, bv]) => {
            if (bv === 0) return false
            const expected = av / bv
            return Math.abs(expected - claimed) <= Math.max(expected * 0.01, 0.01)
          })
        : false
    if (a !== undefined && b !== undefined && !matched && b[0].value !== 0) {
      const expected = a[0].value / b[0].value
      issues.push({
        context: line.length > 90 ? `${line.slice(0, 90)}…` : line,
        claimed: `${ratio[3]} 倍`,
        expected: `${expected.toFixed(2)} 倍`,
        pair: `${ratio[1].trim()} ÷ ${ratio[2].trim()}`,
      })
    }
  }

  // 「A 比 B 高 / 低 N%」与「A 高出 / 低于 B N%」
  // 比较词单独捕获：除了验百分比数值，还要验**方向**（见下方方向校验）。
  // 两种语序的捕获组位置**不同**，必须分开取——
  // 「A 比 B 高 N%」是 [A, B, 词, N]，「A 高出 B N%」是 [A, 词, B, N]。
  // （旧实现用 diff[3] 取 B，语序一取到的是比较词，findLabelIn 返回 undefined，
  //   整条校验被静默跳过——方向说反因此漏跑。）
  const patternA = /(.{1,40}?)\s*比\s*(.{1,40}?)\s*(高出|低于|高|低|多|少)(?:出|了)?\s*([\d.]+)\s*%/.exec(line)
  const patternB = /(.{1,40}?)\s*(高出|低于)\s*(.{1,40}?)\s*([\d.]+)\s*%/.exec(line)
  const diff =
    patternA !== null
      ? { left: patternA[1], right: patternA[2], word: patternA[3], value: patternA[4] }
      : patternB !== null
        ? { left: patternB[1], right: patternB[3], word: patternB[2], value: patternB[4] }
        : undefined
  if (diff) {
    const hitA = findLabelHit(labels, diff.left)
    const hitB = findLabelHit(labels, diff.right)
    // **口径必须一致**：一边是单组均值、一边是合计数时，两者不可比。
    // 实测误报——「Home Office 的单组均值高于 Consumer」拿 240.97 与 Consumer 的
    // 合计数 1,161,401.34 比，方向判反。宁可放过，不能错判。
    const sameCaliber = hitA !== undefined && hitB !== undefined && (hitA.kind ?? '') === (hitB.kind ?? '')
    // 多口径宽容：任一组 (a, b) 让百分比成立就放过（同 ratio 校验）
    const claimed = Number(diff.value)
    const pctOk =
      hitA !== undefined &&
      hitB !== undefined &&
      pairByMetric(hitA.values, hitB.values).some(([a, b]) => {
        if (b === 0) return false
        const expected = Math.abs(((a - b) / b) * 100)
        return Math.abs(expected - claimed) <= Math.max(expected * 0.02, 0.2)
      })
    if (sameCaliber && !pctOk && hitB!.values[0].value !== 0) {
      const a = hitA!.values[0].value
      const b = hitB!.values[0].value
      const expected = Math.abs(((a - b) / b) * 100)
      issues.push({
        context: line.length > 90 ? `${line.slice(0, 90)}…` : line,
        claimed: `${diff.value}%`,
        expected: `${expected.toFixed(1)}%`,
        pair: `${diff.left.trim()} vs ${diff.right.trim()}`,
      })
      // 方向校验在下面单独做（它即使百分比对得上也要查）
      // **方向校验**：百分比对得上，方向也可能是反的。「A 比 B 高 15.8%」而 a < b，
      // 是两个数都在摘要里、百分比也算对了、结论却说反了——读者最难察觉的一类错。
      // 实测踩过：写成「Corporate 利润段排后位」，而它 13.0% 实际高于 Consumer
      // 的 11.5%；三个校验器（数字溯源 / 算式 / 关系）全部放行。
      const wantsHigher = diff.word === '高出' || diff.word === '高' || diff.word === '多'
      const wantsLower = diff.word === '低于' || diff.word === '低' || diff.word === '少'
      // 方向也多口径宽容：任一组方向与报告一致就放过。
      // 全部口径方向都反才报——那是无论按哪个指标算都说反了，确定的错。
      const dirOk =
        (wantsHigher && pairByMetric(hitA!.values, hitB!.values).some(([a, b]) => a > b)) ||
        (wantsLower && pairByMetric(hitA!.values, hitB!.values).some(([a, b]) => a < b))
      if ((wantsHigher || wantsLower) && !dirOk) {
        issues.push({
          context: line.length > 90 ? `${line.slice(0, 90)}…` : line,
          claimed: `${diff.left.trim()} ${diff.word} ${diff.right.trim()}`,
          expected: `实算 ${diff.left.trim()} = ${hitA!.values[0].value}、${diff.right.trim()} = ${hitB!.values[0].value}，方向说反了`,
          pair: `${diff.left.trim()} vs ${diff.right.trim()}`,
        })
      }
    }
  }

  // **环比 / 同比的方向与数值**：「2018-12 环比下降 29.2%」「2016 年同比增长 9.2%」。
  //
  // 与上面两类校验的差别：那两个要拉两个标签相比，而环比 / 同比的**符号就在摘要里**
  // （brief 的月度环比段与年度同比段都带 + / -），所以方向说反可以直接判，
  // 数值对不对也能直接比。
  //
  // 此前这两项**双向失效**：brief 里没有环比数据（年度同比有但不带「同比」二字、
  // 且行首是缩进不是 `- `，提取不到），报告写了之后关系校验与数字溯源都放过。
  // 实测「2018-12 环比上升 29.2%」（真实是 -29.2%）与完全编造的「环比上升 99.9%」，
  // 两条都能大摇大摆地留在报告里。
  //
  // 只认明确的方向词：「上升 / 增长 / 提高 / 上涨 / 增加」对「下降 / 回落 /
  // 降低 / 下滑 / 减少」。「收窄 / 扩大」不进来——它们形容的是差值或
  // 幅度而不是序列本身的方向，同一个数两种说法都可能成立。
  const RISE = '上升|增长|提高|上涨|增加'
  const FALL = '下降|回落|降低|下滑|减少'
  // 期与「环比 / 同比」的相对顺序两种都认：中文里「2018-12 环比下降」与
  // 「环比看，2018-12 下降」都常见。中间允许夹着指标名（「的销售额」）。
  // 期与词之间的空格必须容忍（`\s*`）——实测漏了它，三种「期在词前」的
  // 写法全部匹配不上，而「期在词后」那种有 `\s*` 就侥幸过了。
  const periodPatterns: { re: RegExp; kind: string }[] = [
    {
      re: new RegExp(
        `((?:19|20)\\d{2}-\\d{2})\\s*(?:的\\S{0,8}?)?\\s*环比\\s*(${RISE}|${FALL})\\s*([\\d.]+)\\s*%`,
      ),
      kind: '环比',
    },
    {
      re: new RegExp(
        `((?:19|20)\\d{2})\\s*年\\s*(?:的\\S{0,8}?)?\\s*同比\\s*(${RISE}|${FALL})\\s*([\\d.]+)\\s*%`,
      ),
      kind: '同比',
    },
    {
      // 期在词后：「环比看，2018-12 下降 29.2%」。方向词紧跟期，词在前面。
      re: new RegExp(
        `(?:环比|同比)(?:看|来|看，|而言)?[，,]?\\s*((?:19|20)\\d{2}-\\d{2})\\s*(${RISE}|${FALL})\\s*([\\d.]+)\\s*%`,
      ),
      kind: '环比',
    },
  ]
  // **必须遍历一行里的全部匹配**，不能只取第一个。
  // 实测踩过：一句「2018-11 环比下降 11.5%，2018-12 环比下降 29.2%」里两条环比
  // 在同一行，用 exec 只验到第一条（方向是对的），第二条即使写反也整条放过。
  // 环比天生是一串连续出现（讲连续回落 / 连续上升必写多个），这个坑一定会踩到。
  for (const { re, kind } of periodPatterns) {
    // matchAll 要求带 g 标志；每条断言单独建，避免复用同一个 RegExp 对象
    // （带 g 的正则lastIndex 会在多次 exec 间串味）
    const scan = new RegExp(re.source, `${re.flags}g`)
    for (const claim of line.matchAll(scan)) {
      const context = line.length > 90 ? `${line.slice(0, 90)}…` : line
      const entries = labels.get(`${claim[1]}·${kind}`)
      // **期没有依据时报，不静默**。原实现这里 `continue`，于是
      // 「2016-05 环比上升 66.6%」这类断言在 brief 完全没有该月环比时
      // 整条逃过（攻击性测试实测绕过）。静默比误报更危险——
      // 读者以为验过了，其实程序连依据都没找到。
      // 报成「疑似」而非「确定」：期的写法可能有差异（2017/05 vs 2017-05），
      // 那种是漏认不是编造，提示读者去核对比直接放过有用。
      if (entries === undefined) {
        issues.push({
          context,
          claimed: `${claim[1]} ${kind}${claim[2]} ${claim[3]}%`,
          expected: `摘要里没有 ${claim[1]} 的${kind}数据，这个变化率没有依据`,
          pair: `${claim[1]} ${kind}`,
        })
        continue
      }
      const stored = entries[0].value
      const claimed = Number(claim[3])
      if (!Number.isFinite(claimed)) continue
      const wantsRise = new RegExp(RISE).test(claim[2])
      const wantsFall = new RegExp(FALL).test(claim[2])
      // 方向说反：摘要里这个期是负的，报告说上升（或反之）
      if ((wantsRise && stored < 0) || (wantsFall && stored > 0)) {
        issues.push({
          context,
          claimed: `${claim[1]} ${kind}${claim[2]} ${claim[3]}%`,
          expected: `摘要里 ${claim[1]} ${kind}是 ${stored >= 0 ? '+' : ''}${stored.toFixed(1)}%，方向说反了`,
          pair: `${claim[1]} ${kind}`,
        })
        continue
      }
      // 方向对但数值不符：|摘要值| 与报告写的百分比比
      if (Math.abs(Math.abs(stored) - claimed) > Math.max(Math.abs(stored) * 0.02, 0.2)) {
        issues.push({
          context,
          claimed: `${claim[3]}%`,
          expected: `${Math.abs(stored).toFixed(1)}%`,
          pair: `${claim[1]} ${kind}`,
        })
      }
    }
  }

  // **纯方向断言**（不带百分比）：「A 高于 B」「A 低于 B」「A 领先 B」。
  // 这是上一类错的常见形态，而且更隐蔽——句子里只有标签没有数字，
  // 数字溯源完全无从判断，只能靠这里验。
  // 终止符**不含空格**：标签名本身可能含空格（"Home Office"），
  // 用 `\s` 终止会把第三组截成「Home」→ 查不到标签 → 整条放过。
  const pure =
    /(.{1,40}?)\s*(高于|低于|领先|落后于|多于|少于)\s*(.{1,40}?)(?:[。，、；！？]|$)/.exec(line)
  if (pure) {
    const hitA = findLabelHit(labels, pure[1])
    let hitB = findLabelHit(labels, pure[3], hitA?.kind)
    // **跨年省略写法**：「Technology 2018 年低于 2015 年」——后半句只留年份、省略了
    // 组名，按字面取不到任何标签。用 A 的组名 + b 文本里的年份补一个 key。
    // 不补的后果是跨年方向完全验不了（实测踩过：句子写反了也没抓到）。
    // **跨期省略写法**：「Technology 2017-06 低于 2017-05」——后半句只留期、省略了
    // 组名，按字面取不到任何标签。用 A 的组名 + b 文本里的期补一个 key。
    // 不补的后果是跨期方向完全验不了（实测踩过：句子写反了也没抓到）。
    // 年月优先于年份：`2017-06` 也含 `2017`，先取年份会补出 `Technology·2017`
    // ——摘要里没有这个 key，桥接静默失败。
    if (
      hitB === undefined &&
      hitA !== undefined &&
      hitA.kind !== undefined &&
      /^(?:(?:19|20)\d{2}|(?:19|20)\d{2}-\d{2})$/.test(hitA.kind)
    ) {
      const bPeriod =
        /((?:19|20)\d{2}-\d{2})/.exec(pure[3])?.[1] ?? /((?:19|20)\d{2})\s*年/.exec(pure[3])?.[1]
      if (bPeriod !== undefined) {
        const bridged = labels.get(`${hitA.label}·${bPeriod}`)
        if (bridged !== undefined) hitB = { label: hitA.label, values: bridged, kind: bPeriod }
      }
    }
    // 口径一致才比（与上方 diff 同理）：一边单组均值、一边合计数时不可比。
    // **跨年比较例外**：a 是「Technology·2018」、b 是「Technology·2015」，
    // kind 不同（年份不同）恰恰是跨年比较该有的形态，必须放行——
    // 否则桥接补全了 b 也会被这道检查挡掉，实测跨年方向明明说反了却没报。
    // 跨期（年份或年月）比较：a 是「Technology·2017-06」、b 是「Technology·2017-05」，
    // kind 不同恰恰是跨期比较该有的形态，必须放行——否则桥接补全了 b 也会被这道
    // 检查挡掉。两种粒度分开判：年份比年份、年月比年月；一 year 一月不混（那是
    // 拿月度值与全年值比，口径不一致）。
    const PERIOD = /^(?:(?:19|20)\d{2}|(?:19|20)\d{2}-\d{2})$/
    const isMonth = (kind: string) => kind.includes('-')
    const bothPeriods =
      hitA !== undefined &&
      hitB !== undefined &&
      hitA.kind !== undefined &&
      hitB.kind !== undefined &&
      PERIOD.test(hitA.kind) &&
      PERIOD.test(hitB.kind) &&
      isMonth(hitA.kind) === isMonth(hitB.kind)
    const comparable =
      hitA !== undefined &&
      hitB !== undefined &&
      ((hitA.kind ?? '') === (hitB.kind ?? '') || bothPeriods) &&
      // **任一组取值不同就可比**。写成 values[0] !== values[0] 是多值化时
      // 漏改的：实测 flights 的 January(23454) 与 March(23454 / 3242) 第一个
      // 值恰好相同，被判"相等不可比"整条跳过，而 3242 那个口径下明明说得反。
      pairByMetric(hitA.values, hitB!.values).some(([a, b]) => a !== b)
    if (comparable) {
      const wantsHigher = pure[2] === '高于' || pure[2] === '领先' || pure[2] === '多于'
      const wantsLower = pure[2] === '低于' || pure[2] === '落后于' || pure[2] === '少于'
      // 多口径宽容（同 diff）：任一组方向与报告一致就放过，全部口径都说反才报
      const pairs = pairByMetric(hitA!.values, hitB!.values)
      const dirOk =
        (wantsHigher && pairs.some(([a, b]) => a > b)) ||
        (wantsLower && pairs.some(([a, b]) => a < b))
      if ((wantsHigher || wantsLower) && !dirOk) {
        issues.push({
          context: line.length > 90 ? `${line.slice(0, 90)}…` : line,
          claimed: `${pure[1].trim()} ${pure[2]} ${pure[3].trim()}`,
          expected: `实算 ${pure[1].trim()} = ${hitA!.values[0].value}、${pure[3].trim()} = ${hitB!.values[0].value}，方向说反了`,
          pair: `${pure[1].trim()} vs ${pure[3].trim()}`,
        })
      }
    }
  }

  return issues
}

export interface NumberIssue {
  /** 报告里出现的原始数字写法 */
  value: string
  /** 该数字所在的句子（截断到 80 字） */
  context: string
  /** 算式内的数字 → 'formula'；普通行 → 'unsourced' */
  kind: 'unsourced' | 'formula'
}

export interface ArithmeticError {
  /** 算式原文（截断） */
  context: string
  /** 报告里写的结果 */
  claimed: string
  /** 实际算出来的结果 */
  expected: number
}

export interface RelationIssue {
  /** 报告里的原话（截断） */
  context: string
  /** 报告声称的关系，如「1.85 倍」「+12.4%」 */
  claimed: string
  /** 用摘要里的数实际算出来的结果 */
  expected: string
  /** 参与计算的两个对象 */
  pair: string
}

export interface FieldIssue {
  /** 报告里提到的、数据里不存在的名字 */
  field: string
  context: string
}

export interface VerificationResult {
  /** 报告里参与校验的数字个数 */
  checked: number
  /** 普通行里摘要找不到的数字（疑似编造） */
  unsourced: NumberIssue[]
  /** 算式里摘要找不到的数字（可能是合法派生，需人工确认） */
  formula: NumberIssue[]
  /** 算式算不通的（确定是错，不是疑似） */
  arithmetic: ArithmeticError[]
  /** 关系算不通：报告说「A 是 B 的 N 倍」「A 比 B 高 N%」，用摘要实算不一致 */
  relations: RelationIssue[]
  /** 字段名幻觉：报告明确点到数据里不存在的列 */
  fields: FieldIssue[]
  /** 摘要里可引用数字的集合大小（供调试） */
  briefNumbers: number
}

/**
 * 校验报告里的数字是否都能在数据摘要里找到依据。
 *
 * @param report AI 生成的报告全文
 * @param brief  生成该报告时用的数据摘要（buildDatasetBrief 的输出）
 */
/**
 * 隐含算式：报告里「A 是 B 的 Z 倍」「从 A 到 B 增长 Z」这类句子，
 * **算式就写在句子里**，只是没写成 `A ÷ B = Z`。
 *
 * 为什么要有这一层：实测我自己写的 22 份报告被 unsourced 标出 30 处，
 * 逐条反算后**全部是对的**（229.86 ÷ 54.49 = 4.22、28.84 ÷ 8.74 = 3.30、
 * 8,399.98 ÷ 8.74 = 961）——它们只是没写算式。30 个误报的代价是用户对
 * 「疑似编造」脱敏，真正编造的那个混在里面再也找不出来。
 *
 * 三条纪律：
 *   a) **两个操作数必须都在白名单里**。否则可能是一对编造数字互相"验证"，
 *      那比不验更糟——它给错数字盖了一个"已核对"的章。
 *      推论：报告写「1.85 万元」而摘要给「18,542.52」时，换算后仍差 0.23%、
 *      超出容差，于是**不验也不授权**——宁可保留误报，不可放过错数。
 *   b) 只认固定句式。中文里"倍"的用法太活（"翻倍""数倍""成倍增长"），
 *      宁可漏，不可错配。
 *   c) 假设句不验——「假设 A 是 B 的两倍」不是断言（调用方已豁免）。
 */
/** `从` 后面可选的日期前缀：「2017-01 的」「2018/12/3 的」。
 *
 *  **真正防住年份陷阱的是这一段**，不是数字后面的负向断言：它把
 *  「从 2017-01 的 18,542.52 元」里的日期连"的"一起吃掉，操作数才会落到
 *  18,542.52 上。没有它时 `从` 后第一个数字是年份，正则回溯后抓到 `201`
 *  这种碎片当操作数，两个操作数都进不了白名单 → 整句跳过（该授权的不授权）。
 *
 *  曾经在数字后面加过 `(?![-\d/])` 的负向断言想防同一件事——撤销它测试
 *  全绿，说明它完全冗余（真正的防护在这里），而它制造了"已防护"的错觉。
 *  双向验证实测后删掉了：留着无保护的冗余代码比没有更糟。 */
const OPTIONAL_DATE = '(?:(?:19|20)\\d{2}[-/.]\\d{1,2}(?:[-/.]\\d{1,2})?\\s*的?\\s*)?'

const IMPLIED_RATIO =
  new RegExp(
    `([\\d,]+(?:\\.\\d+)?)\\s*(?:万元|亿元|元)?\\s*(?:是|为)` +
      `[^，。；\\d]{0,6}\\s*([\\d,]+(?:\\.\\d+)?)\\s*(?:万元|亿元|元)?\\s*的\\s*([\\d.]+)\\s*倍`,
  )

/** 从 A …到 B …（增长|为|涨幅）Z（倍|%）。
 *  中间部分限长是必要的：不限的话一句话里出现第三个数字就会错配到它身上。
 *  `到|至` 都要认——中文里"反弹至""回升到"两种都说，只认一个会漏掉半句 */
const IMPLIED_FROM_TO =
  new RegExp(
    `从\\s*${OPTIONAL_DATE}([\\d,]+(?:\\.\\d+)?)[^。；]{0,24}?(?:到|至)\\s*` +
      `${OPTIONAL_DATE}([\\d,]+(?:\\.\\d+)?)[^。；]{0,30}?` +
      `(增长|为|是|涨幅|回升)\\s*([\\d.]+)\\s*(倍|%)`,
  )

interface ImpliedCheck {
  /** 报告里写的那个数 */
  claimed: number
  /** 用白名单里的两个操作数实际算出来的结果 */
  expected: number
  /** 句式名（报错时让人知道是按哪条算的） */
  pattern: string
}

/**
 * 验算一句话里的隐含算式。
 *
 * 只返回**两个操作数都在白名单里**的那些——其余情况静默跳过（见纪律 a）。
 */
function checkImplied(line: string, briefSet: Set<number>): ImpliedCheck[] {
  const out: ImpliedCheck[] = []
  const push = (a: number, b: number, z: number, expected: number, pattern: string) => {
    if (a === 0) return // 除零：算不出期望值，跳过
    if (!hitsBrief(a, briefSet) || !hitsBrief(b, briefSet)) return
    out.push({ claimed: z, expected, pattern })
  }

  const ratio = IMPLIED_RATIO.exec(line)
  if (ratio !== null) {
    const a = normalize(ratio[1])
    const b = normalize(ratio[2])
    const z = normalize(ratio[3])
    if (a !== undefined && b !== undefined && z !== undefined) push(a, b, z, a / b, 'A 是 B 的 Z 倍')
  }

  const fromTo = IMPLIED_FROM_TO.exec(line)
  if (fromTo !== null) {
    const a = normalize(fromTo[1])
    const b = normalize(fromTo[2])
    const verb = fromTo[3]
    const z = normalize(fromTo[4])
    const unit = fromTo[5]
    if (a !== undefined && b !== undefined && z !== undefined) {
      if (unit === '%') {
        // 「涨幅 / 增长 / 回升 Z%」都是 (B−A)/A
        push(a, b, z, ((b - a) / a) * 100, '从 A 到 B 的百分比变化')
      } else if (verb === '增长') {
        // 「增长 Z 倍」是 (B−A)/A——中文里"增长 3 倍"指净增 3 倍，不是变成 4 倍
        push(a, b, z, (b - a) / a, '从 A 到 B 增长 Z 倍')
      } else {
        // 「为 / 是 / 至 Z 倍」是 B/A
        push(a, b, z, b / a, '从 A 到 B 为 Z 倍')
      }
    }
  }

  return out
}

export function verifyReport(report: string, brief: string): VerificationResult {
  const briefSet = new Set<number>()
  for (const item of extractNumbers(brief)) {
    briefSet.add(item.value)
    // 百分比与小数两种写法都收：摘要给 0.16，报告可能写 16%
    if (item.value > 0 && item.value < 1) briefSet.add(Number((item.value * 100).toFixed(6)))
    if (item.value > 1 && item.value < 100) briefSet.add(Number((item.value / 100).toFixed(8)))
  }

  const unsourced: NumberIssue[] = []
  const formula: NumberIssue[] = []
  const arithmetic: ArithmeticError[] = []
  const relations: RelationIssue[] = []
  const fields: FieldIssue[] = []
  let checked = 0

  const fieldNames = extractFields(brief)
  const labelValues = extractLabelValues(brief)

  /**
   * 已授权的派生值：报告里**写过算式**的那些数。
   *
   * 为什么需要：prompt 的 <derived_stats> 明确说「同一份报告里再引用这个数可以
   * 不再重复算式」。没有这个豁免时，遵守规则的模型反而被罚——实测一份如实报告
   * 在总体概览写了「利润率 12.47%（286,397.79 ÷ 2,297,201.07）」，到行动建议
   * 里再提一次 12.47% 就被判成"摘要里找不到"并打码。
   * 于是：要么模型每次都重复算式（读起来像会计底稿），要么遵守规则反被打码。
   *
   * 口径：算式行里出现的数字全部进集合。风险是算式里若混着一个编造值，
   * 它后续引用就不报 unsourced——但同一行的 `formula` 桶已经把它暴露出来了，
   * 用户仍看得到，只是不重复计一次。
   */
  const authorized = new Set<number>()
  const authorizeFormulaLine = (line: string) => {
    for (const item of extractNumbers(line)) {
      authorized.add(item.value)
      // 与 briefSet 同口径：百分数与小数两种写法互通
      if (item.value > 0 && item.value < 1) authorized.add(Number((item.value * 100).toFixed(6)))
      if (item.value > 1 && item.value < 100) authorized.add(Number((item.value / 100).toFixed(8)))
    }
  }

  for (const rawLine of report.split(/\r\n|\r|\n/)) {
    const line = rawLine.trim()
    if (line === '') continue
    // Markdown 标题、表格分隔行、代码块不参与
    if (/^#{1,6}\s/.test(line) || /^\|?[\s:|-]+\|?$/.test(line)) continue
    const inFormula = isFormulaLine(line)
    // 算式算不通是确定的错，与数字在不在摘要里无关，先单独验
    if (inFormula) {
      const bad = checkArithmetic(line)
      if (bad) {
        arithmetic.push({
          context: line.length > 100 ? `${line.slice(0, 100)}…` : line,
          claimed: bad.wrong,
          expected: bad.expected,
        })
      }
    }
    // 关系与字段名：假设句同样豁免（"假设 A 是 B 的两倍"不是断言）
    if (!isHypothetical(line) && !isFormatExample(line)) {
      relations.push(...checkRelations(line, labelValues))
      fields.push(...checkFields(line, fieldNames))
    }
    if (isHypothetical(line) || isFormatExample(line)) continue

    // 隐含算式：句子里写着算式、只是没写成 A ÷ B。**必须在 unsourced 分类
    // 之前做**——验算通过的派生值要先进 authorized，否则同一行里它仍会被
    // 判成"摘要里找不到"（那一层看不懂句式，只做数字比对）。
    for (const implied of checkImplied(line, briefSet)) {
      // 容差比 hitsBrief 宽一档：倍率是把两个数除出来的，两位小数的摘要
      // 除完可能差千分之几（18,542.52 ÷ 4,047.7 的四舍五入）。
      // 0.06 的下限保证"3.3 倍"这种一位小数不被 3.2999 判错。
      const close = Math.abs(implied.claimed - implied.expected) <= Math.max(tolerance(implied.expected), 0.06)
      // 两种写法都授权，与 authorized 的口径一致
      const authorize = (value: number) => {
        authorized.add(value)
        if (value > 0 && value < 1) authorized.add(Number((value * 100).toFixed(6)))
        if (value > 1 && value < 100) authorized.add(Number((value / 100).toFixed(8)))
      }
      if (close) {
        authorize(implied.claimed)
      } else {
        // **算错了**。这比 unsourced 严重得多：unsourced 只是"查不到依据"，
        // 而这是"依据就在句子里、还算错了"——它进 arithmetic 桶。
        arithmetic.push({
          context: line.length > 100 ? `${line.slice(0, 100)}…` : line,
          claimed: String(implied.claimed),
          expected: implied.expected,
        })
        // 算错的那个数**不授权**：它会照样进 unsourced，一个人看到两处告警
        // （"算错了"与"查不到依据"）比只看到一处好——后者容易被当成误判划过
      }
    }

    for (const item of extractNumbers(line)) {
      if (isStructural(item.raw, line)) continue
      checked += 1
      if (hitsBrief(item.value, briefSet)) continue
      // 本报告别处写过算式的派生值，重复引用不罚
      if (authorized.has(item.value)) continue
      const issue: NumberIssue = {
        value: item.raw,
        context: line.length > 80 ? `${line.slice(0, 80)}…` : line,
        kind: inFormula ? 'formula' : 'unsourced',
      }
      if (inFormula) formula.push(issue)
      else unsourced.push(issue)
    }
    // 本行判定**之后**再登记：算式行内查不到的数仍要进 formula 桶给人确认，
    // 登记的用途只是让**后面的行**重复引用同一个派生值时不被重复罚
    // （<derived_stats> 明确允许二次引用不带算式）
    if (inFormula) authorizeFormulaLine(line)
  }

  return {
    checked,
    unsourced,
    formula,
    arithmetic,
    relations,
    fields,
    briefNumbers: briefSet.size,
  }
}

/** 给人看的一行结论（App 提示与跑批汇总共用） */
export function describeVerification(result: VerificationResult): string {
  const bad =
    result.unsourced.length +
    result.formula.length +
    result.arithmetic.length +
    result.relations.length +
    result.fields.length
  if (bad === 0) {
    return `已核对 ${result.checked} 个数字，全部能在数据摘要里找到依据`
  }
  const parts: string[] = [`${result.checked} 个数字中`]
  if (result.arithmetic.length > 0) parts.push(`${result.arithmetic.length} 处算式算不通`)
  if (result.relations.length > 0) parts.push(`${result.relations.length} 处关系算不通`)
  if (result.unsourced.length > 0) parts.push(`${result.unsourced.length} 个在摘要里找不到`)
  if (result.formula.length > 0) parts.push(`${result.formula.length} 个在算式里待确认`)
  if (result.fields.length > 0) parts.push(`${result.fields.length} 个数据里没有的字段名`)
  return parts.join('，')
}

/** 报告里确定有问题的地方合计（算式错 + 关系错 + 无依据数字 + 假字段） */
export function countHardIssues(result: VerificationResult): number {
  return (
    result.arithmetic.length +
    result.relations.length +
    result.unsourced.length +
    result.fields.length
  )
}
