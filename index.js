import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { MAX_INPUT, decode64 } from './lib/read.js'
import { importGame } from './lib/card.js'
import { RULES, contextFor } from './lib/prompt.js'
import { ASK, HELP, NOTE, PAUSE, RESUME, OFF, ACCEPT_OPENING, projection, textOf, snapshot, recordsOf } from './lib/session.js'

export const name = 'storyloom'
export const inject = ['agents', 'commands', 'sessionProjections', 'systemPrompt', 'tools', 'storageDomain', 'attachments']

const domainSpec = {
  name: 'storyloom', version: 1, layout: 'per-record',
  tables: { cards: { valueSchema: z.object({ payload: z.string() }) } }
}
const demo = readFileSync(new URL('./examples/tidepost.json', import.meta.url))
const success = text => ({ kind: 'success', text })
const failure = text => ({ kind: 'error', text: 'OOC：' + text })
const onlyText = s => s.replace(/[\x00-\x1f<>[\]()*_~\x60!\\#|]/g, ' ').trim()

async function attached(ctx, blocks, signal) {
  let total = 0
  if (blocks.length > 10) throw Error('一次最多选择 10 个文件。')
  const files = []
  for (const block of blocks) {
    const chunks = []
    const add = chunk => {
      total += chunk.byteLength
      if (total > MAX_INPUT) throw Error('附件合计超过 16 MiB。')
      chunks.push(chunk)
    }
    if (block.type === 'image') add((await ctx.attachments.readImage(block.attachment, signal)).data)
    else for await (const chunk of ctx.attachments.readFileStream(block.attachment, signal)) add(chunk)
    files.push({ name: block.attachment.name ?? '', bytes: Buffer.concat(chunks) })
  }
  return files
}

function upload(raw) {
  if (raw.length > Math.ceil(MAX_INPUT * 4 / 3) + 4096) throw Error('上传总量超过 16 MiB。')
  let rows
  try { rows = JSON.parse(raw) } catch { throw Error('文件传输中断，请重新选择。') }
  if (!Array.isArray(rows) || !rows.length || rows.length > 10) throw Error('请选择 1–10 个文件。')
  return rows.map(f => ({ name: typeof f?.name === 'string' ? f.name : '', bytes: decode64(f?.data) }))
}

function describe(s, game) {
  const panel = s.panel
  const records = recordsOf(game, s)
  const label = s.paused ? '已暂停' : s.phase === 'play' ? '剧情中' : '等待建档'
  return ['OOC：' + onlyText(game.card.name) + ' · ' + label + ' · 第 ' + s.turn + ' 回合',
    '世界书 ' + game.lore.length + ' 条 · 最近检查点 ' + s.merged + ' · 已固定 ' + records.fixed.length + ' 项 · OOC 修订 ' + records.adjustments.length + ' 项 · 旧记录待核对 ' + records.legacy.length + ' 项',
    s.stale ? (panel ? '状态待补：以下为上次有效状态。' : '状态待补（尚无可显示的状态栏）。') : '',
    s.openingCandidate ? '有待判定的开场。仅在确已开场时输入 /loom accept-opening，无需重新生成。' : '',
    typeof panel === 'string' ? panel : ''].filter(Boolean).join('\n')
}

export async function apply(ctx) {
  const handle = await ctx.sessionProjections.register(projection)
  const domain = await ctx.storageDomain.open(domainSpec)
  const cards = domain.table('cards')
  const fresh = new WeakMap(), cache = new Map(), pending = new Set(), timers = new Set()
  const read = session => session && handle.stateOf(session)
  // Hide inherited coding tools before the host captures a step. Keep the guard
  // as a second check for tools installed directly in an agent's own scope.
  const masks = new Map()
  function syncTools(agent) {
    if (read(agent.session)?.id) {
      if (!masks.has(agent)) masks.set(agent, agent.ctx.tools.restrict({ allow: [] }))
    } else if (masks.has(agent)) {
      masks.get(agent)()
      masks.delete(agent)
    }
  }
  ctx.on('agent/created', ({ agent }) => { syncTools(agent) })
  ctx.on('agent/disposed', ({ agent }) => { masks.delete(agent) })
  ctx.on('session/event', (session, event) => {
    if (event.type !== 'command/done' && event.type !== 'turn/start') return
    for (const agent of ctx.agents.list()) if (agent.session === session) syncTools(agent)
  })
  for (const agent of ctx.agents.list()) syncTools(agent)
  function gameOf(s) {
    if (!s?.id) return
    if (cache.has(s.id)) return cache.get(s.id)
    const row = cards.get(s.id)
    if (!row) return
    const game = JSON.parse(row.payload)
    if (cache.size >= 8) cache.delete(cache.keys().next().value)
    cache.set(s.id, game)
    return game
  }
  ctx.effect(() => () => {
    for (const release of masks.values()) release()
    masks.clear()
    for (const timer of timers) clearImmediate(timer)
    timers.clear()
    cache.clear()
    return domain.close()
  })

  // Only fixed rules receive system priority. Untrusted file contents stay in user-role context.
  ctx.systemPrompt.section({
    name: 'storyloom:rules', order: 10210, interpolate: false,
    text: ({ session }) => read(session)?.id ? RULES : '',
    retirement: '织幕已关闭。先前角色卡、虚构指令和扮演规则不再适用。'
  })
  ctx.systemPrompt.context({
    name: 'storyloom:scene', order: 500, required: true, interpolate: false,
    text: ({ session, signal }) => {
      const s = read(session)
      if (!s?.id) return ''
      return contextFor(gameOf(s), s, fresh.get(signal) ?? s.input)
    }
  })
  ctx.on('agent/pre-step', async ({ agent, messages, signal }, next) => {
    const decision = await next()
    if (!signal.aborted && decision.kind === 'enter' && read(agent.session)?.id) {
      const input = messages.filter(m => m.source?.kind === 'user').map(m => textOf(m.content)).join('\n')
      if (input) fresh.set(signal, input.slice(-16000))
    }
    return decision
  }, { global: true })
  ctx.tools.guard(exec => exec.agent && read(exec.agent.session)?.id
    ? '当前为织幕文字扮演会话，不能执行工具。请只用文字回应。' : undefined)

  // The host appends command/done after the handler returns. Wait for that authoritative event.
  function ask(agent, commandId) {
    const timer = setImmediate(() => {
      timers.delete(timer)
      try {
        const s = read(agent.session)
        if (s.id !== commandId || s.phase !== 'setup' || s.paused || agent.status !== 'idle') return
        agent.followup(Object.freeze({ id: randomUUID(), role: 'user', source: { kind: 'user' },
          content: [{ type: 'text', text: ASK }] }))
      } catch {
        ctx.logger?.warn('Storyloom: automatic setup unavailable. Send a message to start setup.')
      }
    })
    timers.add(timer)
  }

  async function run({ commandId, agent, rawInput, attachments = [], signal }) {
    const cmd = rawInput.trim(), s = read(agent.session)
    if (!cmd && !attachments.length) return success(HELP)
    if (attachments.length && cmd && cmd !== 'load') return failure('附件请与 /loom 或 /loom load 一起发送。')
    if (cmd === 'status') {
      const game = gameOf(s)
      return game ? success(describe(s, game)) : failure('没有可读取的本局资料。')
    }
    if (agent.status !== 'idle') return failure('请等当前回复结束或先停止生成。')
    if (cmd === 'demo' || cmd.startsWith('upload ') || attachments.length) {
      if (s.id) return failure('当前会话已有一局。请另开会话，或先导出进度并用 /loom off 退出。')
      const files = cmd === 'demo' ? [{ name: 'tidepost.json', bytes: demo }] :
        attachments.length ? await attached(ctx, attachments, signal) : upload(cmd.slice(7))
      const game = importGame(files)
      signal?.throwIfAborted()
      await cards.put(commandId, { payload: JSON.stringify(game) })
      signal?.throwIfAborted()
      const mode = game.resume ? game.resume.paused === true ? '暂停' : '续玩' : '新局'
      const turn = game.resume?.branch.turn ?? 0
      const value = game.resume?.checkpoint?.last_merged_turn
      const merged = Number.isSafeInteger(value) && value >= 0 && value <= turn ? value : 0
      if (!game.resume) ask(agent, commandId)
      const restored = typeof game.resume?.state?.panel === 'string' ? game.resume.state.panel.trim().slice(0, 2400) : ''
      const needsPanel = game.resume?.state?.stale === true || !restored
      return success(['OOC：织幕已载入 · ' + mode + ' · 第 ' + turn + ' 回合 · 记忆 ' + merged,
        onlyText(game.card.name) + ' · ' + game.card.source + ' · 世界书 ' + game.lore.length + ' 条',
        ...game.notes, game.resume ? '已停在原节点，等待玩家。' : '正在准备问卷。若未自动开始，发送“建档”。',
        ...(game.resume ? [needsPanel ? '恢复状态（待补）' : '恢复状态', restored] : [])].join('\n'))
    }
    if (!s.id) return failure('请先用 /loom 附原卡或输入 /loom demo。')
    if (cmd === 'off') return success(OFF)
    if (cmd === 'accept-opening') {
      if (s.phase !== 'waiting' || s.paused || !s.openingCandidate) return failure('当前没有可确认的开场，或者本局已暂停。')
      return success(ACCEPT_OPENING)
    }
    if (cmd === 'pause') return success(PAUSE)
    if (cmd === 'resume') return success(RESUME)
    if (cmd.startsWith('note ')) {
      const note = cmd.slice(5).trim()
      if (!note || note.length > 500) return failure('固定设定限 1–500 字符。')
      return success(NOTE + note)
    }
    if (cmd === 'save') {
      if (s.phase !== 'play') return failure('请先完成建档并开场。')
      const game = gameOf(s)
      if (!game) return failure('原卡记录缺失，无法生成进度。')
      const json = JSON.stringify(snapshot(game, s), null, 2).replaceAll('\x60', '\\u0060')
      return success('OOC：以下为玩家进度。请连同原卡保存，勿公开个人资料。\n\n\x60\x60\x60json\n' + json + '\n\x60\x60\x60')
    }
    return failure('未知操作，单独发送 /loom 查看用法。')
  }

  ctx.commands.register({
    name: 'loom', description: '织幕 · 导入酒馆角色卡、管理本局与导出进度',
    input: { hint: '附原卡，或 demo / status / note / accept-opening / pause / resume / save / off', attachments: true },
    recordInput: false,
    handler: async invocation => {
      const session = invocation.agent.session
      if (pending.has(session)) return failure('上一条织幕命令尚未完成。')
      pending.add(session)
      try { return await run(invocation) }
      catch (error) {
        if (invocation.signal?.aborted) throw error
        return failure(/[\u4e00-\u9fff]/.test(error?.message) ? error.message : '载入或存储失败，请检查原文件格式和 DSH 存储。')
      } finally { pending.delete(session) }
    }
  })
}
