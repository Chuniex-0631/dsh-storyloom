import { crc32, inflateSync, inflateRawSync } from 'node:zlib'

export const MAX_INPUT = 16 * 1024 * 1024
export const MAX_JSON = 4 * 1024 * 1024
const MAGIC = Buffer.from('89504e470d0a1a0a', 'hex')
const utf8 = new TextDecoder('utf-8', { fatal: true })
export const isObject = x => x !== null && typeof x === 'object' && !Array.isArray(x)

function check(ok, message) {
  if (!ok) throw new Error(message)
}

export function decode64(text, limit = MAX_INPUT) {
  check(typeof text === 'string' && text.length <= Math.ceil(limit / 3) * 4 + 8, '编码数据过大或缺失。')
  const s = text.replace(/\s+/g, '')
  check(/^[A-Za-z0-9+/_-]+={0,2}$/.test(s) && s.length % 4 !== 1, '无效的 Base64 数据。')
  const bytes = Buffer.from(s, 'base64')
  check(bytes.length <= limit, '解码后超出大小限制。')
  return bytes
}

function json(bytes) {
  check(bytes.length <= MAX_JSON, '单份 JSON 解码后最多 4 MiB。')
  try {
    const obj = JSON.parse(utf8.decode(bytes))
    if (isObject(obj)) return obj
  } catch { /* Do not echo private file contents. */ }
  throw new Error('需要有效的 UTF-8 JSON 对象。')
}

function pngText(type, data, p) {
  if (type === 'tEXt') return data.subarray(p)
  if (type === 'zTXt') {
    check(data[p] === 0, 'PNG 压缩方式无效。')
    return inflateSync(data.subarray(p + 1), { maxOutputLength: MAX_JSON * 2 })
  }
  const flag = data[p++], method = data[p++]
  check((flag === 0 || flag === 1) && method === 0, 'iTXt 标志无效。')
  for (let i = 0; i < 2; i++) {
    p = data.indexOf(0, p) + 1
    check(p > 0, 'iTXt 字段残缺。')
  }
  return flag ? inflateSync(data.subarray(p), { maxOutputLength: MAX_JSON * 2 }) : data.subarray(p)
}

function png(bytes) {
  const candidates = []
  let ended = false
  for (let p = 8, n = 0; p + 12 <= bytes.length; n++) {
    const len = bytes.readUInt32BE(p), end = p + 8 + len
    check(end + 4 <= bytes.length && n < 65536, 'PNG 数据块损坏或过多。')
    const type = bytes.toString('latin1', p + 4, p + 8)
    if (type === 'IEND') { ended = true; break }
    if (['tEXt', 'iTXt', 'zTXt'].includes(type)) {
      const data = bytes.subarray(p + 8, end), pos = data.indexOf(0)
      const key = pos > 0 && pos < 80 ? data.toString('latin1', 0, pos).toLowerCase() : ''
      if (['ccv3', 'chara'].includes(key) && crc32(bytes.subarray(p + 4, end)) === bytes.readUInt32BE(end)) {
        check(candidates.length < 8, '同一 PNG 内的角色数据块过多。')
        candidates.unshift({ key, type, data, pos })
      }
    }
    p = end + 4
  }
  check(ended, 'PNG 缺少结束块。')
  for (const { key, type, data, pos } of candidates.sort((a, b) => Number(b.key === 'ccv3') - Number(a.key === 'ccv3'))) {
    try {
      const text = utf8.decode(pngText(type, data, pos + 1)).trim()
      const doc = json(text.startsWith('{') ? Buffer.from(text) : decode64(text, MAX_JSON))
      if (isCard(doc)) return { doc, source: key }
    } catch { /* A damaged V3 chunk must not shadow a working V2 chunk. */ }
  }
  throw new Error('PNG 没有可用的 ccv3 / chara 角色数据。请从酒馆导出原图或 JSON，避免截图和压缩转发。')
}

// Only inspect the central directory and the root card.json. Never extract paths or other assets.
function charx(buf) {
  const invalid = 'CHARX 目录损坏、含加密数据或使用了不支持的分卷 / ZIP64 格式。'
  let end = buf.length - 22
  for (; end >= Math.max(0, buf.length - 65557); end--) {
    if (buf.readUInt32LE(end) === 0x06054b50 && end + 22 + buf.readUInt16LE(end + 20) === buf.length) break
  }
  check(end >= Math.max(0, buf.length - 65557) && buf.readUInt32LE(end + 4) === 0, invalid)
  const count = buf.readUInt16LE(end + 10)
  let p = buf.readUInt32LE(end + 16), card
  check(count <= 4096 && p + buf.readUInt32LE(end + 12) === end, invalid)
  for (let i = 0; i < count; i++) {
    check(p + 46 <= end && buf.readUInt32LE(p) === 0x02014b50, invalid)
    const a = buf.readUInt16LE(p + 28), b = buf.readUInt16LE(p + 30), c = buf.readUInt16LE(p + 32)
    const name = buf.toString('utf8', p + 46, p + 46 + a)
    if (name === 'card.json') {
      check(!card, 'CHARX 中有多个 card.json。')
      const method = buf.readUInt16LE(p + 10), compressed = buf.readUInt32LE(p + 20)
      const size = buf.readUInt32LE(p + 24), offset = buf.readUInt32LE(p + 42)
      check(!(buf.readUInt16LE(p + 8) & 1) && [0, 8].includes(method) && size <= MAX_JSON, invalid)
      check(offset + 30 <= p && buf.readUInt32LE(offset) === 0x04034b50, invalid)
      const len = buf.readUInt16LE(offset + 26)
      const start = offset + 30 + len + buf.readUInt16LE(offset + 28)
      check(start + compressed <= p && buf.toString('utf8', offset + 30, offset + 30 + len) === name, invalid)
      check(buf.readUInt16LE(offset + 8) === method && !(buf.readUInt16LE(offset + 6) & 1), invalid)
      const raw = buf.subarray(start, start + compressed)
      try { card = method === 0 ? raw : inflateRawSync(raw, { maxOutputLength: MAX_JSON }) }
      catch { throw new Error('CHARX 数据过大或解压失败。') }
      check(card.length === size && crc32(card) === buf.readUInt32LE(p + 16), 'CHARX 校验失败。')
    }
    p += 46 + a + b + c
  }
  check(p === end && card, 'CHARX 根目录缺少唯一的 card.json。')
  return { doc: json(card), source: 'card.json' }
}

export function isCard(doc) {
  const d = isObject(doc?.data) ? doc.data : doc
  return typeof d?.name === 'string' && !!d.name.trim() &&
    (['description', 'personality', 'scenario', 'first_mes', 'mes_example'].some(k => typeof d[k] === 'string' && d[k].trim()) ||
     (Array.isArray(d.alternate_greetings) && d.alternate_greetings.some(t => typeof t === 'string' && t.trim())))
}

export function readDocument(bytes, filename = '') {
  bytes = Buffer.from(bytes)
  check(bytes.length > 0 && bytes.length <= MAX_INPUT, '文件为空或超过 16 MiB。')
  if (bytes.subarray(0, 8).equals(MAGIC)) return png(bytes)
  if (bytes[0] === 80 && bytes[1] === 75) return charx(bytes)
  if (/\.jsonl$/i.test(filename)) {
    check(bytes.length <= MAX_JSON, '聊天记录最多 4 MiB。')
    const logs = []
    for (const line of utf8.decode(bytes).split(/\r?\n/)) {
      if (!line.trim()) continue
      const msg = json(Buffer.from(line))
      if (msg.is_system || msg.chat_metadata || msg.extra?.isSmallSys) continue
      const text = typeof msg.mes === 'string' ? msg.mes : msg.swipes?.[msg.swipe_id]
      if (typeof text === 'string' && text.trim()) logs.push({ who: msg.is_user ? 'player' : 'host', text: text.slice(-2000) })
    }
    check(logs.length, '聊天记录中未找到可恢复的发言。')
    return { history: logs.slice(-16), omitted: Math.max(0, logs.length - 16) }
  }
  return { doc: json(bytes), source: 'file' }
}
