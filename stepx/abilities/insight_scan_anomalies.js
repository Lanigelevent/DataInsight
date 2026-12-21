/* DataInsight · 异常自动扫描（底座 = web/src/shared/lib/anomaly-scan.ts 的 scanAnomalies）
 * 前 9 条能力是「人问一句、应用算一题」；这条反过来——把一份表交给它，它自己扫出
 * 「哪一期变差了、谁贡献的、哪些数据先别信」。补的是宿主能力面的第⑩条。
 *
 * 三条立身纪律（与单一事实源 web/src/shared/lib/anomaly-scan.ts 逐字一致）：
 *   a) 全部确定性计算，不调模型——同一数据集两次扫描结果逐字相同，所以断言值可手算；
 *   b) 每个数字都能回到原始行——每条发现带 evidenceRows（数据行号），detail 里只出现聚合得到的数；
 *   c) 阈值自适应——用环比序列的 MAD 与 IQR 定阈值：平稳数据 30% 就报，
 *      促销型剧烈波动的数据不会满屏误报（固定阈值在这两种数据上必败一种）。
 */
const lib = require('../lib/insight-lib.cjs')
/* 多维归因扩展层（D3-D-030）：底座只看一个维度列，这里把每个 shift 发现
 * 按全部合格维度再各归因一遍——主维度那条与底座 contributors 逐字一致（对账），
 * 其余维度只是补齐「构成换了」时底座看不见的另一维。 */
const { attributeMultiDim } = require('../lib/anomaly-attrib.js')
const { mustDataset } = require('../lib/datasets')

/** 六类检测的中文名——与下面 caliber 的措辞同源，调用方不用记 kind 枚举 */
const KIND_LABEL = {
  shift: '时序突变',
  mix: '结构突变',
  gap: '时间缺口',
  flatline: '序列塌陷',
  duplicate: '疑似主键重复',
  negative: '负值',
}

module.exports = {
  method: 'insight_scan_anomalies',
  displayName: '异常扫描',
  description:
    '异常自动扫描：把一份数据集里值得先动手查的事扫成**确定性事实**，不需要人先知道该问什么。六类检测：时序突变（某期合计相对前一期大幅变化，并把变化归因到贡献最大的维度值）、结构突变（某维度值的占比突变，总量可能没变——构成换了）、时间缺口（月度序列缺月，跨缺月的对比不是环比）、序列塌陷（连续多期数值完全相同，疑似数据停止更新）、疑似主键重复（标识列出现重复值，合计会把这些行算重）、负值（金额/数量类列出现负值，会拉低合计）。全程确定性计算：不调模型、无随机、无时钟，同一数据集两次扫描结果逐字相同。要回答「这份数据有没有问题」「这个月为什么突然变差、是谁贡献的」「趋势结论能不能信」时用；只查一列的分布用 insight_get_column_profile，只按条件取行用 insight_filter_rows，看具体行用 insight_list_rows。参数 datasetId 表示已导入的数据集编号，必填；参数 dimension 表示归因与结构突变用的分组维度列名（须为文本列，可选；缺省时自动挑第一个基数 2–24 的非标识文本列，传了但不可用时回退自动挑选并在 warnings 说明实际用了哪列）。时间列与指标列一律由扫描自动选定：时间列 = 第一个能解析出 1900–2099 年月份的文本列，指标列 = 第一个非标识的数值列；选定结果在 coverage 里回显，不接受手工指定（指定了会与本能力的单一事实源口径分叉）。返回 {dataset, findings, summary, coverage, warnings, caliber}：findings 按严重度与变化幅度排序，每条含 kind（shift/mix/gap/flatline/duplicate/negative）、kindLabel（同名中文）、severity（high/medium/low）、metric、period（YYYY-MM，数据质量类为 null）、dimension（仅结构突变有值）、before、after、change（时序突变是变化率 0.35=+35%，结构突变是百分点变化 0.12=+12pp）、contributors（贡献度归因，最多 3 个 {label, delta, share}，仅时序突变有值，只看 coverage.dimension 那一个维度列）、attribution（多维归因，数组；仅时序突变非空：对**全部**合格维度列（文本、非标识、非时间列、非指标列、基数 2–24）各归因一遍，每条 {column, topShare, contributors:[{label, delta, share}]}（每维最多 3 个贡献者，按 topShare 降序；其中 column = coverage.dimension 的那条与 contributors 字段逐字一致——对账即证明两处归因算的是同一件事），其余五类为空数组）、evidenceRows（原始行号，从 1 计，可交给 insight_list_rows 回查）、detail（中文一句话，只引用聚合得到的数）；summary 为 {high, medium, low, total}；coverage 为 {monthly, sparse, dimension, metric, months}，说明时序类检测有没有跑、为什么；warnings 写明未覆盖的原因；caliber 写明全部阈值与门槛口径。单次最多返回 12 条，且每类检测保底 1 条。',
  keywords: ['异常', '异常扫描', '突变', '归因', '多维归因', '数据质量', '缺口', '塌陷', '重复值', '负值', '停止更新'],
  inputSchema: {
    type: 'object',
    properties: {
      datasetId: {
        type: 'string',
        description: '作用: 已导入的数据集编号。缺省处理: 必填，无默认值。例值: ds_1a2b3c4d5e6f',
      },
      dimension: {
        type: 'string',
        description:
          '作用: 归因与结构突变用的分组维度列名（文本列，如「区域」「门店」）。缺省处理: 未传时自动挑第一个基数 2–24 的非标识文本列；传了但不可用（正好是被识别为时间列的那一列）时回退自动挑选，并在 warnings 里说明实际用了哪列。例值: 区域',
      },
    },
    required: ['datasetId'],
  },
  timeout: 30,
  execType: 'LOCAL',
  exec(params) {
    const dataset = mustDataset(params.datasetId)
    const columns = dataset.columns.join('、')

    // 可选维度：本层只确证两件事（列存在、是文本列）。「正好是时间列」这种
    // 确证不了的，交给底座回退 + warnings 说明——不在这里造第二套日期识别，
    // 两套口径迟早对不上（那正是 C-015 说的「描述比实现宽」的成因）。
    let preferredGroup
    if (params.dimension !== undefined && params.dimension !== null && params.dimension !== '') {
      const index = dataset.columns.indexOf(params.dimension)
      if (index === -1) {
        throw new Error(`维度列不存在: ${params.dimension}（该数据集的列: ${columns}）`)
      }
      if (dataset.columnTypes[index] !== 'text') {
        throw new Error(`维度列 "${params.dimension}" 被识别为数值列：归因维度请选文本列`)
      }
      preferredGroup = index
    }

    // 剥掉 fullStats 再调用底座（决策见 D3-D-015）：
    // web 侧用它把「截断行序列」换成「全量序列」，而 stepx 的 fullStats 是在
    // parseDelimited 截断**之后**才算的（与 dataset.rows 同源）。留着它不仅
    // 换不到全量，还会丢掉 evidenceRows 并套上 top-8 组 / 48 月的上限。
    const scan = lib.scanAnomalies({ ...dataset, fullStats: undefined }, preferredGroup)
    // 多维归因：只对底座已报出的 shift 发现补另一维，不新增发现、不改阈值（D3-D-030）
    const multi = attributeMultiDim(dataset, scan.findings)

    const warnings = []

    // 大数据集（>10000 行）扫描只看已导入的行——这条口径必须说出口，
    // 否则调用方会把「前 1 万行里这个月变了」当成全量结论。
    if (dataset.truncated) {
      warnings.push(
        `数据集导入时被截断到前 10000 行（源共 ${dataset.sourceRows} 行）：本次扫描基于截断后的行`,
      )
    }

    // 调用方要的维度没被用上 → 明确说实际用了哪个。静默丢归因比选错维度更糟：
    // 选错至少还报得出东西，丢归因是整层能力消失且无任何提示。
    if (preferredGroup !== undefined && scan.coverage.dimension !== dataset.columns[preferredGroup]) {
      warnings.push(
        scan.coverage.dimension === null
          ? `指定的维度列 "${dataset.columns[preferredGroup]}" 不可用（它正是被识别为时间列的那一列），且没有其他可分组的文本列：本次没有贡献度归因与结构突变`
          : `指定的维度列 "${dataset.columns[preferredGroup]}" 不可用（它正是被识别为时间列的那一列），已改用 "${scan.coverage.dimension}" 做归因`,
      )
    }

    // 「为什么没报时序」必须可读——coverage 只有布尔，不该让调用方猜。
    if (!scan.coverage.monthly) {
      if (scan.coverage.months === 0) {
        warnings.push(
          '未做时序类检测（突变/缺口/塌陷）：没有可解析的时间列，或没有可用的数值指标。' +
            '时间列须能解析出 1900–2099 年的月份（2024-03 / 2024/3/8 / 11/8/2017 都认；' +
            '不带年份的「1月」与纯数字年份不认，宁可少报也不给错值）',
        )
      } else if (scan.coverage.sparse) {
        warnings.push(
          `未做时序类检测（突变/缺口/塌陷）：${scan.coverage.months} 个月度点里每月行数的中位数不足 20 行——` +
            '把横截面抽样当时间序列分析会产出「5 条记录的占比」这类伪结论，危害比漏报大',
        )
      } else {
        warnings.push(
          `未做时序类检测（突变/缺口/塌陷）：只有 ${scan.coverage.months} 个月度点，不足 4 期算不出可靠的自适应阈值`,
        )
      }
    }

    return {
      dataset: params.datasetId,
      findings: scan.findings.map((finding, index) => ({
        kind: finding.kind,
        kindLabel: KIND_LABEL[finding.kind] ?? finding.kind,
        severity: finding.severity,
        metric: finding.metric,
        period: finding.period ?? null,
        dimension: finding.dimension ?? null,
        before: finding.before,
        after: finding.after,
        change: finding.change,
        contributors: finding.contributors,
        attribution: multi[index] ?? [],
        evidenceRows: finding.evidenceRows,
        detail: finding.detail,
      })),
      summary: scan.summary,
      coverage: {
        monthly: scan.coverage.monthly,
        sparse: scan.coverage.sparse,
        dimension: scan.coverage.dimension,
        metric: scan.coverage.metric,
        months: scan.coverage.months,
      },
      warnings,
      caliber:
        '全程确定性计算（无随机、无时钟、无模型），同一数据集两次扫描结果逐字相同；' +
        '时间列 = 第一个能解析出 1900–2099 年月份的文本列，指标列 = 第一个非标识的数值列，都在 coverage 回显；' +
        '时序突变阈值 = 环比序列的 MAD 与 IQR÷1.349 取大者 ×2.5，夹在 [+30%, +100%]（固定阈值在平稳数据上满屏误报、在促销数据上一个都报不出；单月 ±30% 以下再平稳也不报）；' +
        '结构突变阈值同构但夹在 [5, 20] 个百分点，且当期与前一期占比都低于 5% 的组不算（本身就是噪声，占比翻三倍也没有业务含义）；' +
        '多维归因只对已报出的时序突变补齐其余维度：合格维度列 = 文本、非标识、非时间列、非指标列、基数 2–24（与单维归因同一套挑选启发），归因算术与单维完全同构（同样的整行跳过规则、同样的空标签跳过、同样的 round2 时机、每维最多 3 个贡献者），不新增发现、不新增阈值与上限，按 topShare 降序；column = coverage.dimension 那条与 contributors 逐字一致（这是对账判据：底座内部 monthOf 与共享 monthKey 是逐字符相同的两份拷贝，web 冻结拿不到内部版，行为一致即钉住「重复的是同一件事」）；' +
        '时序类检测的前提是 ≥4 个月度点且每月行数的中位数 ≥20 行（不足即 coverage.sparse=true 并整体跳过）；' +
        '相邻两期里任一期行数 < max(2, 各期行数中位数 ×50%) 时不参与比较（半个月不与整月比，否则「数据集刚开头那半个月」会装成高危突变）；' +
        '环比的前一期绝对值 < 各期合计中位数 ×5% 时跳过（分母接近 0 时变化率会爆炸，那不是突变是业务从零起步）；' +
        '疑似主键重复要求该列唯一值数 ÷ 非空值数 ≥95%——Product ID 那种一个值出现多次的实体 ID 不算异常（一个商品卖多次天经地义）；' +
        '负值只看数值列里列名含金额/数量/价格/销量/库存这类特征的（增长率、比率本来可以为负，报出来是噪声）；' +
        '序列塌陷要求连续 ≥3 期完全相同，且该段之前一期有波动（从头到尾一条直线是常量列，不是塌陷）；' +
        '排序按严重度→变化幅度，每类检测保底 1 条、单次最多 12 条（否则占比波动最猛的那一维会占满配额，把更该看的合计突变挤掉）；' +
        'evidenceRows 是数据行号（不含表头，从 1 计；每期最多取前 3 行），可交给 insight_list_rows 回查原始行',
    }
  },
}
