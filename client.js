/* DSH Web client. The host supplies React and the live session projection. */
window.__ModuleLoader__.load({
  id: 'dsh-storyloom',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const limit = 16 * 1024 * 1024
    const ink = 'var(--dsh-fg, inherit)'
    const subdued = 'color-mix(in srgb, currentColor 12%, transparent)'
    const accent = '#176f64'
    const row = { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }
    const buttonStyle = { color: 'inherit', font: 'inherit', fontWeight: 500, borderRadius: 8, padding: '4px 9px',
      border: '1px solid ' + subdued, background: 'transparent', cursor: 'pointer' }

    async function encode(file) {
      const bytes = new Uint8Array(await file.arrayBuffer())
      let binary = ''
      for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384))
      return { name: file.name.slice(-192), data: btoa(binary) }
    }
    function download(text, turn) {
      const json = /\x60\x60\x60json\n([\s\S]+?)\n\x60\x60\x60/.exec(text)?.[1]
      if (!json || JSON.parse(json).save_version !== 2) throw Error('未找到可下载的存档。')
      const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
      const link = document.createElement('a')
      link.href = url
      link.download = 'turn-' + turn + '.storyloom.json'
      document.body.appendChild(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 30000)
    }

    function Dock({ sessionId, useProjection, execute }) {
      const state = useProjection('storyloom')
      const active = state && state.phase !== 'off'
      const [open, expand] = React.useState(false)
      const [busy, working] = React.useState(false)
      const [feedback, show] = React.useState('')
      const [confirming, confirm] = React.useState(false)
      const input = React.useRef(null)
      React.useEffect(() => { show(''); confirm(false); expand(false) }, [sessionId])
      const run = async (cmd, files) => {
        if (busy) return
        working(true)
        show('')
        try {
          const s = state
          if (files) {
            if (files.length > 10 || files.reduce((total, f) => total + f.size, 0) > limit) {
              throw Error('最多 10 个文件，合计不超过 16 MiB。')
            }
            cmd = 'upload ' + JSON.stringify(await Promise.all(files.map(encode)))
          }
          const result = await execute('/loom ' + cmd)
          if (!result.ok || !result.value) throw Error('织幕命令不可用。请检查会话权限和插件加载状态。')
          const reply = result.value.result
          if (reply.kind !== 'success') throw Error(reply.text || '命令未完成。')
          if (cmd === 'save') {
            download(reply.text, s.turn)
            show('已准备好进度文件，续玩时请同时选中原卡。')
          }
          if (files || cmd === 'demo') expand(true)
          confirm(false)
        } catch (error) {
          show(error?.message?.slice(0, 250) || '操作失败。')
        } finally { working(false) }
      }
      const btn = (label, click, primary = false, extra = {}) => h('button', {
        type: 'button', onClick: click, disabled: busy, style: { ...buttonStyle,
          ...(primary ? { color: 'white', background: accent, borderColor: accent } : {}),
          ...(busy ? { opacity: 0.6 } : {}) }, ...extra
      }, label)
      const stage = active && (state.paused ? '暂停' : state.phase === 'play' ? '第 ' + state.turn + ' 回合' : '建档')
      const panel = active && state.panel && state.panel.replace(/[*_#\x60]/g, '').trim()
      return h('section', { 'aria-label': '织幕 · Storyloom', style: {
        color: ink, fontSize: 13, lineHeight: 1.6, margin: '3px 4px 6px', minWidth: 0,
        padding: active || open ? '8px 10px' : '0 4px', borderRadius: 12,
        background: active || open ? 'color-mix(in srgb, #289c89 7%, transparent)' : 'transparent' } },
      h('div', { style: row },
        btn('织幕' + (active ? ' · ' + stage : ' · Storyloom') + (open ? '  ▴' : '  ▾'),
          () => { expand(!open); confirm(false) }, false, { 'aria-expanded': open }),
        active && panel && !open && h('span', { style: { overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis',
          flex: '1 1 100px' }, title: panel }, (state.stale ? '待补 · 前次 · ' : '') + panel),
        active && state.stale && !panel && !open && h('span', null, '状态待补'),
        active && !open && state.canAcceptOpening && btn('确认已开场', () => run('accept-opening'), true,
          { title: '仅在待判定的回复确已开始剧情时点击，不重新生成' }),
        active && !open && btn(state.paused ? '恢复' : '暂停', () => run(state.paused ? 'resume' : 'pause')),
        busy && h('span', null, '处理中…')),
      open && h('div', { style: { paddingTop: 7 } },
        !active ? h(React.Fragment, null,
          h('div', { style: row },
            h('input', { ref: input, type: 'file', hidden: true, multiple: true, accept: '.png,.charx,.json,.jsonl',
              onChange(e) { const files = Array.from(e.target.files || []); e.target.value = ''; if (files.length) run('', files) } }),
            btn('选择角色卡与资料', () => input.current?.click(), true), btn('体验《潮汐邮局》', () => run('demo'))),
          h('div', { style: { marginTop: 5, opacity: 0.8 } },
            '多选一张 PNG / JSON / CHARX 原卡及可选世界书、人设、进度。内容由 DSH 保存并发给当前模型，演出期间限制工具调用。'))
          : h(React.Fragment, null,
            h('div', { style: row },
              btn(state.paused ? '恢复' : '暂停', () => run(state.paused ? 'resume' : 'pause'), true),
              btn('详情', () => run('status')),
              state.canAcceptOpening && btn('确认已开场', () => run('accept-opening'), true,
                { title: '仅在待判定的回复确已开始剧情时点击，不重新生成' }),
              state.phase === 'play' && btn('导出进度', () => run('save')),
              confirming ? btn('确认退出本局', () => run('off')) : btn('退出', () => confirm(true)),
              confirming && btn('取消', () => confirm(false)),
              h('small', null, state.merged ? '记忆 · 第 ' + state.merged + ' 回合' : '尚无检查点')),
            state.canAcceptOpening && h('small', null, '若刚才确已开始剧情，点击确认；若仍在问设定，直接回答即可。'),
            state.stale && h('small', null, panel ? '状态待补 · 展示最近一次有效状态。' : '状态待补 · 尚无有效状态栏。'),
            panel && h('div', { style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 130,
              overflowY: 'auto', marginTop: 5 } }, panel),
            h('small', { style: { opacity: 0.8 } }, confirming ? '退出前建议导出，历史仍保留。' :
              '行首 OOC：出戏，IC：回到剧情。持久调整使用 OOC：修订：内容；/loom note 固定事实。'))),
      feedback && h('div', { role: 'status', style: { overflowWrap: 'anywhere' } }, feedback))
    }

    return {
      inject: ['slots', 'remote', 'remote:commands'],
      apply(ctx) {
        ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
          name: 'conversation.input.dock', id: 'storyloom', order: 5,
          inject: sessionId => ({ execute: line => ctx.remote.commands.execute(sessionId, line, []) })
        }, Dock))
      }
    }
  }
})
