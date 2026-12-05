/**
 * CoT path token recorder and meta-rule optimizer.
 *
 * Records per-turn token usage and chain-of-thought path features from the
 * live session feed and, on request, from the stored session logs. It groups
 * similar tasks, derives deterministic candidate rules, accepts model-written
 * and hand-written rules (manual rules win), and injects enabled rules into
 * the next request as system-prompt context.
 */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export const name = 'cot-optimizer'
export const inject = ['tools', 'systemPrompt']

const API_PATH = '/cot-optimizer/api'
const KEY = 'cot-optimizer'
const MAX_RECORDS = 8000
const MAX_RULES_TEXT = 6000
const MIN_GROUP_SAMPLES = 3

/* --------------------------------------------------------------- storage */

function homeDirectory() {
  const configured = typeof process.env.DSH_HOME === 'string' ? process.env.DSH_HOME.trim() : ''
  return configured === '' ? join(homedir(), '.dsh') : configured
}

function statePath() {
  return join(homeDirectory(), 'cot-optimizer', 'state.json')
}

function emptyState() {
  return {
    version: 1,
    records: [],
    rules: [],
    backfill: { status: 'idle', scanned: 0, recorded: 0, failed: 0, startedAt: null, finishedAt: null },
  }
}

function normalizeRecord(raw) {
  if (raw === null || typeof raw !== 'object') return undefined
  if (typeof raw.sessionId !== 'string' || typeof raw.turn !== 'number') return undefined
  if (typeof raw.tokens !== 'object' || raw.tokens === null) return undefined
  return {
    id: `${raw.sessionId}#${raw.turn}`,
    sessionId: raw.sessionId,
    turn: raw.turn,
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : 0,
    endedAt: typeof raw.endedAt === 'number' ? raw.endedAt : 0,
    durationMs: typeof raw.durationMs === 'number' ? raw.durationMs : 0,
    preset: typeof raw.preset === 'string' ? raw.preset : '',
    origin: typeof raw.origin === 'string' ? raw.origin : '',
    provider: typeof raw.provider === 'string' ? raw.provider : '',
    model: typeof raw.model === 'string' ? raw.model : '',
    signature: typeof raw.signature === 'string' ? raw.signature : '未分类',
    prompt: typeof raw.prompt === 'string' ? raw.prompt : '',
    tokens: {
      input: Number(raw.tokens.input) || 0,
      output: Number(raw.tokens.output) || 0,
      cacheRead: Number(raw.tokens.cacheRead) || 0,
      cacheWrite: Number(raw.tokens.cacheWrite) || 0,
      reasoning: Number(raw.tokens.reasoning) || 0,
    },
    path: {
      steps: Number(raw.path?.steps) || 0,
      toolCalls: Number(raw.path?.toolCalls) || 0,
      toolFailures: Number(raw.path?.toolFailures) || 0,
      retries: Number(raw.path?.retries) || 0,
      reasoningChars: Number(raw.path?.reasoningChars) || 0,
      answerChars: Number(raw.path?.answerChars) || 0,
      tools: raw.path?.tools !== null && typeof raw.path?.tools === 'object' ? raw.path.tools : {},
    },
    outcome: typeof raw.outcome === 'string' ? raw.outcome : 'unknown',
    source: raw.source === 'live' ? 'live' : 'backfill',
  }
}

function normalizeRule(raw) {
  if (raw === null || typeof raw !== 'object') return undefined
  const text = typeof raw.text === 'string' ? raw.text.trim() : ''
  if (text === '') return undefined
  const source = raw.source === 'manual' || raw.source === 'model' ? raw.source : 'heuristic'
  const enabled = raw.enabled === true
  const updatedAt = typeof raw.updatedAt === 'number' ? raw.updatedAt : Date.now()
  return {
    id: typeof raw.id === 'string' && raw.id !== '' ? raw.id : `r-${randomUUID().slice(0, 8)}`,
    title: typeof raw.title === 'string' && raw.title !== '' ? raw.title.slice(0, 120) : text.slice(0, 60),
    text: text.slice(0, 1200),
    source,
    signature: typeof raw.signature === 'string' ? raw.signature.slice(0, 200) : '',
    override: raw.override === true,
    enabled,
    enabledAt: typeof raw.enabledAt === 'number' ? raw.enabledAt : (enabled ? updatedAt : null),
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : Date.now(),
    updatedAt,
  }
}

function loadState() {
  try {
    const file = statePath()
    if (!existsSync(file)) return emptyState()
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    if (parsed === null || typeof parsed !== 'object') return emptyState()
    const records = Array.isArray(parsed.records) ? parsed.records.map(normalizeRecord).filter(Boolean) : []
    const rules = Array.isArray(parsed.rules) ? parsed.rules.map(normalizeRule).filter(Boolean) : []
    const backfill = parsed.backfill !== null && typeof parsed.backfill === 'object' ? parsed.backfill : {}
    return {
      version: 1,
      records: records.slice(-MAX_RECORDS),
      rules,
      backfill: {
        status: typeof backfill.status === 'string' ? backfill.status : 'idle',
        scanned: Number(backfill.scanned) || 0,
        recorded: Number(backfill.recorded) || 0,
        failed: Number(backfill.failed) || 0,
        startedAt: typeof backfill.startedAt === 'number' ? backfill.startedAt : null,
        finishedAt: typeof backfill.finishedAt === 'number' ? backfill.finishedAt : null,
      },
    }
  } catch {
    return emptyState()
  }
}

/* ------------------------------------------------------------ analytics */

function hash32(text) {
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

function normalizeText(text) {
  return text
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/[^\p{L}\p{N}\s#._-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function signatureOf(prompt, preset) {
  const normalized = normalizeText(prompt)
  if (normalized === '') return `${preset || 'default'}|空任务`
  const latin = normalized.match(/[a-z0-9][a-z0-9._-]*/g) ?? []
  const cjk = normalized.replace(/[^\u4e00-\u9fff]+/g, ' ').replace(/\s+/g, ' ').trim()
  // Prefer the CJK task phrase: prompts often embed long file paths that would
  // otherwise dominate the signature.
  const key = cjk.length >= 6 ? cjk.slice(0, 24) : (latin.length >= 3 ? latin.slice(0, 8).join(' ') : cjk)
  return `${preset || 'default'}|${key.slice(0, 64)}`
}

const BUCKET_LABELS = {
  le5: '≤5 步',
  '6-10': '6–10 步',
  '11-20': '11–20 步',
  gt20: '>20 步',
}

function stepBucketKey(steps) {
  if (steps <= 5) return 'le5'
  if (steps <= 10) return '6-10'
  if (steps <= 20) return '11-20'
  return 'gt20'
}

function totalTokens(record) {
  // Billed input is uncached input plus cache reads and writes.
  return record.tokens.input + record.tokens.cacheRead + record.tokens.cacheWrite + record.tokens.output
}

function aggregate(records) {
  const groups = new Map()
  for (const record of records) {
    const key = record.signature
    let group = groups.get(key)
    if (group === undefined) {
      group = {
        signature: key,
        turns: 0,
        tokens: 0,
        input: 0,
        output: 0,
        cacheRead: 0,
        steps: 0,
        reasoningChars: 0,
        toolCalls: 0,
        toolFailures: 0,
        buckets: new Map(),
        models: new Set(),
        origins: { main: 0, subagent: 0 },
        samples: [],
      }
      groups.set(key, group)
    }
    const tokens = totalTokens(record)
    group.turns++
    group.tokens += tokens
    group.input += record.tokens.input
    group.output += record.tokens.output
    group.cacheRead += record.tokens.cacheRead
    group.steps += record.path.steps
    group.reasoningChars += record.path.reasoningChars
    group.toolCalls += record.path.toolCalls
    group.toolFailures += record.path.toolFailures
    if (record.provider !== '' || record.model !== '') group.models.add(`${record.provider}/${record.model}`)
    if (record.origin === 'subagent') group.origins.subagent++
    else group.origins.main++
    group.samples.push({
      id: record.id,
      turn: record.turn,
      endedAt: record.endedAt,
      origin: record.origin,
      model: record.provider === '' && record.model === '' ? '' : `${record.provider}/${record.model}`,
      steps: record.path.steps,
      tokens,
      prompt: record.prompt.slice(0, 60),
    })
    const bucketKey = stepBucketKey(record.path.steps)
    const bucket = group.buckets.get(bucketKey) ?? { turns: 0, tokens: 0, steps: 0 }
    bucket.turns++
    bucket.tokens += tokens
    bucket.steps += record.path.steps
    group.buckets.set(bucketKey, bucket)
  }
  const list = [...groups.values()].map(group => {
    const buckets = [...group.buckets.entries()].map(([id, bucket]) => ({
      id,
      turns: bucket.turns,
      avgTokens: Math.round(bucket.tokens / bucket.turns),
      avgSteps: Math.round((bucket.steps / bucket.turns) * 10) / 10,
    })).sort((a, b) => a.avgTokens - b.avgTokens)
    return {
      signature: group.signature,
      turns: group.turns,
      avgTokens: Math.round(group.tokens / group.turns),
      avgInput: Math.round(group.input / group.turns),
      avgOutput: Math.round(group.output / group.turns),
      avgCacheRead: Math.round(group.cacheRead / group.turns),
      avgSteps: Math.round((group.steps / group.turns) * 10) / 10,
      avgReasoningChars: Math.round(group.reasoningChars / group.turns),
      failureRate: group.toolCalls === 0 ? 0 : Math.round((group.toolFailures / group.toolCalls) * 100) / 100,
      avgToolCalls: Math.round((group.toolCalls / group.turns) * 10) / 10,
      models: [...group.models],
      origins: group.origins,
      samples: [...group.samples].sort((a, b) => b.endedAt - a.endedAt).slice(0, 3),
      buckets,
    }
  }).sort((a, b) => b.turns - a.turns || b.avgTokens - a.avgTokens)
  const totals = records.reduce((sum, record) => {
    sum.turns += 1
    sum.tokens += totalTokens(record)
    sum.input += record.tokens.input
    sum.output += record.tokens.output
    sum.cacheRead += record.tokens.cacheRead
    sum.steps += record.path.steps
    sum.reasoningChars += record.path.reasoningChars
    sum.toolCalls += record.path.toolCalls
    sum.toolFailures += record.path.toolFailures
    return sum
  }, { turns: 0, tokens: 0, input: 0, output: 0, cacheRead: 0, steps: 0, reasoningChars: 0, toolCalls: 0, toolFailures: 0 })
  return { groups: list, totals, sessions: new Set(records.map(record => record.sessionId)).size }
}

function heuristicRules(records) {
  const { groups, totals } = aggregate(records)
  const rules = []
  const add = (id, title, text, signature = '') => rules.push({
    id: `h-${hash32(id)}`,
    title,
    text,
    source: 'heuristic',
    signature,
    override: false,
    enabled: false,
    enabledAt: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  })

  for (const group of groups) {
    if (group.turns < MIN_GROUP_SAMPLES) continue
    const viable = group.buckets.filter(bucket => bucket.turns >= 2)
    if (viable.length >= 2) {
      const best = viable[0]
      const worst = viable[viable.length - 1]
      if (best.avgTokens > 0 && worst.avgTokens > best.avgTokens * 1.25) {
        const saved = Math.round((1 - best.avgTokens / worst.avgTokens) * 100)
        add(`short-path:${group.signature}`, '优先短路径', `任务「${group.signature}」：${BUCKET_LABELS[best.id]}的路径平均 ${best.avgTokens} token，比${BUCKET_LABELS[worst.id]}的 ${worst.avgTokens} token 低约 ${saved}%。先用最少步骤完成探索，再按需展开。`, group.signature)
        continue
      }
    }
    const avgOutput = group.avgInput + group.avgOutput > 0 ? group.avgOutput : 0
    if (group.avgReasoningChars > 4000 && avgOutput > 0 && group.avgSteps >= 8) {
      add(`long-cot:${group.signature}`, '压缩思维链', `任务「${group.signature}」平均 ${group.avgReasoningChars} 字符推理、${group.avgSteps} 步；推理占比高时，优先给出结论式计划并减少重复权衡。`, group.signature)
    }
    if (group.failureRate >= 0.05) {
      add(`failures:${group.signature}`, '先验证再执行', `任务「${group.signature}」的工具失败率约 ${Math.round(group.failureRate * 100)}%。执行命令前先确认路径/参数，失败后先读错误再重试。`, group.signature)
    }
    if (group.avgCacheRead > 0 && group.avgCacheRead > group.avgInput / 2) {
      add(`cache:${group.signature}`, '复用已有上下文', `任务「${group.signature}」的平均缓存读取约 ${group.avgCacheRead} token。避免重复读取同一文件或重建已有一致上下文。`, group.signature)
    }
  }

  if (totals.toolCalls > 10 && totals.toolFailures / totals.toolCalls >= 0.05) {
    add('global-failures', '全局：减少工具失败', `全部记录的工具失败率约 ${Math.round((totals.toolFailures / totals.toolCalls) * 100)}%。批量执行前先验证关键参数，失败时先查看错误输出。`)
  }
  if (totals.turns >= 5 && totals.reasoningChars / totals.turns > 5000) {
    add('global-reasoning', '全局：控制推理长度', `平均每轮推理约 ${Math.round(totals.reasoningChars / totals.turns)} 字符。对确定性任务先列简短计划，避免重复权衡同一问题。`)
  }
  return rules.slice(0, 10)
}

/* ------------------------------------------------------------- recording */

function turnState() {
  return {
    start: 0,
    end: 0,
    steps: 0,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 },
    reasoningChars: 0,
    answerChars: 0,
    toolCalls: 0,
    toolFailures: 0,
    retries: 0,
    tools: {},
    prompt: '',
    provider: '',
    model: '',
    outcome: 'unknown',
  }
}

function blockText(content) {
  if (!Array.isArray(content)) return ''
  return content.filter(block => block?.type === 'text').map(block => block.text ?? '').join('\n')
}

function reasoningText(content) {
  if (!Array.isArray(content)) return ''
  return content.filter(block => block?.type === 'reasoning').map(block => block.text ?? '').join('\n')
}

/**
 * Convert one session's events into per-turn records.
 * @param sessionId - the session id.
 * @param header - the stored or live session header.
 * @param events - the session events.
 * @param source - record provenance.
 * @returns the records.
 */
function foldSession(sessionId, header, events, source) {
  const turns = new Map()
  let currentTurn
  const stateOf = turn => {
    let state = turns.get(turn)
    if (state === undefined) {
      state = turnState()
      turns.set(turn, state)
    }
    return state
  }
  for (const event of events) {
    const data = event.data ?? {}
    if (event.type === 'turn/start') {
      currentTurn = data.turn
      const state = stateOf(data.turn)
      state.start = event.time
      continue
    }
    // user/message and request/header carry no turn field; they belong to the
    // open turn at their log position.
    const turn = typeof data.turn === 'number' ? data.turn : currentTurn
    if (turn === undefined) continue
    const state = stateOf(turn)
    if (event.type === 'step/start') {
      state.steps++
    } else if (event.type === 'assistant/message') {
      const usage = data.usage
      if (usage !== undefined && usage !== null) {
        state.usage.input += Number(usage.inputTokens) || 0
        state.usage.output += Number(usage.outputTokens) || 0
        state.usage.cacheRead += Number(usage.cacheReadTokens) || 0
        state.usage.cacheWrite += Number(usage.cacheWriteTokens) || 0
        state.usage.reasoning += Number(usage.reasoningTokens) || 0
      }
      state.reasoningChars += reasoningText(data.message?.content).length
      state.answerChars += blockText(data.message?.content).length
      if (typeof data.message?.source?.provider === 'string') state.provider = data.message.source.provider
      if (typeof data.message?.source?.model === 'string') state.model = data.message.source.model
    } else if (event.type === 'assistant/attempt') {
      state.retries++
    } else if (event.type === 'tool/call') {
      state.toolCalls++
      const toolName = typeof data.name === 'string' ? data.name : 'unknown'
      state.tools[toolName] = (state.tools[toolName] ?? 0) + 1
    } else if (event.type === 'tool/result') {
      if (data.message?.isError === true || data.error !== undefined) state.toolFailures++
    } else if (event.type === 'user/message') {
      if (state.prompt === '' && data.source?.kind === 'user') {
        const text = blockText(data.content).trim()
        if (text !== '') state.prompt = text.slice(0, 200)
      }
    } else if (event.type === 'request/header') {
      const config = data.header?.config
      if (typeof config?.provider === 'string') state.provider = config.provider
      if (typeof config?.model === 'string') state.model = config.model
    } else if (event.type === 'turn/end') {
      state.end = event.time
      state.outcome = typeof data.reason?.kind === 'string' ? data.reason.kind : 'unknown'
      currentTurn = undefined
    }
  }
  const preset = typeof header?.agentPreset === 'string' ? header.agentPreset : ''
  const origin = header?.origin === 'subagent' ? 'subagent' : 'main'
  const records = []
  for (const [turn, state] of turns) {
    if (state.end === 0) continue
    const prompt = state.prompt === '' ? `${origin} turn ${turn}` : state.prompt
    records.push({
      id: `${sessionId}#${turn}`,
      sessionId,
      turn,
      createdAt: state.start || state.end,
      endedAt: state.end,
      durationMs: state.start === 0 ? 0 : Math.max(0, state.end - state.start),
      preset,
      origin,
      provider: state.provider,
      model: state.model,
      signature: signatureOf(prompt, preset),
      prompt,
      tokens: state.usage,
      path: {
        steps: state.steps,
        toolCalls: state.toolCalls,
        toolFailures: state.toolFailures,
        retries: state.retries,
        reasoningChars: state.reasoningChars,
        answerChars: state.answerChars,
        tools: state.tools,
      },
      outcome: state.outcome,
      source,
    })
  }
  return records
}

/* --------------------------------------------------------------- plugin */

export function apply(ctx, _config) {
  const state = loadState()
  const records = new Map(state.records.map(record => [record.id, record]))
  const rules = new Map(state.rules.map(rule => [rule.id, rule]))
  const liveTurns = new Map()
  const backfill = { ...state.backfill, running: false }
  let commandRegistered = false
  let lastPersist = 0

  const persist = (force = false) => {
    const now = Date.now()
    if (!force && now - lastPersist < 5000) return
    lastPersist = now
    const all = [...records.values()].sort((a, b) => a.endedAt - b.endedAt)
    const trimmed = all.slice(-MAX_RECORDS)
    const file = statePath()
    mkdirSync(dirname(file), { recursive: true })
    const temporary = `${file}.${process.pid}.tmp`
    writeFileSync(temporary, `${JSON.stringify({
      version: 1,
      records: trimmed,
      rules: [...rules.values()],
      backfill: {
        status: backfill.status,
        scanned: backfill.scanned,
        recorded: backfill.recorded,
        failed: backfill.failed,
        startedAt: backfill.startedAt,
        finishedAt: backfill.finishedAt,
      },
    }, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    renameSync(temporary, file)
  }

  const addRecords = (incoming) => {
    let added = 0
    for (const record of incoming) {
      if (!records.has(record.id)) added++
      records.set(record.id, record)
    }
    return added
  }

  const orderedEnabledRules = () => {
    const order = { manual: 0, model: 1, heuristic: 2 }
    return [...rules.values()]
      .filter(rule => rule.enabled)
      .sort((a, b) => (b.override === true ? 1 : 0) - (a.override === true ? 1 : 0)
        || order[a.source] - order[b.source]
        || a.createdAt - b.createdAt)
  }

  const effectiveEnabledRules = () => {
    const enabled = orderedEnabledRules()
    const overrides = enabled.filter(rule => rule.override === true)
    if (overrides.length === 0) return { effective: enabled, suppressed: 0 }
    const effective = enabled.filter(rule => rule.override === true
      || !overrides.some(override => override.signature === '' || override.signature === rule.signature))
    return { effective, suppressed: enabled.length - effective.length }
  }

  const injection = () => {
    const { effective, suppressed } = effectiveEnabledRules()
    if (effective.length === 0) {
      return { text: '', chars: 0, limit: MAX_RULES_TEXT, truncated: false, enabled: 0, suppressed }
    }
    const raw = [
      '自优化规则（来自历史 token 统计，按优先级排列）：',
      ...effective.map(rule => `- ${rule.text}`),
    ].join('\n')
    return {
      text: raw.slice(0, MAX_RULES_TEXT),
      chars: raw.length,
      limit: MAX_RULES_TEXT,
      truncated: raw.length > MAX_RULES_TEXT,
      enabled: effective.length,
      suppressed,
    }
  }

  const ruleText = () => injection().text

  /* ---------------------------------------------------------- backfill */

  const backfillStatus = () => ({
    status: backfill.status,
    running: backfill.running,
    scanned: backfill.scanned,
    recorded: backfill.recorded,
    failed: backfill.failed,
    startedAt: backfill.startedAt,
    finishedAt: backfill.finishedAt,
    supported: ctx.get('sessionPersistence') !== undefined,
  })

  const runBackfill = async () => {
    if (backfill.running) return
    const persistence = ctx.get('sessionPersistence')
    if (persistence === undefined) {
      backfill.status = 'unsupported'
      persist(true)
      return
    }
    backfill.running = true
    backfill.status = 'running'
    backfill.startedAt = Date.now()
    backfill.finishedAt = null
    backfill.scanned = 0
    backfill.recorded = 0
    backfill.failed = 0
    try {
      const stored = await persistence.list()
      for (const snapshot of stored) {
        const id = snapshot?.header?.id
        if (typeof id !== 'string' || id === '') continue
        backfill.scanned++
        try {
          const handle = await persistence.open(id, 'read')
          try {
            const read = await handle.read()
            const incoming = foldSession(id, snapshot.header, read.events, 'backfill')
            backfill.recorded += addRecords(incoming)
          } finally {
            await handle.close()
          }
        } catch {
          backfill.failed++
        }
        if (backfill.scanned % 5 === 0) persist(true)
      }
      backfill.status = 'done'
    } catch {
      backfill.status = 'failed'
    } finally {
      backfill.running = false
      backfill.finishedAt = Date.now()
      persist(true)
    }
  }

  ctx.effect(() => () => {
    persist(true)
  }, 'cot-optimizer: persist state')

  /* ---------------------------------------------------------- live feed */

  ctx.effect(() => ctx.on('session/event', (session, event) => {
    const sessionId = session?.id
    if (typeof sessionId !== 'string') return
    const data = event?.data ?? {}
    const turn = typeof data.turn === 'number' ? data.turn : undefined
    if (turn === undefined) return
    const key = `${sessionId}#${turn}`
    let live = liveTurns.get(key)
    if (live === undefined) {
      const header = session.header ?? {}
      live = { sessionId, turn, header, events: [] }
      liveTurns.set(key, live)
    }
    live.events.push(event)
    if (event.type === 'turn/end') {
      liveTurns.delete(key)
      const incoming = foldSession(sessionId, live.header, live.events, 'live')
      if (addRecords(incoming) > 0 || incoming.length > 0) persist()
    }
  }), 'cot-optimizer: live session feed')

  ctx.effect(() => ctx.on('session/disposed', session => {
    if (typeof session?.id !== 'string') return
    for (const key of [...liveTurns.keys()]) {
      if (key.startsWith(`${session.id}#`)) liveTurns.delete(key)
    }
  }), 'cot-optimizer: live cleanup')

  /* ------------------------------------------------------ prompt context */

  ctx.effect(() => ctx.systemPrompt.context({
    name: 'cot-optimizer',
    order: 4500,
    text: () => ruleText(),
  }), 'cot-optimizer: prompt context')

  /* --------------------------------------------------------------- rules */

  const viewRules = () => {
    const order = { manual: 0, model: 1, heuristic: 2 }
    return [...rules.values()]
      .sort((a, b) => order[a.source] - order[b.source] || b.updatedAt - a.updatedAt)
      .map(rule => ({ ...rule }))
  }

  const refreshHeuristics = () => {
    const generated = heuristicRules([...records.values()])
    const previous = new Map([...rules.values()].filter(rule => rule.source === 'heuristic').map(rule => [rule.id, rule]))
    let keptEnabled = 0
    for (const rule of generated) {
      const old = previous.get(rule.id)
      if (old !== undefined) {
        rule.enabled = old.enabled
        rule.createdAt = old.createdAt
        if (rule.enabled) keptEnabled++
      }
      rules.set(rule.id, rule)
      previous.delete(rule.id)
    }
    for (const id of previous.keys()) rules.delete(id)
    persist(true)
    return { created: generated.length, removed: previous.size, keptEnabled }
  }

  const createRule = (title, text, source, options = {}) => {
    const body = text.trim()
    const fallback = body.length > 24 ? `${body.slice(0, 24)}…` : body
    const rule = {
      id: `r-${randomUUID().slice(0, 8)}`,
      title: (typeof title === 'string' && title.trim() !== '' ? title.trim() : fallback).slice(0, 120),
      text: body.slice(0, 1200),
      source: source === 'model' ? 'model' : 'manual',
      signature: typeof options.signature === 'string' ? options.signature.slice(0, 200) : '',
      override: options.override === true,
      enabled: false,
      enabledAt: null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }
    rules.set(rule.id, rule)
    persist(true)
    return rule
  }

  const updateRule = (id, patch) => {
    const rule = rules.get(id)
    if (rule === undefined) throw new Error('unknown rule')
    if (typeof patch.title === 'string' && patch.title.trim() !== '') rule.title = patch.title.trim().slice(0, 120)
    if (typeof patch.text === 'string' && patch.text.trim() !== '') rule.text = patch.text.trim().slice(0, 1200)
    if (typeof patch.signature === 'string') rule.signature = patch.signature.slice(0, 200)
    if (typeof patch.override === 'boolean') rule.override = patch.override
    if (typeof patch.enabled === 'boolean') {
      if (patch.enabled && !rule.enabled) rule.enabledAt = Date.now()
      rule.enabled = patch.enabled
    }
    rule.updatedAt = Date.now()
    persist(true)
    return rule
  }

  const ruleEffects = () => {
    const effects = {}
    const all = [...records.values()]
    for (const rule of orderedEnabledRules()) {
      const enabledAt = rule.enabledAt ?? rule.createdAt
      const scoped = rule.signature === '' ? all : all.filter(record => record.signature === rule.signature)
      const before = scoped.filter(record => record.endedAt < enabledAt)
      const after = scoped.filter(record => record.endedAt >= enabledAt)
      const avg = list => list.length === 0 ? null : Math.round(list.reduce((sum, record) => sum + totalTokens(record), 0) / list.length)
      const beforeAvg = avg(before)
      const afterAvg = avg(after)
      effects[rule.id] = {
        scope: rule.signature === '' ? 'global' : 'group',
        enabledAt,
        beforeTurns: before.length,
        beforeAvg,
        afterTurns: after.length,
        afterAvg,
        deltaPct: beforeAvg !== null && afterAvg !== null && beforeAvg > 0
          ? Math.round((afterAvg / beforeAvg - 1) * 100)
          : null,
      }
    }
    return effects
  }

  const recentRecords = (list = [...records.values()]) => list
    .slice()
    .sort((a, b) => b.endedAt - a.endedAt)
    .slice(0, 80)
    .map(record => ({
      id: record.id,
      sessionId: record.sessionId,
      turn: record.turn,
      signature: record.signature,
      provider: record.provider,
      model: record.model,
      origin: record.origin,
      totalTokens: totalTokens(record),
      input: record.tokens.input,
      output: record.tokens.output,
      steps: record.path.steps,
      toolCalls: record.path.toolCalls,
      toolFailures: record.path.toolFailures,
      reasoningChars: record.path.reasoningChars,
      outcome: record.outcome,
      source: record.source,
      endedAt: record.endedAt,
      prompt: record.prompt.slice(0, 80),
    }))

  const filterByRange = (list, range) => {
    if (range === '7d') return list.filter(record => record.endedAt >= Date.now() - 7 * 86400000)
    if (range === '30d') return list.filter(record => record.endedAt >= Date.now() - 30 * 86400000)
    return list
  }

  const liveSessionViews = () => {
    const agents = ctx.get('agents')
    if (agents === undefined || typeof agents.list !== 'function') return []
    const latestBySession = new Map()
    for (const record of records.values()) {
      const previous = latestBySession.get(record.sessionId)
      if (previous === undefined || record.endedAt > previous.endedAt) latestBySession.set(record.sessionId, record)
    }
    return agents.list()
      .filter(agent => agent?.session?.header?.origin !== 'subagent')
      .map(agent => {
        const latest = latestBySession.get(agent.id)
        const label = latest === undefined
          ? `会话 ${String(agent.id).slice(-8)}`
          : `${latest.prompt.slice(0, 36)}${latest.prompt.length > 36 ? '…' : ''}`
        return {
          id: agent.id,
          label,
          status: agent.status,
          createdAt: agent.session?.header?.createdAt ?? null,
        }
      })
  }

  const summarizeInto = (agent, keyword) => {
    const brief = modelBrief(keyword)
    const totals = aggregate([...records.values()]).totals
    if (totals.turns < 3) {
      return { ok: false, text: '记录太少（少于 3 轮），先回填历史或继续使用一段时间再总结。' }
    }
    if (brief.chosen === 0) {
      return { ok: false, text: '还没有 ≥2 个步数桶的可对比任务组；可以先用关键词聚焦，或继续积累记录。' }
    }
    agent.followup({
      id: randomUUID(),
      role: 'user',
      content: [{
        type: 'text',
        text: [
          '用户希望根据历史 token 统计总结元规则，用来优化后续任务的执行路径。',
          '当前统计（来自 cot_optimizer）：',
          brief.text,
          '',
          '请依次完成：',
          '1. 如需更多细节，调用 cot_optimizer { action: "stats" }（可用 task 过滤）。',
          '2. 归纳 3–5 条可执行、可检验的元规则，每条不超过 120 字，并说明依据的数据（短链 vs 长链的 token 差异、失败率、推理长度等）。',
          '3. 用 cot_optimizer { action: "rules", title: "...", text: "..." } 写入这些规则；规则默认未启用，不要自行启用。',
          '4. 用简短中文回复：写了哪几条规则、各自依据什么。',
        ].join('\n'),
      }],
      source: { kind: 'user' },
    })
    return { ok: true, text: '已请求模型根据统计总结规则；写好的规则默认关闭，请在面板里确认并启用。' }
  }

  /* ------------------------------------------------------------ the API */

  const panelState = (range = 'all') => {
    const selected = filterByRange([...records.values()], range)
    const { groups, totals, sessions } = aggregate(selected)
    return {
      range,
      totals,
      sessions,
      records: selected.length,
      totalRecords: records.size,
      groups,
      rules: viewRules(),
      injection: injection(),
      ruleEffects: ruleEffects(),
      recent: recentRecords(selected),
      liveSessions: liveSessionViews(),
      backfill: backfillStatus(),
      capabilities: {
        backfill: ctx.get('sessionPersistence') !== undefined,
        agents: ctx.get('agents') !== undefined,
        commands: commandRegistered,
      },
    }
  }

  const mutate = (body) => {
    const action = typeof body.action === 'string' ? body.action : ''
    const range = typeof body.range === 'string' ? body.range : 'all'
    if (action === 'refreshHeuristics') {
      const result = refreshHeuristics()
      return { ...panelState(range), created: result.created, removed: result.removed, keptEnabled: result.keptEnabled }
    }
    if (action === 'clearRecords') {
      records.clear()
      for (const [id, rule] of rules) if (rule.source === 'heuristic') rules.delete(id)
      persist(true)
      return panelState(range)
    }
    if (action === 'createRule') {
      const text = typeof body.text === 'string' ? body.text.trim() : ''
      if (text === '') throw new Error('规则内容不能为空')
      createRule(typeof body.title === 'string' ? body.title : '', text, 'manual', {
        signature: typeof body.signature === 'string' ? body.signature : '',
        override: body.override === true,
      })
      return panelState(range)
    }
    if (action === 'updateRule') {
      updateRule(String(body.id ?? ''), {
        title: body.title,
        text: body.text,
        enabled: body.enabled,
        signature: body.signature,
        override: body.override,
      })
      return panelState(range)
    }
    if (action === 'deleteRule') {
      if (!rules.delete(String(body.id ?? ''))) throw new Error('unknown rule')
      persist(true)
      return panelState(range)
    }
    if (action === 'backfill') {
      void runBackfill()
      return panelState(range)
    }
    if (action === 'summarize') {
      const agents = ctx.get('agents')
      if (agents === undefined || typeof agents.get !== 'function') {
        throw new Error('当前组合没有 agents 服务，无法触发模型总结。')
      }
      let target
      if (typeof body.sessionId === 'string' && body.sessionId !== '') {
        target = agents.get(body.sessionId)
      } else {
        const live = liveSessionViews()
        const latest = recentRecords()[0]
        const preferred = latest === undefined ? undefined : live.find(session => session.id === latest.sessionId)
        const chosen = preferred ?? live[0]
        target = chosen === undefined ? undefined : agents.get(chosen.id)
      }
      if (target === undefined) {
        throw new Error('没有正在运行的主会话；请先打开一个会话再触发，或复制 /cot-rules 手动发送。')
      }
      const result = summarizeInto(target, typeof body.keyword === 'string' ? body.keyword : '')
      if (!result.ok) throw new Error(result.text)
      return { ...panelState(range), summarize: result }
    }
    if (action === 'export') {
      return {
        exportedAt: Date.now(),
        records: [...records.values()],
        rules: viewRules(),
        totals: aggregate([...records.values()]).totals,
      }
    }
    throw new Error(`unknown action: ${action}`)
  }

  ctx.inject(['webServer', 'connection'], panelCtx => {
    panelCtx.effect(() => panelCtx.webServer.register({
      kind: 'prefix',
      path: API_PATH,
      handler: (req, res) => {
        const admission = panelCtx.connection.admit({ headers: req.headers })
        if (admission.rejection !== undefined) {
          sendJson(res, admission.rejection, { error: 'not authorized' })
          return
        }
        void (async () => {
          try {
            if (req.method === 'GET') {
              const url = new URL(req.url ?? '/', 'http://localhost')
              const range = url.searchParams.get('range') ?? 'all'
              sendJson(res, 200, panelState(range))
              return
            }
            if (req.method === 'POST') {
              sendJson(res, 200, mutate(await readJson(req)))
              return
            }
            res.writeHead(405, { allow: 'GET, POST' })
            res.end()
          } catch (error) {
            sendJson(res, 400, { error: error instanceof Error ? error.message : String(error) })
          }
        })()
      },
    }), 'cot-optimizer: panel API')
  })

  /* ---------------------------------------------------------------- tool */

  const renderTool = (_args, value) => [{ type: 'text', text: (typeof value?.text === 'string' ? value.text : JSON.stringify(value, null, 2)).slice(0, 20000) }]

  ctx.effect(() => ctx.tools.register({
    name: 'cot_optimizer',
    description: [
      'Inspect recorded chain-of-thought path token statistics and manage meta-rules that improve future runs.',
      'Actions: `stats` (task groups and path token averages), `rules` (list/create/update/enable/disable/delete),',
      '`refresh` (regenerate heuristic candidate rules from recorded turns), `backfill` (scan stored sessions;',
      'starts in the background), `status` (record counts and backfill progress).',
      'Rules are disabled until enabled; enabled rules are injected in source order (manual, then model, then heuristic).',
      'A rule with override=true suppresses other enabled rules with the same signature (an empty signature suppresses all other rules).',
      'Only enabled rules are injected into the next request as system-prompt context.',
    ].join(' '),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          enum: ['stats', 'rules', 'refresh', 'backfill', 'status'],
          description: 'Operation to perform.',
        },
        task: { type: 'string', description: 'Restrict `stats` to groups whose signature contains this text.' },
        ruleId: { type: 'string', description: 'Rule id for update/delete/enable/disable.' },
        title: { type: 'string', description: 'Rule title for create/update.' },
        text: { type: 'string', description: 'Rule text for create/update.' },
        enabled: { type: 'boolean', description: 'Enable or disable a rule (rules update).' },
        delete: { type: 'boolean', description: 'Delete the rule named by ruleId (rules update).' },
        signature: { type: 'string', description: 'Optional task signature this rule applies to (create/update); empty means global.' },
        override: { type: 'boolean', description: 'Suppress other enabled rules with the same signature (empty signature suppresses all others).' },
      },
      required: ['action'],
    },
    output: { schema: { type: 'object', additionalProperties: true }, render: renderTool },
    async execute(args) {
      const action = typeof args?.action === 'string' ? args.action : ''
      if (action === 'status') {
        const { totals, sessions } = aggregate([...records.values()])
        return {
          text: `已记录 ${records.size} 轮、${sessions} 个会话，共 ${totals.tokens} token；规则 ${rules.size} 条（启用 ${[...rules.values()].filter(rule => rule.enabled).length} 条）。回填：${backfillStatus().status}，扫描 ${backfill.scanned}，失败 ${backfill.failed}。模型生成入口：${commandRegistered ? '已注册 /cot-rules' : '未注册（当前组合没有 commands 服务）'}。`,
          records: records.size,
          sessions,
          totals,
          backfill: backfillStatus(),
          commandRegistered,
        }
      }
      if (action === 'backfill') {
        void runBackfill()
        return { text: `已开始后台回填已有会话（当前状态：${backfillStatus().status}）。`, backfill: backfillStatus() }
      }
      if (action === 'refresh') {
        const result = refreshHeuristics()
        return { text: `已根据 ${records.size} 轮记录重新生成 ${result.created} 条启发式候选规则（移除 ${result.removed} 条，保留启用 ${result.keptEnabled} 条；新规则默认未启用）。`, rules: viewRules() }
      }
      if (action === 'stats') {
        const { groups, totals } = aggregate([...records.values()])
        const filter = typeof args?.task === 'string' ? args.task.toLowerCase() : ''
        const selected = (filter === '' ? groups : groups.filter(group => group.signature.toLowerCase().includes(filter))).slice(0, 20)
        const lines = selected.map(group => [
          `- ${group.signature}：${group.turns} 轮，平均 ${group.avgTokens} token（输入 ${group.avgInput} / 输出 ${group.avgOutput} / 缓存读 ${group.avgCacheRead}），平均 ${group.avgSteps} 步，推理 ${group.avgReasoningChars} 字符` + (group.buckets.length > 1 ? `；路径：${group.buckets.map(bucket => `${BUCKET_LABELS[bucket.id]} ${bucket.avgTokens} token`).join('，')}` : ''),
        ].join('')).join('\n')
        return {
          text: `共 ${totals.turns} 轮、${totals.tokens} token。任务组（最多 20 个）：\n${lines || '（无记录）'}`,
          totals,
          groups: selected,
        }
      }
      if (action === 'rules') {
        const verb = typeof args?.enabled === 'boolean' && args.ruleId !== undefined
          ? (args.enabled ? 'enable' : 'disable')
          : (typeof args?.text === 'string' && args.text.trim() !== '' && args.ruleId === undefined ? 'create' : (args.ruleId === undefined ? 'list' : 'update'))
        if (verb === 'list') {
          const list = viewRules()
          return {
            text: list.length === 0 ? '还没有规则。' : list.map(rule => `- [${rule.source}${rule.enabled ? '，已启用' : ''}${rule.override ? '，覆盖' : ''}${rule.signature === '' ? '' : `，作用 ${rule.signature}`}] ${rule.id}：${rule.text}`).join('\n'),
            rules: list,
          }
        }
        if (verb === 'create') {
          const rule = createRule(typeof args.title === 'string' ? args.title : '', args.text, 'model', {
            signature: typeof args.signature === 'string' ? args.signature : '',
            override: args.override === true,
          })
          return { text: `已创建模型规则 ${rule.id}（默认未启用）：${rule.text}`, rule }
        }
        if (args.delete === true) {
          if (!rules.delete(String(args.ruleId ?? ''))) throw new Error('unknown rule')
          persist(true)
          return { text: `规则 ${args.ruleId} 已删除。` }
        }
        if (verb === 'enable' || verb === 'disable') {
          const rule = updateRule(args.ruleId, { enabled: verb === 'enable' })
          return { text: `规则 ${rule.id} 已${rule.enabled ? '启用' : '停用'}。`, rule }
        }
        const rule = updateRule(args.ruleId, {
          title: args.title,
          text: args.text,
          signature: typeof args.signature === 'string' ? args.signature : undefined,
          override: typeof args.override === 'boolean' ? args.override : undefined,
        })
        return { text: `规则 ${rule.id} 已更新。`, rule }
      }
      throw new Error(`unknown action: ${action}`)
    },
    presentCall(args) {
      const action = typeof args?.action === 'string' ? args.action : 'cot_optimizer'
      return { card: 'generic', title: `cot_optimizer ${action}`, kind: 'other' }
    },
  }), 'cot-optimizer: tool')

  /* -------------------------------------------------------------- command */

  const modelBrief = (filter) => {
    const { groups, totals } = aggregate([...records.values()])
    const needle = filter.toLowerCase()
    const chosen = groups
      .filter(group => group.turns >= 2 && group.buckets.length >= 2)
      .filter(group => needle === '' || group.signature.toLowerCase().includes(needle))
      .slice(0, 8)
    const lines = chosen.map(group => `- ${group.signature}：${group.turns} 轮；${group.buckets.map(bucket => `${BUCKET_LABELS[bucket.id]} ${bucket.avgTokens} token（${bucket.turns} 轮）`).join('，')}；平均 ${group.avgSteps} 步，推理 ${group.avgReasoningChars} 字符`)
    return {
      chosen: chosen.length,
      text: `共 ${totals.turns} 轮、${totals.tokens} token。可对比任务组：\n${lines.length === 0 ? '（暂无 ≥2 个步数桶的任务组）' : lines.join('\n')}`,
    }
  }

  ctx.inject(['commands'], commandCtx => {
    commandRegistered = true
    commandCtx.effect(() => commandCtx.commands.register({
      name: 'cot-rules',
      description: 'Ask the model to summarize meta-rules from recorded token statistics',
      input: { hint: '[任务关键词]' },
      handler: ({ agent, rawInput }) => {
        const result = summarizeInto(agent, rawInput.trim())
        return result.ok
          ? { kind: 'success', text: result.text }
          : { kind: 'error', text: result.text }
      },
    }), 'cot-optimizer: command')
  })

  /* ------------------------------------------------------------ startup */

  // Start the history scan once the persistence backend is mounted, so a
  // freshly enabled plugin shows useful statistics without blocking activation.
  ctx.inject(['sessionPersistence'], () => {
    void runBackfill()
  })
}

/* --------------------------------------------------------------- helpers */

function sendJson(res, status, body) {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  })
  res.end(payload)
}

async function readJson(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 1_000_000) throw new Error('request body too large')
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  if (text.trim() === '') return {}
  const parsed = JSON.parse(text)
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('expected a JSON object')
  return parsed
}
