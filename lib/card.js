import { readDocument, isCard, isObject, MAX_INPUT } from './read.js'

const clean = v => typeof v === 'string' ? v.trim() : ''
const strings = v => (Array.isArray(v) ? v : [v]).map(clean).filter(Boolean)
const bounded = (n, fallback, min, max) => Number.isInteger(n) ? Math.min(max, Math.max(min, n)) : fallback
const saveKeys = ['branch', 'checkpoint', 'player', 'rules', 'preferences', 'state', 'relationships',
  'timeline', 'open_threads', 'retcons', 'resume_from', 'dependencies', 'recent', 'memory', 'paused', 'anchors', 'fixed_facts', 'ooc_adjustments']

function readBook(book, notes) {
  if (!book) return []
  if (!isObject(book.entries) && !Array.isArray(book.entries)) throw Error('世界书缺少 entries。')
  const rows = Object.values(book.entries)
  if (rows.length > 2000) throw Error('单份世界书最多 2000 条。')
  const output = []
  for (const e of rows) {
    if (!isObject(e) || e.enabled === false || e.disable || !clean(e.content)) continue
    const ext = isObject(e.extensions) ? e.extensions : {}
    const keys = strings(e.keys ?? e.key), secondary = strings(e.secondary_keys ?? e.keysecondary)
    if (e.use_regex || ext.use_regex || [...keys, ...secondary].some(s => /^\/.+\/[gimsuy]*$/.test(s))) {
      notes.add('已略过正则词条。')
      continue
    }
    if (keys.length + secondary.length > 64 || [...keys, ...secondary].some(s => s.length > 256)) {
      throw Error('世界书单条最多 64 个关键词，每个最多 256 字符。')
    }
    const flag = e.case_sensitive ?? e.caseSensitive ?? ext.case_sensitive ?? false
    output.push({
      keys, secondary, constant: !!e.constant, selective: e.selective !== false,
      logic: bounded(e.selectiveLogic ?? ext.selectiveLogic ?? ext.selective_logic, 0, 0, 3),
      caseSensitive: !!flag, whole: !!(e.matchWholeWords ?? ext.match_whole_words),
      order: bounded(e.insertion_order ?? e.order, 100, -100000, 100000),
      depth: bounded(e.scanDepth ?? ext.scan_depth ?? ext.scanDepth ?? book.scan_depth, 6, 0, 16),
      content: clean(e.content)
    })
  }
  return output
}

function normalizeCard(doc, source, notes) {
  const d = isObject(doc.data) ? doc.data : doc
  const greetings = [clean(d.first_mes), ...strings(d.alternate_greetings)].filter(Boolean)
  const fields = {}
  for (const key of ['description', 'personality', 'scenario', 'mes_example', 'creator_notes', 'system_prompt',
    'post_history_instructions', 'nickname']) if (clean(d[key])) fields[key] = clean(d[key])
  const depth = clean(d.extensions?.depth_prompt?.prompt)
  if (depth) fields.depth_prompt = depth
  if (d.extensions?.regex_scripts?.length || d.extensions?.tavern_helper) notes.add('卡片脚本与动态组件不会执行。')
  if (Object.values(fields).join('').length > 42000 || greetings.join('').length > 24000 || greetings.length > 30) {
    notes.add('长卡已按字段预算节选，开场最多展示 30 项。')
  }
  const name = clean(d.name)
  if (!name || name.length > 128 || /[\u0000-\u001f]/.test(name)) throw Error('角色名应为 1–128 个无换行的字符。')
  return {
    name, spec: clean(doc.spec) || 'legacy', character_version: clean(d.character_version).slice(0, 120),
    source, fields, greetings: greetings.slice(0, 30)
  }
}

function normalizeSave(doc, card) {
  if (![1, 2].includes(doc.save_version)) throw Error('仅支持 save_version 1 或 2 的进度。')
  const name = clean(doc.card?.name ?? doc.card ?? doc.card_name)
  const version = clean(doc.card?.character_version)
  if (!name || name !== card.name || (version && card.character_version && version !== card.character_version)) {
    throw Error('存档中的角色名或作品版本不匹配。请同时选中对应的原卡。')
  }
  const saved = Object.fromEntries(saveKeys.filter(k => Object.hasOwn(doc, k)).map(k => [k, doc[k]]))
  for (const key of ['fixed_facts', 'ooc_adjustments']) {
    if (Object.hasOwn(saved, key) && (!Array.isArray(saved[key]) || saved[key].some(x => typeof x !== 'string' || !x.trim()))) {
      throw Error('存档中的固定设定或 OOC 修订格式无效。')
    }
  }
  if (!saved.state && !saved.resume_from && !saved.timeline && !saved.memory && !saved.recent) {
    throw Error('存档缺少可恢复的场景。')
  }
  const turn = doc.branch?.turn ?? doc.turn ?? 0
  if (!Number.isSafeInteger(turn) || turn < 0 || turn > 9999999) throw Error('存档回合号无效。')
  saved.branch = { ...(isObject(doc.branch) ? doc.branch : {}), turn }
  saved.opening = doc.card?.opening ?? null
  if (JSON.stringify(saved).length > 120000) throw Error('存档过大，请使用最近检查点精简后导入。')
  return saved
}

export function importGame(files) {
  if (!files.length || files.length > 10 || files.reduce((n, f) => n + f.bytes.length, 0) > MAX_INPUT) {
    throw Error('一次请选择 1–10 个文件，总计最多 16 MiB。')
  }
  let card, save, history, persona
  const notes = new Set(), lore = []
  for (const file of files) {
    const { doc, source, history: log, omitted } = readDocument(file.bytes, file.name)
    if (log || doc?.save_version !== undefined) {
      if (history || save) throw Error('一次只能导入一份存档或一段聊天记录。')
      if (log) {
        history = log
        if (omitted) notes.add('聊天记录仅保留最后 16 条有效发言。')
      } else save = doc
    } else if (isObject(doc.persona) || typeof doc.persona === 'string' || typeof doc.persona_description === 'string') {
      if (persona) throw Error('一次只能使用一份玩家人设。')
      persona = doc.persona ?? { name: doc.name ?? '', description: doc.persona_description }
      if (JSON.stringify(persona).length > 8000) throw Error('玩家人设请控制在 8000 字符以内。')
    } else if (doc.entries && !doc.data && !doc.first_mes && !doc.personality && !doc.scenario) {
      lore.push(...readBook(doc, notes))
    } else if (isCard(doc)) {
      if (card) throw Error('一次只载入一张主卡。群像可使用一张多角色卡。')
      card = normalizeCard(doc, source, notes)
      lore.push(...readBook((doc.data ?? doc).character_book, notes))
    } else throw Error('无法判断文件用途。请提供角色卡、世界书、Persona、存档或聊天记录。')
  }
  if (!card) throw Error('请选择一张原始角色卡。存档、世界书与人设可同时多选。')
  if (lore.length > 2500 || lore.reduce((n, e) => n + e.keys.length + e.secondary.length, 0) > 12000) {
    throw Error('单局最多载入 2500 条世界设定、12000 个关键词。')
  }
  const resume = save ? normalizeSave(save, card) : history ? {
    branch: { name: '导入对话', turn: 0 }, recent: history, resume_from: { last_line: history.at(-1).text }
  } : null
  return { card, lore, persona: persona ?? null, resume, notes: [...notes] }
}

function match(e, corpus, key) {
  const source = e.caseSensitive ? corpus : corpus.toLowerCase()
  key = e.caseSensitive ? key : key.toLowerCase()
  if (!e.whole) return source.includes(key)
  // ASCII word boundaries do not split ideographic text into artificial words.
  for (let i = source.indexOf(key); i !== -1; i = source.indexOf(key, i + 1)) {
    if (!(/[a-z0-9_]/i.test(key[0]) && /[a-z0-9_]/i.test(source[i - 1] ?? '')) &&
        !(/[a-z0-9_]/i.test(key.at(-1)) && /[a-z0-9_]/i.test(source[i + key.length] ?? ''))) return true
  }
  return false
}

export function activeLore(lore, messages, budget = 6000) {
  const corpus = new Map(), hit = []
  for (const e of lore) {
    if (!e.constant) {
      if (!e.depth || !e.keys.length) continue
      if (!corpus.has(e.depth)) corpus.set(e.depth, messages.slice(-e.depth).join('\n').slice(-10000))
      const context = corpus.get(e.depth)
      const found = key => match(e, context, key)
      if (!e.keys.some(found)) continue
      if (e.selective && e.secondary.length) {
        const any = e.secondary.some(found), all = e.secondary.every(found)
        if (![any, !all, !any, all][e.logic]) continue
      }
    }
    hit.push(e)
  }
  const result = []
  for (const e of hit.sort((a, b) => Number(b.constant) - Number(a.constant) || b.order - a.order)) {
    if (budget <= 0) break
    result.push(shorten(e.content, budget))
    budget -= result.at(-1).length
  }
  return result
}

export function shorten(text, max) {
  if (text.length <= max) return text
  if (max < 16) return text.slice(0, max)
  const tail = Math.floor((max - 5) / 4)
  return text.slice(0, max - 5 - tail) + '〔…节选〕' + text.slice(-tail)
}

export function macros(s, card, user) {
  return s.replace(/\{\{\s*(char|user|persona|charIfNotGroup)\s*\}\}|<(bot|user)>/gi, (original, a, b) => {
    const k = (a || b).toLowerCase()
    if (k === 'user') return user || '{{user}}'
    if (k === 'persona') return original
    return card.fields.nickname || card.name
  })
}
