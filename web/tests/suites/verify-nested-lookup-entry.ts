const pure = /(.{1,24}?)\s*(高于|低于|领先|落后于|多于|少于)\s*(.{1,24}?)(?:[。，、；！？\s]|$)/
for (const probe of [
  'Consumer 的利润率领先 Home Office。',
  'Consumer 的利润率高于 Home Office。',
  'Consumer 的利润率高于 Corporate。',
]) {
  const m = pure.exec(probe)
  say(`"${probe}"`)
  say(`  →`, m ? `第一组=[${m[1]}] 词=[${m[2]}] 第三组=[${m[3]}]` : '不匹配')
}
// 模拟继承查找
const labels = new Map<string, number>([
  ['Consumer', 1161401.34], ['Consumer·利润率', 11.5],
  ['Corporate', 706146.44], ['Corporate·利润率', 13],
  ['Home Office', 429653.29], ['Home Office·利润率', 14],
])
const findInherited = (text: string, kind: string) =>
  [...labels.entries()].filter(([key]) => {
    const sep = key.indexOf('·')
    if (sep === -1) return false
    return key.slice(sep + 1) === kind && text.includes(key.slice(0, sep))
  })
for (const [text, kind] of [['Corporate', '利润率'], ['Home Office', '利润率']] as const) {
  const hits = findInherited(text, kind)
  say(`继承查找 text="${text}" kind="${kind}" → ${hits.length} 个：${hits.map(([k,v])=>`${k}=${v}`).join('、')}`)
}
