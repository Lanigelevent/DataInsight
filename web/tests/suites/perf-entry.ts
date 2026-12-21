/* 大数据集在端到端场景的真实成本 */
import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv', 'utf8'))
const d = { id:'x', name:'x.csv', importedAt:1, categoryId:'', columns:t.columns, rows:t.rows, columnTypes: inferTypes(t.rows, t.columns.length), delimiter:',', truncated:false }
const brief = buildDatasetBrief(d)
// localStorage 体积
const json = JSON.stringify(d)
say(`9994 行数据集 JSON 体积: ${(json.length/1024/1024).toFixed(2)} MB`)
say(`AI 摘要长度: ${brief.length} 字`)
say(`摘要只占全量数据的: ${(brief.length/json.length*100).toFixed(2)}%`)
// 宽表场景
const wide = parseDelimited('a,b,c\n' + Array.from({length:200},(_,i)=>`${i},${i*2},${i*3}`).join('\n'))
const wd = { id:'w', name:'w.csv', importedAt:1, categoryId:'', columns:wide.columns, rows:wide.rows, columnTypes: inferTypes(wide.rows, wide.columns.length), delimiter:',', truncated:false }
say(`\n3 列 × 200 行小数据集摘要: ${buildDatasetBrief(wd).length} 字`)
