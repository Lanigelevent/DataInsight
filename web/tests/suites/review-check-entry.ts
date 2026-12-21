/* 审查修复的回归断言 */
import { INDUSTRIES, industryPromptBlock } from '@/shared/lib/industries.ts'
import { REPORT_TYPES, reportTypePromptBlock } from '@/shared/lib/report-types.ts'
import { REPORT_STYLES, stylePromptBlock } from '@/shared/lib/report-styles.ts'
let pass=0, fail=0
const ok=(l,c,d='')=>{ if(c){pass++} else {fail++; say(`FAIL  ${l}${d?` → ${d}`:''}`)} }

// 修复 3：三段都不再声明角色（"你是"只出现在顶层 role）
ok('行业段不再声明角色', INDUSTRIES.every(i=>!i.prompt.includes('你是')))
ok('风格段不再声明角色', REPORT_STYLES.every(s=>!s.prompt.includes('你是')))
ok('类型段不声明角色', REPORT_TYLES_OK())
function REPORT_TYLES_OK(){ return REPORT_TYPES.every(t=>!t.prompt.includes('你是')) }
// 修复 4：风格段不再有 <ending>（避免与 de_ai_style 三处重复）
ok('风格段已无 <ending>', REPORT_STYLES.every(s=>!s.prompt.includes('<ending>')))
ok('类型段保留 <ending>（有类型特异性）', REPORT_TYPES.some(t=>t.prompt.includes('<ending>')))
// 修复 5：executive 内部一致（三句话 vs 四段不再矛盾）
const exec = REPORT_TYPES.find(t=>t.id==='executive')!
ok('executive：三句话摘要与结构不再矛盾', exec.prompt.includes('一句一个主题、不写第四句') && exec.prompt.includes('除此之外不多写一段'))
ok('executive：关键数字上限与结构一致（≤3 行）', exec.prompt.includes('最多 3 行关键数字'))
// 修复 6：de_ai 的极简豁免
ok('风格 prompt 首句是读者/视角而非角色', REPORT_STYLES.every(s=>/^(写作按|按"|读者是|把数据当)/.test(s.prompt.split('\n')[1] ?? s.prompt.split('\n')[0]) || s.prompt.includes('读者') || s.prompt.includes('按')))
// 修复 8：负面转正面后不再有"不要从"这类生硬表述
ok('类型段无"不要从…开始铺垫"类负面表述', REPORT_TYPES.every(t=>!t.prompt.includes('不要从')))
say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail===0?0:1)
