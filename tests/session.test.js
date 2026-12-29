import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ASK, NOTE, PAUSE, RESUME, OFF, channels, fold, initial, parseReply, projection, snapshot, view } from '../lib/session.js'
import { contextFor, RULES } from '../lib/prompt.js'
import { importGame } from '../lib/card.js'

const demo = { name: 'demo.json', bytes: readFileSync(new URL('../examples/tidepost.json', import.meta.url)) }
const game = importGame([demo])
const open = 'OOC：织幕已载入 · 新局 · 第 0 回合 · 记忆 0\n岑汐'
const answer = 'OOC：小林，来寄信。\n\n---\n\n信封滑到柜台上。\n\n**状态栏**\n黄昏 · 邮局'
const events = (state, entries) => entries.reduce((s, [type, data]) => fold(s, { type, data }), state)
const blocks = text => [{ type: 'text', text }]
const cmd = (state, text, commandId = 'c1') => events(state, [
  ['command/run', { name: 'loom', commandId }], ['command/done', { commandId, text, kind: 'success' }]
])
const exchange = (state, input, reply, kind = 'completed') => events(state, [
  ['turn/start', {}],
  ['user/message', { source: { kind: 'user' }, content: blocks(input) }],
  ['user/message', { source: { kind: 'context', form: 'snapshot' }, content: blocks('不应触发邮戳') }],
  ['assistant/message', { message: { content: blocks(reply) } }],
  ['turn/end', { reason: { kind } }]
])
const start = () => cmd(initial(), open)
const waiting = () => exchange(start(), ASK, 'OOC：怎么称呼？')
const playing = () => exchange(waiting(), '小林，来寄信。', answer)
const scene = (state, input, current = game) => JSON.parse(contextFor(current, state, input).split('\n').slice(1).join('\n'))

test('session scope, matching command ids and failed commands', () => {
  const clean = initial()
  assert.equal(contextFor(game, clean, 'hello'), '')
  assert.equal(fold(clean, { type: 'command/done', data: { commandId: 'w', text: open } }), clean)
  const failed = events(clean, [['command/run', { name: 'loom', commandId: 'w' }], ['command/done', { commandId: 'w', text: open, kind: 'error' }]])
  assert.deepEqual(failed, clean)
  assert.deepEqual(cmd(playing(), OFF), clean)
  assert.ok(!RULES.includes('岑汐'))
})

test('setup, clarification, partial answers, confirmation and opening count only once', () => {
  const s = waiting()
  assert.equal(s.phase, 'waiting')
  const incomplete = exchange(s, '小林', 'OOC：来办什么事情？')
  assert.equal(incomplete.turn, 0)
  const now = exchange(incomplete, '寄信', answer)
  assert.equal(now.turn, 1)
  assert.equal(now.player, '小林\n寄信')
  assert.equal(now.recent.length, 1)
  assert.equal(now.panel, '黄昏 · 邮局')
  assert.ok(!scene(now, '我笑笑').openings)
  assert.deepEqual(projection.stateSchema.parse(now), now)
  assert.ok(!JSON.stringify(view(now)).includes('小林'))
})

test('quoted, blockquoted and fenced OOC do not become commands', () => {
  for (const text of ['“OOC：暂停”', '> OOC: pause', '示例\n~~~\nOOC：暂停\n~~~', '    OOC：暂停']) {
    assert.equal(channels(text).ooc, '')
  }
  assert.deepEqual(channels('oOc: 不加旁白\nIC：我敲门'), { ooc: '不加旁白', ic: '我敲门' })
  assert.deepEqual(channels('OOC：来信\n---\n“好。”'), { ooc: '来信', ic: '“好。”' })
  assert.equal(parseReply('~~~\n**状态栏**\n假的\n~~~').panel, '')
})

test('pure OOC never consumes a turn or leaks terms into the next world book match', () => {
  const s = exchange(playing(), 'OOC：说说邮戳。', '误演\n**状态栏**\n午夜')
  assert.equal(s.turn, 1)
  assert.equal(s.panel, '黄昏 · 邮局')
  assert.deepEqual(scene(s, '看看四周').lore, [])
  assert.deepEqual(scene(s, 'OOC：邮戳').lore, [])
  assert.equal(scene(s, 'OOC：挂钟\nIC：我看邮戳').lore.length, 1)
  assert.match(scene(s, '我看邮戳').lore[0], /原模/)
  assert.equal(exchange(s, 'OOC：继续', '外面起风了。').turn, 2)
})

test('pause blocks new turns, resume and next mixed action work, interruptions never settle', () => {
  const s = cmd(playing(), PAUSE)
  assert.equal(exchange(s, '离开', '你走了。').turn, 1)
  assert.match(scene(cmd(start(), PAUSE), '你好').stage, /暂停/)
  const running = cmd(s, RESUME)
  for (const reason of ['max-tokens', 'error', 'cancelled']) assert.deepEqual(exchange(running, '离开', answer, reason), running)
  const next = exchange(running, 'OOC：写短一点\nIC：开门。', '风起了。\n**状态栏**\n门口')
  assert.equal(next.turn, 2)
  assert.equal(next.panel, '门口')
  assert.equal(next.recent.at(-2).text, '开门。')
  assert.equal(exchange(next, 'OOC：暂停', 'OOC：已暂停').paused, true)
})

test('checkpoint cadence, stale panel, replay and memory boundaries', () => {
  let s = playing()
  for (let n = 2; n <= 9; n++) s = exchange(s, '听。', '有风。')
  assert.match(scene(s, '再听。').checkpoint, /必须/)
  assert.equal(s.stale, true)
  const a = exchange(s, '听。', '听见了。\n**状态栏**\n柜台\nOOC：剧情记忆检查点\n小林在柜台等候。')
  assert.equal(a.merged, 10)
  assert.equal(a.memory, '小林在柜台等候。')
  assert.equal(a.panel, '柜台')
  assert.ok(a.recent.length <= 16)
  const b = exchange(s, '离开。', '门关上。')
  assert.equal(b.merged, 0)
  assert.ok(!JSON.stringify(b).includes('等候'))
})

test('portable save retains player and corrections without raw card, secrets or unrelated state', () => {
  const s = cmd(playing(), NOTE + '不要跳过黄昏。')
  const data = snapshot(game, s)
  assert.equal(data.save_version, 2)
  assert.equal(data.branch.turn, 1)
  assert.ok(!JSON.stringify(data).includes('原模'))
  const current = importGame([{ name: 'save.json', bytes: Buffer.from(JSON.stringify(data)) }, demo])
  assert.equal(current.resume.player.answers, s.player)
  assert.ok(current.resume.anchors.includes('不要跳过黄昏。'))
  const restored = cmd(initial(), 'OOC：织幕已载入 · 续玩 · 第 1 回合 · 记忆 0\n岑汐\n恢复状态\n黄昏 · 邮局')
  assert.equal(restored.panel, s.panel)
  assert.equal(scene(restored, '继续', current).openings, undefined)
  assert.deepEqual(snapshot(current, restored).recent, data.recent)
})
