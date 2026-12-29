import { test } from 'node:test'
import assert from 'node:assert/strict'
import { crc32, deflateSync, deflateRawSync } from 'node:zlib'
import { readDocument, decode64, MAX_INPUT } from '../lib/read.js'
import { importGame, macros, activeLore } from '../lib/card.js'

const doc = { name: '舟', description: '住在渡口。', character_version: '1' }
const v3 = { spec: 'chara_card_v3', data: { ...doc, name: '斐', alternate_greetings: ['b', 'c'] } }
const file = obj => ({ name: 'a.json', bytes: Buffer.from(JSON.stringify(obj)) })
const cat = (...x) => Buffer.concat(x.map(v => Buffer.from(v)))
function be(n) { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b }
function chunk(type, data) {
  const block = cat(type, data)
  return cat(be(data.length), block, be(crc32(block)))
}
function png(...chunks) {
  return cat(Buffer.from('89504e470d0a1a0a', 'hex'), ...chunks, chunk('IEND', ''))
}
function zip(name, data, method = 8) {
  const raw = method === 0 ? data : deflateRawSync(data)
  const local = Buffer.alloc(30), central = Buffer.alloc(46), end = Buffer.alloc(22)
  local.writeUInt32LE(0x04034b50)
  local.writeUInt16LE(method, 8)
  local.writeUInt32LE(crc32(data), 14)
  local.writeUInt32LE(raw.length, 18)
  local.writeUInt32LE(data.length, 22)
  local.writeUInt16LE(name.length, 26)
  central.writeUInt32LE(0x02014b50)
  local.copy(central, 6, 4)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(1, 8)
  end.writeUInt16LE(1, 10)
  end.writeUInt32LE(central.length + name.length, 12)
  end.writeUInt32LE(local.length + name.length + raw.length, 16)
  return cat(local, name, raw, central, name, end)
}

test('V1, V2, V3, Unicode and literal macros', () => {
  for (const data of [doc, { spec: 'chara_card_v2', data: doc }, v3]) {
    const { card } = importGame([file(data)])
    assert.equal(card.name, (data.data ?? data).name)
    assert.equal(macros('{{char}} <bot> {{USER}} {{run::x}}', card, '$&'), card.name + ' ' + card.name + ' $& {{run::x}}')
  }
})

test('PNG prefers ccv3, keeps valid chara when V3 is empty or the checksum is bad', () => {
  const a = chunk('tEXt', cat('chara\0', file(doc).bytes.toString('base64')))
  const b = chunk('tEXt', cat('ccv3\0', file(v3).bytes.toString('base64')))
  assert.equal(readDocument(png(b, a)).doc.data.name, '斐')
  assert.equal(readDocument(png(a, chunk('tEXt', 'ccv3\0{}'))).source, 'chara')
  b[b.length - 1] ^= 1
  assert.equal(readDocument(png(a, b)).source, 'chara')
  assert.throws(() => readDocument(png(b)), /PNG/)
  assert.throws(() => readDocument(png(a).subarray(0, -3)), /PNG/)
})

test('iTXt and zTXt accept plain and compressed card data', () => {
  const bytes = file(v3).bytes
  for (const packet of [chunk('iTXt', cat('ccv3\0\0\0zh\0\0', bytes)),
    chunk('iTXt', cat('ccv3\0\x01\0\0\0', deflateSync(bytes))),
    chunk('zTXt', cat('ccv3\0\0', deflateSync(bytes)))]) {
    assert.equal(readDocument(png(packet)).doc.data.name, '斐')
  }
})

test('CHARX accepts stored and deflated root cards, rejects nested paths, bad CRC and unsupported codecs', () => {
  for (const method of [0, 8]) {
    const bytes = zip('card.json', file(v3).bytes, method)
    assert.equal(readDocument(bytes).doc.data.name, '斐')
    bytes[bytes.length - 22 - 9 - 46 + 16] ^= 1
    assert.throws(() => readDocument(bytes), /校验/)
  }
  assert.throws(() => readDocument(zip('../card.json', file(doc).bytes)), /根目录/)
  assert.throws(() => readDocument(zip('card.json', file(doc).bytes, 9)), /CHARX/)
  assert.throws(() => readDocument(Buffer.from('PK')), /CHARX/)
})

test('malformed, oversize and ambiguous imports have actionable errors', () => {
  assert.throws(() => decode64('!!!'), /Base64/)
  assert.throws(() => readDocument(Buffer.from('oops')), /JSON/)
  assert.throws(() => readDocument(Buffer.alloc(MAX_INPUT + 1)), /16 MiB/)
  assert.throws(() => importGame([file(doc), file(v3)]), /一张/)
  assert.throws(() => importGame([file({ entries: {} })]), /原始角色卡/)
  assert.throws(() => importGame([file(doc), file({ save_version: 2, card: { name: '其他' }, state: {} })]), /不匹配/)
  assert.throws(() => importGame([file(doc), file({ save_version: 2, card: { name: '舟', character_version: '9' }, state: {} })]), /不匹配/)
})

test('sidecars are order independent and no external script is evaluated', () => {
  const book = { entries: { 0: { key: ['雨'], content: '有伞' }, 1: { key: ['/a+/'], content: 'ignored' } } }
  const game = importGame([file({ persona: { name: '林' } }), file(book), file({ ...doc,
    character_book: { entries: [{ constant: true, content: '风' }, { disable: true, content: '雪' }] },
    extensions: { regex_scripts: ['never'] } })])
  assert.equal(game.persona.name, '林')
  assert.equal(game.notes.length, 2)
  assert.deepEqual(activeLore(game.lore, ['雨']), ['风', '有伞'])
  assert.deepEqual(activeLore(game.lore, []), ['风'])
})

test('world book depth, AND/NOT, case, whole word, priority and budget', () => {
  const rows = [0, 1, 2, 3].map(n => ({ key: ['X'], keysecondary: ['Y', 'Z'], selectiveLogic: n,
    selective: true, caseSensitive: true, matchWholeWords: true, scanDepth: 1, content: String(n), order: n }))
  const { lore } = importGame([file(doc), file({ entries: [...rows, { key: ['X'], scanDepth: 0, content: 'skip' }] })])
  assert.deepEqual(activeLore(lore, ['X']), ['2', '1'])
  assert.deepEqual(activeLore(lore, ['X Y']), ['1', '0'])
  assert.deepEqual(activeLore(lore, ['X Y Z']), ['3', '0'])
  assert.deepEqual(activeLore(lore, ['X Y Z'], 1), ['3'])
  for (const messages of [['x'], ['aX'], ['X', 'later']]) assert.deepEqual(activeLore(lore, messages), [])
})

test('JSONL ignores metadata, system entries and unselected swipes', () => {
  const rows = [{ chat_metadata: {} }, { mes: 'ignore', is_system: true }, { is_user: true, mes: '问' },
    { mes: '答', swipes: ['不要重播'] }, { swipe_id: 1, swipes: ['a', 'b'] }]
  const game = importGame([file(doc), { name: 'history.jsonl', bytes: Buffer.from(rows.map(x => JSON.stringify(x)).join('\n')) }])
  assert.deepEqual(game.resume.recent.map(x => x.text), ['问', '答', 'b'])
})
