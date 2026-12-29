/* DataInsight · 零依赖 zip 读写（xlsx / ods / docx 都是 zip 封装，导出的 docx/xlsx 也用它）
 *
 * 只做本产品需要的子集，四条口径：
 *   读   走中央目录取条目（stored / deflate），**不落盘解包**——条目只在内存里按名取，
 *        因此不存在 zip-slip；仍然设上限防压缩炸弹（条目数 / 单条 / 总量）。
 *   写   一律先 deflate，压不小就改存原样；文件名按 UTF-8 标记（0x0800）。
 *   认   读不了就抛出人话，不把「像是 zip 但打不开」当成「空表格」。
 *   限   上限是**判据**不是猜的：超了直接报错并说明是哪一项超了。
 */
const zlib = require('node:zlib')

const EOCD_SIG = 0x06054b50
const CEN_SIG = 0x02014b50
const LOC_SIG = 0x04034b50

const MAX_ENTRIES = 4096
const MAX_ENTRY_BYTES = 48 * 1024 * 1024
const MAX_TOTAL_BYTES = 96 * 1024 * 1024

/* ---------- CRC32（zip 条目校验；与 zlib 的 crc32 同口径） ---------- */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function findEocd(buf) {
  const floor = Math.max(0, buf.length - 22 - 0xffff)
  for (let i = buf.length - 22; i >= floor; i -= 1) {
    if (buf.readUInt32LE(i) === EOCD_SIG) return i
  }
  return -1
}

/**
 * 读 zip：返回 Map<name, Buffer>（同名条目出现两次按损坏处理，不静默取后者）。
 * 只认单卷、非 zip64 的包——xlsx/ods/docx 的正常产物都落在这个范围内；
 * 超出范围说明文件不是这一类，报错比猜更诚实。
 */
function readZip(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw new Error('不是有效的 zip 包：文件太短')
  const eocd = findEocd(buf)
  if (eocd < 0) throw new Error('不是有效的 zip 包：没有找到中央目录（文件可能只下载了一半）')
  const entries = buf.readUInt16LE(eocd + 10)
  const cdSize = buf.readUInt32LE(eocd + 12)
  const cdOffset = buf.readUInt32LE(eocd + 16)
  if (entries === 0xffff || cdOffset === 0xffffffff) throw new Error('暂不支持 zip64 包（文件过大或来自特殊工具）')
  if (entries > MAX_ENTRIES) throw new Error(`zip 条目过多（${entries} > ${MAX_ENTRIES}），已拒绝解析`)
  if (cdOffset + cdSize > buf.length) throw new Error('zip 中央目录越界：文件可能损坏')

  const out = new Map()
  let total = 0
  let at = cdOffset
  for (let n = 0; n < entries; n += 1) {
    if (at + 46 > buf.length || buf.readUInt32LE(at) !== CEN_SIG) throw new Error('zip 中央目录损坏：条目头不对')
    const flags = buf.readUInt16LE(at + 8)
    const method = buf.readUInt16LE(at + 10)
    const csize = buf.readUInt32LE(at + 20)
    const usize = buf.readUInt32LE(at + 24)
    const nameLen = buf.readUInt16LE(at + 28)
    const extraLen = buf.readUInt16LE(at + 30)
    const commentLen = buf.readUInt16LE(at + 32)
    const localOffset = buf.readUInt32LE(at + 42)
    const rawName = buf.subarray(at + 46, at + 46 + nameLen)
    const name = rawName.toString('utf8')
    at += 46 + nameLen + extraLen + commentLen

    if (!name) throw new Error('zip 条目名为空：包已损坏')
    if (out.has(name)) throw new Error(`zip 里同一个条目出现了两次：${name}`)
    if (usize > MAX_ENTRY_BYTES) throw new Error(`zip 条目 ${name} 解压后 ${usize} 字节，超过单条上限`)
    if (usize > 0 && total + usize > MAX_TOTAL_BYTES) throw new Error(`zip 解压总量超过 ${MAX_TOTAL_BYTES} 字节上限，已拒绝解析`)
    if (flags & 0x1) throw new Error(`zip 条目 ${name} 被加密，暂不支持`)

    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== LOC_SIG) {
      throw new Error(`zip 条目 ${name} 的本地头损坏`)
    }
    const locNameLen = buf.readUInt16LE(localOffset + 26)
    const locExtraLen = buf.readUInt16LE(localOffset + 28)
    const start = localOffset + 30 + locNameLen + locExtraLen
    if (start + csize > buf.length) throw new Error(`zip 条目 ${name} 的数据越界`)
    const raw = buf.subarray(start, start + csize)
    /* 预算按**实际解压字节**计（I-1 2026-12-29）：中央目录声明的 usize 只是被测数据的自述，
     * 伪造 usize=0 曾能把单条/总量检查整段绕过——解压却不查账，等于预算不存在。
     * 这里先把剩余预算当 maxOutputLength，解出后再按 data.length 记账并核对声明值。 */
    const remaining = MAX_TOTAL_BYTES - total
    if (remaining <= 0) throw new Error(`zip 解压总量超过 ${MAX_TOTAL_BYTES} 字节上限，已拒绝解析`)
    let data
    if (method === 0) data = Buffer.from(raw)
    else if (method === 8) {
      try {
        data = zlib.inflateRawSync(raw, { maxOutputLength: Math.min(MAX_ENTRY_BYTES, remaining) })
      } catch (err) {
        if (/larger than|maxOutputLength|Cannot create a Buffer/i.test(String(err && err.message))) {
          throw new Error(`zip 条目 ${name} 解压后超过上限（单条 ${MAX_ENTRY_BYTES} / 总 ${MAX_TOTAL_BYTES} 字节），已拒绝解析`)
        }
        throw new Error(`zip 条目 ${name} 解压失败：${err.message}`)
      }
    } else throw new Error(`zip 条目 ${name} 用了暂不支持的压缩方式（method=${method}）`)
    if (data.length > MAX_ENTRY_BYTES) throw new Error(`zip 条目 ${name} 解压后 ${data.length} 字节，超过单条上限`)
    total += data.length
    if (total > MAX_TOTAL_BYTES) throw new Error(`zip 解压总量超过 ${MAX_TOTAL_BYTES} 字节上限，已拒绝解析`)
    if (usize === 0 && data.length > 0) {
      throw new Error(`zip 条目 ${name} 声明未压缩长度为 0，实际解出 ${data.length} 字节：声明不实，已拒绝解析`)
    }
    if (usize > 0 && data.length !== usize) throw new Error(`zip 条目 ${name} 解压后长度不符（声明 ${usize}，实际 ${data.length}）`)
    out.set(name, data)
  }
  return out
}

function dosDateTime(date) {
  const d = date instanceof Date ? date : new Date()
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2)
  const day = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
  return { time, day }
}

/**
 * 写 zip：entries = [{name, data}]（data 为 Buffer 或字符串）。
 * 压缩后不比原样小就存原样——省不了字节时不引入解压依赖。
 */
function writeZip(entries) {
  if (!Array.isArray(entries) || entries.length === 0) throw new Error('writeZip 需要至少一个条目')
  if (entries.length > MAX_ENTRIES) throw new Error(`writeZip 条目过多（${entries.length}）`)
  const { time, day } = dosDateTime(new Date())
  const localParts = []
  const centralParts = []
  let offset = 0

  for (const entry of entries) {
    const name = String(entry && entry.name)
    if (!name || name.startsWith('/') || name.includes('..') || name.includes('\\')) {
      throw new Error(`writeZip 条目名不合法：${name}`)
    }
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data), 'utf8')
    if (raw.length > MAX_ENTRY_BYTES) throw new Error(`writeZip 条目 ${name} 超过单条上限`)
    const deflated = zlib.deflateRawSync(raw, { level: 9 })
    const useDeflate = deflated.length < raw.length
    const body = useDeflate ? deflated : raw
    const method = useDeflate ? 8 : 0
    const crc = crc32(raw)
    const nameBuf = Buffer.from(name, 'utf8')

    const local = Buffer.alloc(30)
    local.writeUInt32LE(LOC_SIG, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6) // UTF-8 文件名
    local.writeUInt16LE(method, 8)
    local.writeUInt16LE(time, 10)
    local.writeUInt16LE(day, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)
    localParts.push(local, nameBuf, body)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(CEN_SIG, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(method, 10)
    central.writeUInt16LE(time, 12)
    central.writeUInt16LE(day, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(body.length, 20)
    central.writeUInt32LE(raw.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(offset, 42)
    centralParts.push(central, nameBuf)

    offset += local.length + nameBuf.length + body.length
    if (offset > 0xffffffff) throw new Error('writeZip 输出超过 4GB，暂不支持 zip64')
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(EOCD_SIG, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralSize, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...localParts, ...centralParts, eocd])
}

module.exports = { readZip, writeZip, crc32, MAX_ENTRIES, MAX_ENTRY_BYTES, MAX_TOTAL_BYTES }
