// Isolated test plugin for the real DSH host. Not bundled into Storyloom.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { LlmAdapter, createUserMessage } from '@deepseek-ai/dsh-llm'

export const inject = ['agents', 'commands', 'systemPrompt', 'llm', 'tools']

export function apply(ctx) {
  const calls = []
  const replies = ['OOC：请填写称呼与来意。', 'OOC：称呼已确认。\nIC：信封滑到灯下。',
    'OOC：知道了。', '“邮戳有个小缺口。”\n\n**状态栏**\n黄昏 · 邮局']
  class Offline extends LlmAdapter {
    async *stream(options) {
      const title = options.purpose === 'session-title'
      const text = title ? '织幕测试' : replies[calls.length] ?? 'OOC：测试。'
      if (!title) calls.push(JSON.stringify(options.messages))
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 8 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }

  ctx.llm.registerAdapter(['loom-offline'], new Offline())
  async function check() {
    const sessionId = randomUUID()
    const agentOptions = { provider: 'loom-offline', model: 'offline' }
    let handle = await ctx.agents.create({ sessionId, agentOptions, meta: { cwd: process.cwd() } })
    async function command(cmd) {
      const r = await ctx.commands.execute(handle.agent, '/loom ' + cmd, [], new AbortController().signal)
      assert.equal(r?.result?.kind, 'success', r?.result?.text)
      return r.result.text
    }
    const guard = () => ctx.tools.checkGuards({ agent: handle.agent, name: 'noop' })
    async function drive(n, text) {
      if (text) handle.agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text }] }))
      for (let i = 0; i < 100 && (calls.length < n || handle.agent.status !== 'idle'); i++) await wait(35)
      assert.equal(calls.length, n, 'wrong number of model calls')
    }
    for (let i = 0; i < 100 && !ctx.commands.find(handle.agent, 'loom'); i++) await wait(100)
    assert.ok(ctx.commands.find(handle.agent, 'loom'), 'Storyloom did not register its command')
    await command('demo')
    await drive(1)
    assert.ok(calls[0].includes('STORYLOOM_DATA') && calls[0].includes('岑汐'))
    assert.ok(guard())
    await drive(2, '叫我小林，来寄信。')
    assert.match(await command('status'), /第 1 回合[\s\S]*状态待补/)
    await command('note 信封尚未拆开')
    await drive(3, 'OOC：印章是什么意思？')
    assert.match(await command('status'), /第 1 回合/)
    assert.ok(!calls[2].includes('原模'))
    await drive(4, '我检查印章。')
    assert.ok(calls[3].includes('原模'), 'current-turn world book match is missing')
    const second = await command('status')
    assert.match(second, /第 2 回合/)
    assert.doesNotMatch(second, /状态待补/)
    assert.match(second, /已固定 1 项 · OOC 修订 0 项/)
    await command('pause')
    await handle.dispose()
    handle = await ctx.agents.resume({ resumeSessionId: sessionId, agentOptions })
    assert.match(await command('status'), /已暂停 · 第 2 回合/)
    await command('resume')
    const saved = await command('save')
    assert.match(saved, /"save_version": 2/)
    assert.match(saved, /"fixed_facts": \[\s*"信封尚未拆开"/)
    assert.match(saved, /"ooc_adjustments": \[\]/)
    await command('off')
    assert.equal(guard(), undefined)
    await handle.dispose()
  }
  setTimeout(() => {
    check().then(() => writeFileSync('probe-result.json', JSON.stringify({ ok: true, calls: calls.length })),
      e => writeFileSync('probe-result.json', JSON.stringify({ ok: false, error: e.stack, calls: calls.length })))
  }, 1000)
}
