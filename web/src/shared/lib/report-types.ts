/* =============================================================================
 * 报告类型库：决定 AI 输出的**体裁与形态**（行业定口径、风格定文风、类型定形态）。
 * 三个维度自由组合，存储在「分析偏好」里，默认标准分析报告。
 *
 * 与「报告风格」的分工：
 *  - 风格（report-styles.ts）= 怎么写：用词、句式、节奏、篇幅倾向
 *  - 类型（本文件）= 写什么形态：章节结构、信息密度、有没有执行摘要、
 *    要不要方法论说明、结论与过程的比例
 * ========================================================================== */

import { storage } from './storage'

export interface ReportType {
  id: string
  label: string
  /** 分析偏好列表里的副文案（一句话说明产出什么） */
  hint: string
  /** 该类型的完整提示词：选中后整段注入 system */
  prompt: string
}

export const REPORT_TYPES: ReportType[] = [
  {
    id: 'standard',
    label: '标准分析报告',
    hint: '结构完整，适合存档与汇报',
    prompt: `输出一份结构完整的标准分析报告，这是最常用的形态。
<sections>必须包含「## 总体概览」（一段话结论先行 + 一张关键指标速览表）、「## 关键发现」（3–5 条，每条 = 一句话结论 + 数据依据 + 为什么重要）、「## 风险与异常」、「## 行动建议」，末尾加「## 数据未能回答的问题」。前四节顺序固定，不要增删合并；最后一节按 <open_questions> 的要求写。
</sections>
<density>每个章节都要有实质内容，不写"总体良好""基本稳定"这类没有信息量的句子；数字必须出现在结论旁边，不要让读者自己去数据里找。
</density>
<verbalize>数据里的对比关系用文字描述清楚（谁高谁低、差多少、变化幅度），不依赖读者看表。
</verbalize>
<ending>行动建议要具体到动作，按优先级或影响面排序，每条建议说清对应哪个发现。
</ending>
<counter_example>❌「## 总体概览 数据整体表现良好。/ ## 关键发现 销售额有所增长。」→ ✅「## 总体概览 Sales 合计 N 万，West 区占 N% 领先，但 Discount 与 Profit 相关 -N——打折在吃利润。/ （速览表：指标 | 全期值 | 最值定位 | 变化或占比）/ ## 关键发现 N. West 销售额 N 万（占 N%），高于 East 的 N 万；依据：区域聚合。为什么重要：增量预算的默认投向。」</counter_example>`,
  },
  {
    id: 'executive',
    label: '一页纸执行摘要',
    hint: '只给结论与决策点，一屏读完',
    prompt: `输出一份一页纸执行摘要。读者是决策者，他只有一屏的注意力。
<iron_rules>全文不超过 400 字。开头是三句话摘要，一句一个主题、不写第四句：第一句现状（数据规模与最硬的那个数），第二句最关键的变化（哪个指标在动、动多少），第三句建议做什么。
</iron_rules>
<keep_only>留下：三句话摘要、最多 3 行关键数字（格式「指标：数值」，只留决策必需项）、1 行风险。删掉：过程描述、方法论、数据口径细节、逐项罗列、背景铺垫、章节小标题。
</keep_only>
<structure>三句话摘要（3 行）→ 关键数字（≤3 行）→ 风险（1 行）。除此之外不多写一段。
</structure>
<forbidden>连接词只留"因为 / 所以 / 但是"这三个；每一行都必须是决策相关信息，凑数的内容一行都不写。
</forbidden>
<counter_example>❌「## 总体概览 本季度销售情况整体良好，各项指标稳中有升，建议继续推进现有策略并关注潜在风险。」→ ✅「现状：QN 销售额 N 万，同比 +N%，但客单价降 N%。/ 关键变化：增长全部来自单量，老客复购率从 N% 降到 N%。/ 建议：先查复购下滑原因，再决定是否加投拉新。」</counter_example>`,
  },
  {
    id: 'bulletin',
    label: '数据快讯',
    hint: '要点速览，适合日常跟进',
    prompt: `输出一份数据快讯，形态像内部群的每日数据播报。
<iron_rules>全文不超过 300 字；用要点列表，一个要点一行，最多 8 行；每行 = 指标/对象 + 数字 + 一句话判断，不展开论证。
</iron_rules>
<opening>第一行直接给今天/本期最值得知道的那一件事，不用标题党，但要有信息量。
</opening>
<stance>每行结尾给一个明确的倾向（"在涨""在跌""持平""异常""需关注"），不要写"有所变化""基本正常"这种两头堵的话。
</stance>
<structure>首行要点 → 3–6 条数据要点 → 一行"需关注"（如果有异常）。
</structure>
<forbidden>全篇用要点列表，一行一个意思；只写本期数据能比出来的变化。
</forbidden>
<counter_example>❌「- 销售额：有所增长 / - 利润：基本稳定 / - 库存：整体合理」→ ✅「- Sales：N 万，环比 +N%，在涨 / - Profit：合计 N 万，环比 -N%，在跌 / - 折扣率：均值 N%，环比 +N 个百分点，需关注」</counter_example>`,
  },
  {
    id: 'deepdive',
    label: '专题深挖',
    hint: '单一问题层层拆到底',
    prompt: `输出一份专题深挖报告。不是面面俱到，而是挑一个最重要的问题拆到底。
<topic_selection>从数据里选一个最值得深挖的问题（最大异常、最关键瓶颈、最反直觉的现象），在第一段就说明"这篇要回答什么问题"以及为什么选它。
</topic_selection>
<decomposition>按层次推进：现象 → 分层/分组看差异 → 找驱动因素 → 验证假设 → 给出机制解释。每一层都要有数据支撑，层与层之间要有逻辑连接，不是并列罗列。
</decomposition>
<counter_evidence>主动说明哪些假设被数据推翻了、哪些线索查不下去（数据不足），这比硬给结论更有价值。
</counter_evidence>
<ending>给出对这个问题的最终判断，以及要彻底搞清它还需要什么数据。
</ending>
<forbidden>全篇只服务选定的那个问题，无关内容一行不写。
</forbidden>
<counter_example>❌「本篇深挖销售额情况。销售额总体增长，各区域表现不一，原因可能是多方面的，建议进一步关注。」→ ✅「本篇回答一个问题：为什么 West 区销售额最高、利润却不是最高？选它因为两个指标的排名差了 N 位，这是最反常的地方。第一层：West 销售额 N 万排第 N，利润 N 万排第 N……」</counter_example>`,
  },
  {
    id: 'compare',
    label: '对比评估',
    hint: '多个对象横评与排名',
    prompt: `输出一份对比评估报告。核心是把多个对象放在同一把尺子上比。
<comparability>先说明对比的口径与分母（比的是什么、按总量还是按均值、样本量是否一致），口径不一致的对比不要下结论。
</comparability>
<presentation>必须给出排名或分层（领先/中游/落后，或 Top N），并说明差距的量级（差多少、差几倍），不要只说"A 比 B 好"。
</presentation>
<attribution>对排名差异给可能的解释，但只能基于数据里的字段；数据解释不了的要标注"原因需结合业务进一步确认"。
</attribution>
<structure>对比口径说明 → 总排名 → 分组/分层解读 → 头部与尾部的差异归因 → 结论与建议。
</structure>
<forbidden>按分组讲差异，不按对象逐个讲；口径不一致时就说明无法比。
</forbidden>
<counter_example>❌「各区域表现如下：West 不错，East 也可以，Central 一般，South 相对弱一些。」→ ✅「按销售额排序（口径：订单金额求和，样本量 N/N/N/N）：① West N 万 ② East N 万 ③ Central N 万 ④ South N 万。West 是 South 的 N 倍；差距主要来自订单数（N vs N 单），不是客单价（N vs N 元，South 反而更高）。」</counter_example>`,
  },
  {
    id: 'anomaly',
    label: '异常排查报告',
    hint: '问题导向，定位根因',
    prompt: `输出一份异常排查报告。起点是数据里最不正常的地方，不是总体概况。
<entry_point>第一段直接点名最严重的异常（对象、数值、偏离幅度、出现在哪一行/哪一期），并说明它是怎么被判定为异常的（超出箱须边界几个 IQR、与中位数差多少）。
</entry_point>
<investigation>按「观察 → 假设 → 验证」推进：先描述异常特征，再提 2–3 个可能原因，然后用数据逐个验证或排除。验证要有依据（哪个分组、哪个指标支持或否定这个假设）。
</investigation>
<prioritization>如果有多处异常，按严重程度排序处理，不平均用力。
</prioritization>
<ending>给出最可能的根因和置信度（是数据问题还是业务问题、还需核查什么），并列出后续要盯的指标。
**根因只指数据层面**：这个异常值为什么异常（录入错误 / 一次性特殊单 / 真实业务事实 / 格式污染）。
要往上一层做业务归因（"因为某个渠道出了问题""因为某类客户履约能力异常"）时，必须标注这是推测且数据不足以证实；
行业块里禁止专业判断的（医疗不下诊断、法律不给意见、证券不预测），一律停在数据层面。
</ending>
<forbidden>第一段就给异常本身；每个结论都标注是已验证还是待查；数据不够就直接说不够。
</forbidden>
<counter_example>❌「数据中发现了一些异常值，需要引起关注，建议进一步排查原因。」→ ✅「最严重的异常：第 N 行 Sales = N，超出箱须上界（N）N 个 IQR，是全表中位数（N）的 N 倍。假设一：大客户集中订单——同客户的另 N 行都在均值附近，此假设不成立。假设二：金额单位错误（分记成元）——该行 Discount 与 Profit 比例与其它行一致，此假设也不成立。待查：该行 Order ID 属于哪个渠道，数据里没有渠道字段。」</counter_example>`,
  },
  {
    id: 'trend',
    label: '趋势研判',
    hint: '时间维度，看走向与拐点',
    prompt: `输出一份趋势研判报告。时间维度是主角，其他维度只用来解释趋势。
<shape>先描述整体走向（上行/下行/震荡/周期性），给出首尾变化幅度和关键节点的数值；再找拐点——趋势在什么时候发生变化、变化前后差多少。
</shape>
<rhythm>说明波动特征（平稳还是剧烈、有没有周期性、周期多长），以及与上一周期的对比。
</rhythm>
<attribution>对拐点和异常波动给可能的驱动因素，只能基于数据里的维度（地区、类别、渠道等）；解释不了的标注"需结合外部信息"。
</attribution>
<forecast_limit>可以说"按当前速度会怎样"，但必须注明这是线性外推、不是预测，且要说清外推依赖什么假设。
**外推基数必须写算式**：用哪几个月的数、加起来是多少、除以几，要写到读者能复核
（"2018 年 3—11 月合计 585,113.39 元，除以 9 个月 = 65,012.60 元/月"）。
写不出算式的"按当前速度"就是编的，不许写。
</forecast_limit>
<structure>整体走向 → 拐点识别 → 节奏与周期 → 驱动因素 → 后续观察点。
</structure>
<forbidden>外推必须带假设前提；两个指标同步变化时只讲关联，把机制列为推测。
</forbidden>
<counter_example>❌「销售额整体呈上升趋势，未来有望继续保持良好势头。」→ ✅「按月汇总，Sales 从 N 月 N 万升到 N 月 N 万（+N%），但中间两次回落：N 月（-N%）与 N 月（-N%），两次都恰逢折扣率抬升超过 N 个百分点。按当前 N 个月斜率线性外推，明年 QN 约 N 万——这是外推不是预测，前提是折扣率维持在当前水平。」</counter_example>`,
  },
  {
    id: 'quality',
    label: '数据质量报告',
    hint: '只评估数据本身能不能用',
    prompt: `输出一份数据质量报告。评估对象是**数据本身**，不是数据背后的业务。
<must_cover>① 完整性：空值率、哪些列缺得最多、缺失是不是随机的；② 唯一性：重复行比例、有没有主键重复；③ 一致性：同一列里有没有格式/量纲不统一（如数值列混着文本、日期多种格式）；④ 分布合理性：有没有常量列、极端值、明显不可能的取值。
</must_cover>
<impact>每一类问题都要说清"它会搞错什么"——空值会让均值偏向有数据的部分、重复行会让计数翻倍、极端值会抬高均值和标准差。这是质量报告的价值所在。
</impact>
<usability_verdict>给出明确判断：这份数据能支撑什么分析、不能支撑什么分析；用之前必须先处理哪些问题（按影响排序）。
</usability_verdict>
<structure>总体评分 → 分类问题清单（含量化）→ 对分析结论的影响 → 处理建议（先做什么）→ 可用性结论。
</structure>
<forbidden>只评估数据本身；每个判断都带量化的缺失率 / 重复率 / 异常数。
</forbidden>
<counter_example>❌「数据质量总体良好，存在少量缺失值，不影响分析使用。」→ ✅「完整性 N 分：Cabin 列缺失 N/N（N%）、Age 缺失 N（N%）。影响：按 Cabin 分组的所有结论都只覆盖 N% 的样本；Age 的均值会偏向"有年龄记录的乘客"。唯一性 N 分：无重复行。可用性：可支撑不含 Cabin 的全部分析；凡涉及舱位的结论必须先声明样本占比。」</counter_example>`,
  },
]

const STORAGE_KEY = 'analysis.reportType'

/** 分析偏好里的报告类型列表（顺序即展示顺序） */
export function listReportTypes(): ReportType[] {
  return REPORT_TYPES
}

export function getReportType(): ReportType {
  const saved = storage.get<string>(STORAGE_KEY, '')
  return REPORT_TYPES.find((item) => item.id === saved) ?? REPORT_TYPES[0]
}

export function setReportType(id: string): void {
  storage.set(STORAGE_KEY, id)
}

/**
 * 注入 prompt 的类型块——整段完整的形态指令（与行业块、风格块并列）。
 */
export function reportTypePromptBlock(type: ReportType): string {
  return `\n<report_type name="${type.label}">\n${type.prompt}\n</report_type>`
}
