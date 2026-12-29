const store = new Map<string,string>()
;(globalThis as any).window = { localStorage: { getItem:(k:string)=>store.has(k)?store.get(k)!:null, setItem:(k:string,v:string)=>store.set(k,String(v)), removeItem:(k:string)=>store.delete(k), clear:()=>store.clear(), key:(i:number)=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
import fs from 'node:fs'
import { parseSpreadsheet } from '@/shared/lib/spreadsheet.ts'
import { limitRows } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { verifyReport } from '@/shared/lib/report-verify.ts'
import { setIndustry } from '@/shared/lib/industries.ts'
import { setReportType } from '@/shared/lib/report-types.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
setIndustry('surveillance'); setReportStyle('professional'); setReportType('anomaly')
async function main() {
const ATT = process.env.DI_WEB_ATTACHMENT_XLSX || 'tests/fixtures/external/26098215-地下空间三区一段汇总表.xlsx'
if (!fs.existsSync(ATT)) { say('跳过：外部业务夹具（26098215-*.xlsx）不在仓库内；设置 DI_WEB_ATTACHMENT_XLSX 指向该文件后可运行'); process.exit(0) }
const buf = fs.readFileSync(ATT)
const pick = await parseSpreadsheet(buf.buffer.slice(buf.byteOffset, buf.byteOffset+buf.byteLength) as ArrayBuffer, '监测.xlsx')
const ds:any = { name:'监测.xlsx', importedAt:1, categoryId:'', columns:pick.table.columns, rows:limitRows(pick.table).rows,
  columnTypes:pick.table.columnTypes, delimiter:',', truncated:false, extraSheets:pick.extraSheets }
const brief = buildDatasetBrief(ds)

const chapter = `## 坑外水位：两处异常与一次口径变化

### 先说什么算异常

本章把"异常"定义为两种情形之一：**单期均值偏离前后两期均值三成以上**，或**单期最小值比之前各期最小值再低五成以上**。两个判据都要看，因为只盯均值会漏掉负向极值——均值是 48 个测点的平均，一个测点的剧烈下凹被摊薄后就看不见了，而它恰恰是管涌的前兆。

### 异常一：2020-07-26 均值单日断崖

该期均值 1.82，有效样本 48；前后两期分别是 20.7（2020-07-25）与 23.42（2020-07-27）。偏离幅度为 1.82 ÷ 23.42 = 0.078，即只有后一期的 7.8%，远低于三成判据（依据：主表各观测日期列的统计）。同期的合计只有 87.22，而 2020-07-25 是 993.61、2020-07-27 是 1,124.37——合计口径下同样掉到不足一成。

但同期的最小值是 -292.51，与前两期的 -154.12、-293.96 处在同一量级，**并没有跟着均值一起塌**。这一点决定了它的性质：如果是全体测点普遍失准（采集设备故障、记录格式整体写错），最小值和均值应该同向塌陷；现在只有均值塌、极值不塌，更像是**部分测点在该期缺失或被置零**，把均值拉了下来。有效样本一栏支持这个解释——该期仍是 48 个，与相邻两期持平，说明不是样本数变化造成的。

因此本章不把它判定为水位真实下降，而判定为**该期数据不完整**，均值 1.82 不可用于趋势判断。

### 异常二：2020-07-29 最小值负向突扩

该期最小值 -561.78，而此前各期最小值最深只到 -293.96（2020-07-27），扩大倍数为 561.78 ÷ 293.96 = 1.91，即再深了约九成，超过五成判据（依据：主表各观测日期列的统计）。同期均值 27.25 反而是观测期内最高的一期，最大值为 476.42，也是最高。

这里出现的是**均值创新高与最小值创新低同时发生**——不是整体上移或整体下移，而是分布被拉开了。按双指标判据，这种"两端同时外扩"比单边变化更值得警惕：它意味着测点之间的离散度在增大，而不是整体在动。本章数据给不出各测点的逐行明细，因此**无法判定是哪一个测点、在哪个深度发生的**，只能说离散度在扩大。

### 口径变化：有效样本从 48 涨到 60

2020-07-28 起有效样本由 48 变为 52、再到 60，此前的观测日期列都是 48（依据：主表各观测日期列的统计）。这一变化直接影响上面两个异常的可比性：48 个样本下的均值与 60 个样本下的均值，分母不同，直接对比会把采集范围的变化误读成水位的变化。

本章因此只把 48 样本区间内的各期互相比，**跨过 07-28 之后不做均值对比**；07-29 的最小值判据用的是绝对值扩大倍数，不受样本数影响，结论仍然成立。

### 四类原因逐项排查

- **数据采集环节**：07-26 的均值塌陷与该期最小值不塌相矛盾，指向部分测点缺失或置零，属这一类；
- **口径或格式不统一**：有效样本 48 → 52 → 60 的变化、以及列 781 / 782 / 783 空值率 97.0%（依据：数据质量段），都说明这一份的采集范围与字段完整性在观测期内变过，属这一类；
- **真实业务突变**：07-29 的分布两端同时外扩，无法排除是真实水位变化，但需要逐测点明细才能确认；
- **统计方法造成的假异常**：均值受极端值影响大，48 个样本里一个测点的剧烈下凹就能改变均值——07-29 的均值创新高正是最大值 476.42 拉起来的，这一项不能排除。

### 可以做什么

一是把 07-26 与 07-29 两期的原始记录调出来，核对是采集缺失还是记录格式问题；二是在后续观测里统一采集范围，否则均值序列在 07-28 前后不可比；三是补一份逐测点明细，本章的两个异常都停在"分布层面"，落不到具体测点。`

const r = verifyReport(chapter, brief)
say(`\n=== 校验结果 ===`)
say(`字数 ${chapter.replace(/\s/g,'').length}｜摘要可引用数字 ${r.briefNumbers} 个`)
say(`未溯源 ${r.unsourced.length}｜算式待确认 ${r.formula.length}｜算不通 ${r.arithmetic.length}｜关系 ${r.relations.length}｜字段 ${r.fields.length}`)
for (const u of r.unsourced) say(`  未溯源: "${u.raw}" → …${(u.context ?? '').slice(-46)}`)
for (const a of r.arithmetic) say(`  算不通: ${a.expression} = ${a.claimed}（实际 ${a.actual}）`)
for (const f of r.fields) say(`  字段: ${f.name}`)
const hard = r.unsourced.length + r.arithmetic.length + r.relations.length + r.fields.length
say(hard === 0 ? '\n✅ 0 硬问题' : `\n❌ ${hard} 个硬问题`)
}
main()
