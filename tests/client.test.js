import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { apply } from '../index.js'
import { initial, fold } from '../lib/session.js'

function app() {
  let index = 0, component, registration, plugin
  const states = [], calls = []
  const react = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    Fragment: 'fragment', useEffect() {}, useRef: () => ({ current: null }),
    useState(defaultValue) {
      const i = index++
      return [states[i] ?? defaultValue, value => { states[i] = value }]
    }
  }
  const window = { __ModuleLoader__: { load: value => { plugin = value } } }
  runInNewContext(readFileSync(new URL('../client.js', import.meta.url), 'utf8'), { window, btoa })
  assert.equal(plugin.id, 'dsh-storyloom')
  const client = plugin.factory(name => { assert.equal(name, 'react'); return react })
  client.apply({
    slots: {
      inject(name, callback) { assert.equal(name, 'conversation.input.dock'); callback() },
      register(options, render) { registration = options; component = render }
    },
    remote: { commands: { execute: async (...args) => {
      calls.push(args)
      return { ok: true, value: { result: { kind: 'success', text: '已完成' } } }
    } } }
  })
  const find = (tree, match) => {
    if (!tree?.children) return
    if (match(tree)) return tree
    for (const child of tree.children) { const result = find(child, match); if (result) return result }
  }
  return {
    calls,
    render(state = { phase: 'off' }) {
      index = 0
      const tree = component({ sessionId: 's1', useProjection: key => {
        assert.equal(key, 'storyloom')
        return state
      }, ...registration.inject('s1') })
      return match => find(tree, match)
    }
  }
}

test('Web module installs in the session dock, dispatches controls and uploads original bytes', async () => {
  const ui = app()
  ui.render()(x => x.type === 'button').props.onClick()
  const file = ui.render()(x => x.type === 'input')
  await file.props.onChange({ target: { files: [{ name: '舟.png', size: 3, arrayBuffer: async () => Uint8Array.of(0, 1, 255) }] } })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(ui.calls[0][0], 's1')
  assert.deepEqual(JSON.parse(ui.calls[0][1].slice('/loom upload '.length)), [{ name: '舟.png', data: 'AAH/' }])
  const pause = ui.render({ phase: 'play', turn: 3, panel: '渡口' })(x => x.children[0] === '暂停')
  await pause.props.onClick()
  assert.equal(ui.calls.at(-1)[1], '/loom pause')
})

async function harness() {
  let state = initial(), handler, guard, context, setup, hook, cleaned, n = 0
  const session = {}, rows = new Map()
  const agent = { session, status: 'idle', followup(message) { setup = message } }
  await apply({
    agents: { list: () => [] },
    sessionProjections: { register: async () => ({ stateOf: target => target === session ? state : initial() }) },
    commands: { register: def => { assert.equal(def.recordInput, false); handler = def.handler } },
    storageDomain: { open: async () => ({ close() {}, table: () => ({ put: (k, v) => rows.set(k, v), get: k => rows.get(k) }) }) },
    systemPrompt: { section() {}, context: def => { context = def.text } },
    tools: { guard: fn => { guard = fn } }, effect: fn => { cleaned = fn() },
    on: (name, fn) => { if (name === 'agent/pre-step') hook = fn },
    attachments: { async *readFileStream(ref) { yield ref.bytes.subarray(0, 7); yield ref.bytes.subarray(7) } }
  })
  const invoke = async (rawInput, attachments = []) => {
    const commandId = 'c' + n++
    state = fold(state, { type: 'command/run', data: { name: 'loom', commandId } })
    const result = await handler({ agent, commandId, rawInput, attachments, signal: new AbortController().signal })
    state = fold(state, { type: 'command/done', data: { ...result, commandId } })
    return result
  }
  const exchange = (input, reply) => {
    for (const [type, data] of [
      ['turn/start', {}],
      ['user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: input }] }],
      ['assistant/message', { message: { content: [{ type: 'text', text: reply }] } }],
      ['turn/end', { reason: { kind: 'completed' } }]
    ]) state = fold(state, { type, data })
  }
  return { invoke, agent, session, hook, context, guard, cleaned, exchange, setup: () => setup }
}

test('host serializes imports, queues exactly one questionnaire and leaves other agents untouched', async () => {
  const runtime = await harness()
  const [a, b] = await Promise.all([runtime.invoke('demo'), runtime.invoke('demo')])
  assert.equal(a.kind, 'success')
  assert.equal(b.kind, 'error')
  await new Promise(resolve => setImmediate(resolve))
  assert.match(runtime.setup().content[0].text, /建档/)
  assert.equal(runtime.guard({ agent: { session: {} } }), undefined)
  assert.ok(runtime.guard({ agent: runtime.agent }))
  assert.equal(runtime.context({ session: {} }), '')
  assert.match(runtime.context({ session: runtime.session }), /岑汐/)
  assert.equal((await runtime.invoke('demo')).kind, 'error')
  await runtime.invoke('off')
  assert.equal(runtime.guard({ agent: runtime.agent }), undefined)
  runtime.cleaned()
})

test('DSH attachment stream imports a save without re-playing the greeting and saves valid JSON', async () => {
  const runtime = await harness()
  const file = doc => ({ type: 'file', attachment: { name: 'input.json', bytes: Buffer.from(JSON.stringify(doc)) } })
  const r = await runtime.invoke('', [file({ name: '舟', description: '不公开幕后设定' }),
    file({ save_version: 2, card: { name: '舟' }, branch: { turn: 12 }, state: { panel: '海边' } })])
  assert.equal(r.kind, 'success')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(runtime.setup(), undefined)
  const save = await runtime.invoke('save')
  assert.equal(JSON.parse(save.text.split('\x60\x60\x60json\n')[1].split('\n\x60\x60\x60')[0]).branch.turn, 12)
  assert.ok(!save.text.includes('幕后设定'))
  assert.match((await runtime.invoke('status')).text, /海边/)
  runtime.cleaned()
})

test('manual opening control is visible only when needed and dispatches the local command', async () => {
  const ui = app()
  const button = ui.render({ phase: 'waiting', canAcceptOpening: true })(x => x.children[0] === '确认已开场')
  assert.ok(button)
  await button.props.onClick()
  assert.equal(ui.calls.at(-1)[1], '/loom accept-opening')
  const stale = ui.render({ phase: 'play', turn: 1, stale: true, panel: '' })
  assert.ok(stale(x => x.children[0] === '状态待补'))
  assert.equal(stale(x => x.children[0] === '确认已开场'), undefined)
})

test('host accepts only an existing completed candidate without another model call', async () => {
  const runtime = await harness()
  assert.equal((await runtime.invoke('demo')).kind, 'success')
  await new Promise(resolve => setImmediate(resolve))
  const setup = runtime.setup()
  assert.equal((await runtime.invoke('accept-opening')).kind, 'error')
  runtime.exchange('建档', 'OOC：如何称呼？')
  runtime.exchange('小林', '柜台上有一封信。')
  assert.match((await runtime.invoke('status')).text, /待判定的开场/)
  assert.equal((await runtime.invoke('accept-opening')).kind, 'success')
  assert.equal(runtime.setup(), setup)
  assert.match((await runtime.invoke('status')).text, /第 1 回合[\s\S]*状态待补/)
  assert.equal((await runtime.invoke('accept-opening')).kind, 'error')
  runtime.cleaned()
})
