import { z } from 'zod'
import { shorten } from './card.js'

export const ASK = 'OOC：请根据刚载入的角色卡建档，只给玩家可知的前提和待填项，等我回复。'
export const HELP = 'OOC：用 /loom 附原卡，或输入 /loom demo 体验《潮汐邮局》。/loom status 查看进度，/loom note 内容 固定设定，/loom pause 暂停，/loom resume 恢复，/loom save 导出，/loom off 退出本局。'
export const PAUSE = 'OOC：已暂停本局。'
export const RESUME = 'OOC：已恢复本局，等待玩家行动。'
export const OFF = 'OOC：已退出本局。历史记录仍在，建议另开会话处理其他任务。'
export const NOTE = 'OOC：本局已固定设定\n'
export const textOf = blocks => (blocks ?? []).filter(b => b.type === 'text').map(b => b.text).join('\n').trim()

// Only explicit top-level control lines switch channels. Quotes, code and quoted examples stay literal.
export function channels(text) {
  const parts = { ic: [], ooc: [] }
  let mode = 'ic', fence = ''
  for (const line of text.split(/\r?\n/)) {
    const marker = /^ {0,3}([~]{3,}|[\x60]{3,})/.exec(line)?.[1]
    if (marker && !fence) fence = marker
    else if (fence && marker?.[0] === fence[0] && marker.length >= fence.length) fence = ''
    else if (!fence) {
      const match = /^ {0,3}(ooc|ic)\s*[:：]\s*(.*)$/i.exec(line)
      if (match) {
        mode = match[1].toLowerCase()
        parts[mode].push(match[2])
        continue
      }
      if (/^ {0,3}---+\s*$/.test(line)) { mode = 'ic'; continue }
    }
    parts[mode].push(line)
  }
  return { ic: parts.ic.join('\n').trim(), ooc: parts.ooc.join('\n').trim() }
}

export function parseReply(raw) {
  const output = { body: [], panel: [], memory: [] }
  let section = 'body', fence = ''
  for (const line of raw.split(/\r?\n/)) {
    const marker = /^ {0,3}([~]{3,}|[\x60]{3,})/.exec(line)?.[1]
    if (marker && !fence) fence = marker
    else if (fence && marker?.[0] === fence[0] && marker.length >= fence.length) fence = ''
    else if (!fence) {
      const header = /^ {0,3}(?:#{1,5}\s*|\*\*)?(状态栏|OOC\s*[:：]\s*剧情记忆检查点)(?:\*\*)?\s*[:：]?\s*(.*)$/i.exec(line)
      if (header) {
        section = header[1] === '状态栏' ? 'panel' : 'memory'
        if (header[2]) output[section].push(header[2])
        continue
      }
    }
    output[section].push(line)
  }
  return { body: channels(output.body.join('\n')).ic, panel: output.panel.join('\n').trim().slice(0, 2400),
    memory: shorten(output.memory.join('\n').trim(), 3600) }
}

export const initial = () => ({
  id: '', phase: 'off', paused: false, turn: 0, merged: 0, player: '', panel: '', memory: '', anchors: [],
  recent: [], pending: [], input: '', reply: '', stale: false
})
const schema = z.object({
  id: z.string(), phase: z.enum(['off', 'setup', 'waiting', 'play']), paused: z.boolean(),
  turn: z.number(), merged: z.number(), player: z.string(), panel: z.string(), memory: z.string(),
  recent: z.array(z.object({ who: z.enum(['player', 'host']), text: z.string() })),
  pending: z.array(z.string()), anchors: z.array(z.string()), input: z.string(), reply: z.string(), stale: z.boolean()
})
const viewSchema = schema.pick({ phase: true, paused: true, turn: true, merged: true, panel: true, stale: true })
export const view = state => viewSchema.parse(state)

function command(state, data) {
  if (!state.pending.includes(data.commandId)) return state
  const pending = state.pending.filter(id => id !== data.commandId)
  const current = { ...state, pending }
  if (data.kind !== 'success') return current
  const text = data.text ?? ''
  const load = /^OOC：织幕已载入 · (新局|续玩|暂停) · 第 (\d+) 回合 · 记忆 (\d+)\n/.exec(text)
  if (load) return {
    ...initial(), pending, id: data.commandId, phase: load[1] === '新局' ? 'setup' : 'play',
    paused: load[1] === '暂停', turn: Number(load[2]), merged: Number(load[3]),
    panel: text.split('\n恢复状态\n').slice(1).join('\n恢复状态\n').slice(0, 2400)
  }
  if (text === OFF) return { ...initial(), pending }
  if (!state.id) return current
  if (text === PAUSE || text === RESUME) return { ...current, paused: text === PAUSE }
  if (text.startsWith(NOTE)) return { ...current, anchors: [...state.anchors, text.slice(NOTE.length)].slice(-16) }
  return current
}

export function classify(input) {
  const { ic, ooc } = channels(input)
  const pause = /^(?:暂停|暂停游戏|暂停剧情|pause)[。.!！]?$/i.test(ooc)
  const resume = /^(?:恢复|恢复游戏|恢复剧情|resume)[。.!！]?$/i.test(ooc)
  const proceed = /^(?:继续|继续游戏|继续剧情|接着演|开始游戏|开场|continue)[。.!！]?$/i.test(ooc)
  return { ic, ooc, pause, resume, proceed, metaOnly: !ic && !!ooc && !proceed }
}

function settle(s) {
  const next = { ...s, input: '', reply: '' }
  if (!s.input || !s.reply) return next
  const { ic, ooc, pause, resume, metaOnly } = classify(s.input)
  if (pause || resume) next.paused = pause
  if (next.paused || pause) return next
  if (s.phase === 'setup') return { ...next, phase: 'waiting' }
  if (ooc && !resume && s.input !== ASK) {
    // OOC instructions are private context, never part of keyword matching.
    next.anchors = [...s.anchors, 'OOC（仅明确修订生效）' + shorten(ooc, 500)].slice(-16)
  }
  const { panel, memory, body } = parseReply(s.reply)
  if (memory) { next.memory = memory; next.merged = s.turn }
  if (metaOnly) return next
  if (s.phase === 'waiting' && ic) next.player = shorten([s.player, ic].filter(Boolean).join('\n'), 4800)
  if (!body || (s.phase === 'waiting' && !panel)) return next
  next.phase = 'play'
  next.turn++
  next.stale = !panel
  if (panel) next.panel = panel
  if (memory) next.merged = next.turn
  const recent = [...s.recent]
  if (ic && s.phase === 'play') recent.push({ who: 'player', text: shorten(ic, 1100) })
  recent.push({ who: 'host', text: shorten(body, 1800) })
  next.recent = recent.slice(-16)
  return next
}

export function fold(s, { type, data }) {
  if (type === 'command/run' && data.name === 'loom') return { ...s, pending: [...s.pending, data.commandId].slice(-32) }
  if (type === 'command/done') return command(s, data)
  if (!s.id) return s
  switch (type) {
    case 'turn/start': return { ...s, input: '', reply: '' }
    case 'user/message':
      if (data.source?.kind !== 'user') return s
      return { ...s, input: [s.input, textOf(data.content)].filter(Boolean).join('\n').slice(-16000) }
    case 'assistant/message': {
      const reply = textOf(data.message.content)
      return data.interrupted || !reply ? s : { ...s, reply: reply.slice(-24000) }
    }
    case 'turn/end':
      return data.reason?.kind === 'completed' ? settle(s) : { ...s, input: '', reply: '' }
    default: return s
  }
}

export const projection = {
  key: 'storyloom', stateSchema: schema, stateVersion: 1, init: initial, apply: fold,
  wire: { viewSchema, view, summary: false }
}

export function recentOf(game, state) {
  const prior = Array.isArray(game.resume?.recent) ? game.resume.recent : []
  return [...prior.filter(x => ['player', 'host'].includes(x?.who) && typeof x.text === 'string').map(x => ({
    who: x.who, text: shorten(x.who === 'host' ? parseReply(x.text).body : channels(x.text).ic, 1800)
  })).filter(x => x.text), ...state.recent].slice(-16)
}

export function snapshot(game, state) {
  const { name, spec, character_version, source } = game.card
  const old = game.resume ?? {}
  const recent = recentOf(game, state)
  const anchors = [...(Array.isArray(old.anchors) ? old.anchors : []), ...state.anchors].slice(-16)
  const result = {
    ...old, save_version: 2, card: { name, spec, character_version, source, opening: old.opening ?? null },
    branch: { name: '主线', ...old.branch, turn: state.turn },
    player: old.player ?? { persona: game.persona, answers: state.player },
    paused: state.paused, checkpoint: { last_merged_turn: state.merged },
    memory: state.memory || old.memory || '', anchors,
    state: state.panel ? { panel: state.panel, stale: state.stale } : old.state ?? null,
    recent, resume_from: state.recent.length ? { last_line: recent.at(-1)?.text, waiting_for: '玩家' } : old.resume_from,
    dependencies: old.dependencies ?? [name + ' 原卡', ...(game.lore.length ? ['使用过的外置世界书（如有）'] : [])]
  }
  delete result.opening
  if (JSON.stringify(result).length > 120000) throw Error('当前进度过长，请先让模型生成精简检查点。')
  return result
}
