/* =============================================================================
 * 分析卡（项目工作区复用）：数据质量 / 异常检测 / 列统计 / 分类对比 / 趋势 / 相关性
 *  + 列选择弹层与分段控件。
 * 这些卡只依赖传入的 dataset，不关心它属于哪个项目——抽出来供 ProjectDetailPage 用。
 * ========================================================================== */

import { useEffect, useMemo, useState, type Ref } from 'react'
import { AlertTriangle, Check, Link2, ShieldCheck } from 'lucide-react'

import {
  analyzeQuality,
  correlate,
  detectAllOutliers,
  scoreQuality,
  type Dataset,
} from '@/shared/lib/dataset'
import { cn } from '@/shared/lib/cn'
import { riseIn } from '@/shared/lib/motion'
import { Badge } from '@/shared/ui/Badge'
import { Dialog } from '@/shared/ui/Dialog'
import { StatGrid } from '@/shared/ui/StatGrid'
import { ExtremesBlock } from './ExtremesBlock'

export function formatCompact(value: number): string {
  if (!Number.isFinite(value)) return '—'
  const abs = Math.abs(value)
  if (abs >= 1_000_000) return `${(value / 1_000_000).toLocaleString('zh-CN', { maximumFractionDigits: 1 })}M`
  if (abs >= 10_000) return `${(value / 1000).toLocaleString('zh-CN', { maximumFractionDigits: 1 })}K`
  return value.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
}

/** 精确值格式化：定位到行 / 列统计用，不压缩成 K / M。
 *  「第 2698 行 22,638.48」要能对回源文件，压缩成 22.6K 就对不上了 */
export function formatFull(value: number): string {
  if (!Number.isFinite(value)) return '—'
  return value.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
}

/** 取来源链接的域名（去掉 www.）：副标题用，让用户看得出是哪个站点 */
export function sourceHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T
  options: { value: T; label: string }[]
  onChange: (value: T) => void
}) {
  return (
    <div className="inline-flex h-9 rounded-md border border-border bg-muted p-0.5">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          onClick={() => onChange(option.value)}
          className={cn(
            'rounded-sm px-3 text-caption font-medium transition-colors duration-fast',
            'active:scale-95',
            value === option.value
              ? 'bg-surface text-surface-foreground shadow-sm'
              : 'text-muted-foreground',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

export function ColumnPicker({
  open,
  title,
  columns,
  columnTypes,
  selected,
  onSelect,
  onClose,
}: {
  open: boolean
  title: string
  columns: string[]
  columnTypes: Dataset['columnTypes']
  selected: number
  onSelect: (index: number) => void
  onClose: () => void
}) {
  return (
    <Dialog open={open} onClose={onClose} title={title}>
      <ul className="stagger-list">
        {columns.map((column, index) => (
          <li key={index}>
            <button
              type="button"
              onClick={() => {
                onSelect(index)
                onClose()
              }}
              className={cn(
                'relative flex w-full items-center gap-3 border-b border-hairline border-border py-2.5 text-left last:border-b-0',

/* ---------- 以下卡片从原 AnalysisPage 原样迁移（仅去掉 riseIn 序号参数由调用方给） ---------- */
              )}
            >
              <span
                className={cn(
                  'min-w-0 flex-1 truncate text-body text-surface-foreground',
                  selected === index && 'font-medium',
                )}
              >
                {column}
              </span>
              <span className="shrink-0 text-label text-muted-foreground">
                {columnTypes[index] === 'number' ? '数值' : '文本'}
              </span>
              {selected === index && <Check className="size-4 shrink-0 text-primary" aria-hidden />}
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  )
}

/**
 * 一个维度的「这让什么失真」+「这一份数据上的事实」+「两条可选做法」。
 *
 * **为什么给做法而不给"修复"按钮**：空值该删还是该补取决于业务，
 * 重复行可能本就该重复（一张单多个商品）。写一个修复按钮等于替用户做了
 * 一个他不知道的决定，而数据已经悄悄变了——那比不修更糟。
 * 所以只把事实与取舍摆出来，动作留给用户。
 *
 * 只有两个维度，文案与维度语义绑定写死；将来加维度时这里要跟着加，
 * 加不动的维度（没有通用做法）返回空 options——**不留空段落**。
 */
function dimensionAdvice(
  label: string,
  quality: ReturnType<typeof analyzeQuality>,
): { fact: string; options: string[] } {
  if (label === '完整性') {
    const worst = quality.worstColumns[0]
    const fact =
      worst === undefined
        ? `这份数据 ${quality.rows} 行里没有空单元格。`
        : `这份数据空值最多的是「${worst.column}」（${(worst.emptyRate * 100).toFixed(0)}% 为空），全表空值占比 ${(quality.emptyRate * 100).toFixed(1)}%。`
    return {
      fact,
      options: [
        '全表空值占比不高时不必处理——本工程的统计按列各自计数，空值不计入分母',
        '某一列空值过半时，分析那一列前先确认它是"真的没有"还是"没录进来"：后者的均值与合计会系统性偏低',
      ],
    }
  }
  if (label === '唯一性') {
    const fact =
      quality.duplicateRows === 0
        ? `这份数据 ${quality.rows} 行里没有完全重复的行。`
        : `这份数据有 ${quality.duplicateRows} 行与前面的行完全相同（占 ${((quality.duplicateRows / Math.max(quality.rows, 1)) * 100).toFixed(1)}%）。`
    return {
      fact,
      options: [
        '若同一对象在同一时间只应出现一次（如一台设备的一期读数），去重（保留首次出现）后再分析',
        '若这些行本就该重复（如一张订单的多个商品），保留它们，但在报告里说明计数口径是"行"而不是"对象"',
      ],
    }
  }
  // 没有对应文案的维度：只给 hint，不留空段落
  return { fact: '', options: [] }
}

/**
 * 数据质量卡：分析的第一步先确认数据干不干净——空值会让均值失真、
 * 重复行会让计数翻倍。形态取自评分卡素材：一个综合分 + 三条维度进度条
 * （比三个孤立数字好读——一眼看出是哪一维在拖后腿），原始计数保留在右上角。
 *
 * 每个维度可点开：`QualityDimension.hint` 一直都在（"空值会让均值失真、
 * 计数偏少"），但**此前只当无障碍标签用，界面上一个字符都没显示**。
 * 诊断了却不告诉用户"这让什么失真、能怎么做"，他看到「唯一性 74.5」
 * 之后的第一个问题无人回答。本轮把 hint 上屏，并补上这一份数据上的
 * 具体事实与两条可选做法。
 *
 * 一条纪律：**给取舍，不给"一键修复"**。空值该删还是该补取决于业务，
 * 重复行可能本就该重复（一张单多个商品）。编一个"修复"按钮等于替用户
 * 做了一个他不知道的决定，而数据已经悄悄变了。
 */
export function QualityCard({
  dataset,
  index,
  cardRef,
}: {
  dataset: Dataset
  index: number
  /** 「接下来该看什么」卡点空值那条时，要把这张卡滚进视野 */
  cardRef?: Ref<HTMLDivElement>
}) {
  const quality = useMemo(() => analyzeQuality(dataset), [dataset])
  const score = useMemo(() => scoreQuality(dataset), [dataset])
  const hasIssue = quality.duplicateRows > 0 || quality.emptyRate > 0
  // 进度条入场生长：与图表同一套（挂载后从 0 宽过渡到目标宽度）
  const [grown, setGrown] = useState(false)
  useEffect(() => {
    const id = requestAnimationFrame(() => setGrown(true))
    return () => cancelAnimationFrame(id)
  }, [])
  // 展开中的维度标签（点哪条展开哪条；null = 都收起）
  const [openDim, setOpenDim] = useState<string | null>(null)
  return (
    <div ref={cardRef} className="animate-rise-in rounded-lg bg-surface shadow-card" style={riseIn(index)}>
      <div className="card-head flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-display text-title font-semibold tracking-tight text-surface-foreground">
          {/* 图标用语义色直着放：状态色本身已是第二重编码，不再垫淡色底（少一层装饰） */}
          {hasIssue ? (
            <AlertTriangle className="size-5 text-warning" aria-hidden />
          ) : (
            <ShieldCheck className="size-5 text-success" aria-hidden />
          )}
          数据质量
        </h2>
        <Badge tone={hasIssue ? 'warning' : 'success'}>{hasIssue ? '需关注' : '通过'}</Badge>
      </div>
      <div className="card-body">
        {/* 综合分 + 原始计数：总分负责一眼定性，三个数字负责精确追溯 */}
        <div className="flex items-end justify-between gap-3">
          <div className="shrink-0">
            <p className="text-label text-muted-foreground">综合分</p>
            <p className="mt-0.5 flex items-baseline gap-1">
              <span className="font-display text-display font-semibold tabular-nums tracking-tight text-surface-foreground">
                {score.average.toFixed(1)}
              </span>
              <span className="text-label text-muted-foreground">/ 100</span>
            </p>
          </div>
        <StatGrid
          items={[
            { label: '重复行', value: quality.duplicateRows },
            { label: '空值占比', value: `${(quality.emptyRate * 100).toFixed(1)}%` },
            { label: '数值列', value: quality.numericColumns },
          ]}
        />
        </div>

        {/* 维度进度条：低于 60 分的那一维用警告色（状态色 + 数字双通道，
            不单独靠颜色）。整行可点——展开后是"这让什么失真 + 能怎么做" */}
        <ul className="mt-4 space-y-1">
          {score.dimensions.map((dimension) => {
            const open = openDim === dimension.label
            const advice = dimensionAdvice(dimension.label, quality)
            return (
              <li key={dimension.label}>
                <button
                  type="button"
                  onClick={() => setOpenDim(open ? null : dimension.label)}
                  aria-expanded={open}
                  className="flex min-h-[44px] w-full items-center gap-3 py-1 text-left"
                >
                  <span className="w-16 shrink-0 text-label text-muted-foreground">
                    {dimension.label}
                  </span>
                  <span
                    className="relative h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted"
                    role="progressbar"
                    aria-label={dimension.label}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={dimension.value}
                  >
                    {/* 宽度必须裁剪：value 越界（>100 / 负 / NaN）时裸写 `${value}%`
                        会得到 120% / -5% / NaN% —— 前两个被 overflow-hidden 挡住看不出来，
                        第三个直接让 width 无效（进度条空着）。口径与素材 rating-card 一致：
                        `Math.max(0, Math.min(1, value / max))`。**裁剪的是条，不是数字**——
                        右边那个数值照实显示越界值（它才是真相）。 */}
                    <span
                      className={cn(
                        'chart-grow absolute inset-y-0 left-0 rounded-full',
                        dimension.value < 60 ? 'bg-warning' : 'bg-primary',
                      )}
                      style={{
                        width: grown
                          ? `${Math.max(0, Math.min(100, dimension.value))}%`
                          : '0%',
                      }}
                    />
                  </span>
                  <span
                    className={cn(
                      'w-11 shrink-0 text-right text-label font-medium tabular-nums',
                      dimension.value < 60 ? 'text-warning' : 'text-surface-foreground',
                    )}
                  >
                    {dimension.value.toFixed(1)}
                  </span>
                </button>
                {open && (
                  <div className="mt-0.5 mb-2 border-l-2 border-border pl-3">
                    {/* hint 一直都在，此前只当无障碍标签用 */}
                    <p className="text-caption leading-relaxed text-surface-foreground">
                      {dimension.hint}
                    </p>
                    <p className="mt-1 text-caption leading-relaxed text-muted-foreground">
                      {advice.fact}
                    </p>
                    <ul className="mt-1 space-y-0.5">
                      {advice.options.map((option) => (
                        <li key={option} className="text-caption leading-relaxed text-muted-foreground">
                          · {option}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </li>
            )
          })}
        </ul>

        {quality.worstColumns.length > 0 && (
        <p className="mt-3 text-label text-muted-foreground">
          空值最多：
          {quality.worstColumns
            .map((item) => `${item.column} ${(item.emptyRate * 100).toFixed(0)}%`)
            .join('、')}
        </p>
      )}
      </div>
    </div>
  )
}

/**
 * 异常检测卡：IQR 盒须法。只展示有异常的列，全部干净时给一个明确的无异常态
 * （"没发现问题"本身也是有价值的结论）。
 */
/**
 * 异常检测卡。card-body 末尾还挂一块**极值定位**（ExtremesBlock）——
 *
 * 为什么并成一张卡而不是新开一张：两者做的是同一件事——**从表里找出特殊的那一行**，
 * 只是一个按 IQR 判"离谱"，一个按大小判"第一"。用户读完"哪几行离谱"，
 * 接着问的自然就是"那最大的一笔是什么"，中间不该再插一张卡。
 *
 * groupIndex / dateIndex 由调用方给（它知道自己选了哪一列分组）。
 * 不传时定位里就没有对象名与期间——**不在这里偷偷用 pickDefaultColumns 猜**：
 * 猜出来的维度可能和用户正在看的分组列不是同一个，两块数字对不上。
 */
export function OutlierCard({
  dataset,
  index,
  groupIndex = -1,
  dateIndex = -1,
}: {
  dataset: Dataset
  index: number
  groupIndex?: number
  dateIndex?: number
}) {
  const reports = useMemo(() => detectAllOutliers(dataset), [dataset])
  const [openColumn, setOpenColumn] = useState<string>()
  const active = reports.find((report) => report.column === openColumn)
  return (
    <div className="animate-rise-in rounded-lg bg-surface shadow-card" style={riseIn(index)}>
      <div className="card-head">
        <h2 className="flex items-center gap-2 font-display text-title font-semibold tracking-tight text-surface-foreground">
          {/* 无异常时换盾牌 + 成功色：用警告三角配"未发现异常值"是自相矛盾的信号 */}
          {reports.length === 0 ? (
            <ShieldCheck className="size-5 text-success" aria-hidden />
          ) : (
            <AlertTriangle className="size-5 text-warning" aria-hidden />
          )}
          异常检测
        </h2>
      </div>
      <div className="card-body">
      {reports.length === 0 ? (
        <p className="text-label text-muted-foreground">未发现异常值。</p>
      ) : (
        <ul>
          {reports.map((report) => (
            <li key={report.column}>
              <button
                type="button"
                onClick={() => setOpenColumn(report.column)}
                className="list-row w-full items-center py-3 text-left active:bg-accent"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body text-surface-foreground">{report.column}</p>
                  <p className="mt-0.5 text-label tabular-nums text-muted-foreground">
                    最异常：第 {report.outliers[0].rowIndex + 1} 行 {report.outliers[0].value.toLocaleString('zh-CN')}
                    （{report.outliers[0].bound === 'high' ? '偏高' : '偏低'}{' '}
                    {report.outliers[0].deviation.toFixed(1)} 个 IQR）
                  </p>
                </div>
                <Badge tone="warning">{report.outliers.length} 个</Badge>
              </button>
            </li>
          ))}
        </ul>
      )}
      <Dialog
        open={active !== undefined}
        onClose={() => setOpenColumn(undefined)}
        title={active ? `${active.column} 的异常值` : ''}
        description={
          active
            ? `正常区间 ${active.lower.toLocaleString('zh-CN')} ~ ${active.upper.toLocaleString('zh-CN')}（Q1 ${active.q1.toLocaleString('zh-CN')} / Q3 ${active.q3.toLocaleString('zh-CN')}）`
            : undefined
        }
      >
        <ul className="stagger-list">
          {(active?.outliers ?? []).map((outlier) => (
            <li
              key={outlier.rowIndex}
              className="flex items-center justify-between gap-3 border-b border-hairline border-border py-2.5 last:border-b-0"
            >
              <span className="text-caption text-muted-foreground">第 {outlier.rowIndex + 1} 行</span>
              <span className="text-body font-semibold tabular-nums text-surface-foreground">
                {outlier.value.toLocaleString('zh-CN')}
              </span>
              <span className="text-caption text-warning">
                {outlier.bound === 'high' ? '偏高' : '偏低'} {outlier.deviation.toFixed(1)} IQR
              </span>
            </li>
          ))}
        </ul>
      </Dialog>

      <ExtremesBlock dataset={dataset} groupIndex={groupIndex} dateIndex={dateIndex} />
      </div>
    </div>
  )
}

/** 相关性条：|r| 决定条长，正负决定方向与颜色（品牌橙 = 正，蓝 = 负） */
export function CorrelationBar({ r }: { r: number }) {
  const width = `${Math.min(Math.abs(r), 1) * 50}%`
  return (
    <div className="relative h-2 flex-1 overflow-hidden rounded-sm bg-muted">
      <div className="absolute left-1/2 top-0 h-full w-px bg-border" aria-hidden />
      <div
        className={cn('absolute top-0 h-full rounded-sm', r >= 0 ? 'bg-primary' : 'bg-series-2')}
        style={r >= 0 ? { left: '50%', width } : { right: '50%', width }}
        aria-hidden
      />
    </div>
  )
}

/** 相关性卡：数值列两两皮尔逊系数，按 |r| 降序 */
export function CorrelationCard({ dataset, index }: { dataset: Dataset; index: number }) {
  const pairs = useMemo(() => correlate(dataset), [dataset])
  if (pairs.length === 0) return null
  return (
    <div className="animate-rise-in rounded-lg bg-surface shadow-card" style={riseIn(index)}>
      <div className="card-head">
        <h2 className="flex items-center gap-2 font-display text-title font-semibold tracking-tight text-surface-foreground">
          <Link2 className="size-5 text-primary" aria-hidden />
          相关性
        </h2>
      </div>
      <div className="card-body">
        <ul className="space-y-3">
        {pairs.map((pair) => (
          <li key={`${pair.a}-${pair.b}`}>
            <div className="flex items-baseline justify-between gap-2">
              <p className="min-w-0 truncate text-body text-surface-foreground">
                {pair.a} × {pair.b}
              </p>
              {/* r 值是核心数据：label 档 + 半粗；强度词退为次要（方向已由中轴左右表达） */}
              <p className="shrink-0 text-label tabular-nums text-muted-foreground">
                <span className="font-semibold text-surface-foreground">r = {pair.r.toFixed(2)}</span>
                <span className="ml-1">{pair.strength}</span>
              </p>
            </div>
            <CorrelationBar r={pair.r} />
          </li>
        ))}
        </ul>
      </div>
    </div>
  )
}

/**
 * 追问面板：首轮报告之后针对数据继续提问。对话历史 = 首轮报告（assistant）
 * + 若干轮问答；输入框 + 发送，回答走 Markdown 渲染（同一套写作纪律）。
 */
