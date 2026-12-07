/**
 * DSH adapter for the C++ CoT optimizer core.
 *
 * The native side owns session folding, state, aggregation, rules, and
 * injection. This bridge only translates DSH events/HTTP requests into
 * one-shot core commands and serves the unchanged browser panel.
 */
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { appendFileSync, copyFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'cot-optimizer'
export const inject = ['tools', 'systemPrompt']

const API_PATH = '/cot-optimizer/api'
const BUCKET_LABELS = { le5: '≤5 步', '6-10': '6–10 步', '11-20': '11–20 步', gt20: '>20 步' }
const CORE = process.env.COT_CORE || join(dirname(fileURLToPath(import.meta.url)), 'native', 'bin', process.platform === 'win32' ? 'cot-core.exe' : 'cot-core')
const MAX_LOG_BYTES = 1_000_000
const MAX_RECENT_ERRORS = 20

class CoreError extends Error {
  constructor(message, details = {}) {
    super(message)
    this.name = 'CoreError'
    this.command = details.command
    this.code = details.code
    this.signal = details.signal
    this.stderr = details.stderr
    this.timedOut = details.timedOut === true
  }
}

let logFile = ''
let logBuffer = []
let recentErrors = []
let lastError = null
let spawnBlockedUntil = 0

function errorFields(error) {
  return {
    name: error instanceof Error ? error.name : typeof error,
    message: error instanceof Error ? error.message : String(error),
    code: error?.code,
    command: error?.command,
    timedOut: error?.timedOut,
    stack: error instanceof Error ? String(error.stack ?? '').split('\n').slice(0, 6).join('\n') : undefined,
  }
}

function sanitize(value, depth = 0) {
  if (value === undefined || value === null) return value
  if (typeof value === 'string') return value.length > 300 ? `${value.slice(0, 300)}…` : value
  if (typeof value === 'number' || typeof value === 'boolean') return value
  if (depth >= 2) return '[object]'
  if (Array.isArray(value)) return { length: value.length }
  if (typeof value === 'object') {
    const out = {}
    for (const [key, item] of Object.entries(value)) {
      if (typeof item === 'string' && item.length > 300) out[key] = `${item.slice(0, 300)}…`
      else out[key] = sanitize(item, depth + 1)
    }
    return out
  }
  return String(value)
}

function writeLog(record) {
  const line = JSON.stringify(record)
  if (logFile === '') {
    logBuffer.push(line)
    if (logBuffer.length > 100) logBuffer.shift()
  } else {
    try {
      mkdirSync(dirname(logFile), { recursive: true })
      if (existsSync(logFile) && statSync(logFile).size > MAX_LOG_BYTES) {
        renameSync(logFile, `${logFile}.1`)
      }
      appendFileSync(logFile, `${line}\n`)
    } catch (error) {
      console.error('[cot-optimizer] log write failed', errorFields(error))
      console.error(line)
    }
  }
  if (record.level === 'error' || record.level === 'warn') {
    console.error(`[cot-optimizer] ${record.event}: ${record.message ?? ''}`)
  }
}

function log(level, event, data = {}) {
  const record = {
    time: new Date().toISOString(),
    level,
    event,
    ...sanitize(data),
  }
  if (level === 'error') {
    lastError = record
    recentErrors = [record, ...recentErrors].slice(0, MAX_RECENT_ERRORS)
  }
  writeLog(record)
}

function configureLog(root) {
  const next = join(root, '.cot-optimizer', 'plugin.log')
  if (next === logFile) return
  logFile = next
  if (logBuffer.length > 0) {
    const pending = logBuffer
    logBuffer = []
    try {
      mkdirSync(dirname(logFile), { recursive: true })
      appendFileSync(logFile, `${pending.join('\n')}\n`)
    } catch (error) {
      console.error('[cot-optimizer] log flush failed', errorFields(error))
    }
  }
}

function fireAndForget(label, task) {
  Promise.resolve(task).catch(error => {
    log('error', 'background-task-failed', { label, ...errorFields(error) })
  })
}

function homeDirectory() {
  const configured = typeof process.env.DSH_HOME === 'string' ? process.env.DSH_HOME.trim() : ''
  return configured === '' ? join(homedir(), '.dsh') : configured
}

/**
 * Prefer $DSH_HOME/cot-optimizer/state.json. When the DSH file sandbox is
 * workspace-write, that directory is outside the writable root, so fall back
 * to <cwd>/.cot-optimizer/state.json and migrate the readable old state once.
 */
function chooseStatePath() {
  const override = typeof process.env.COT_STATE_PATH === 'string' ? process.env.COT_STATE_PATH.trim() : ''
  if (override !== '') return override
  return join(homeDirectory(), 'cot-optimizer', 'state.json')
}

let statePath = chooseStatePath()

/**
 * Spawned executables are confined to the session workspace even when the
 * Host can read/write $DSH_HOME, so fall back to the workspace after a core
 * write failure. `workingDirectory.defaultDirectory` is the stable workspace
 * path; process.cwd() may be the profile directory.
 */
async function fallbackStatePath() {
  if (workspaceCwd !== '') return join(workspaceCwd, '.cot-optimizer', 'state.json')
  const registry = ctxRef?.get?.('workspaceRegistry')
  const workspaces = typeof registry?.list === 'function' ? registry.list() : []
  const sessionId = process.env.DSH_SESSION_ID
  const workspace = workspaces.find(item => item?.sessionIds?.includes?.(sessionId)) ?? workspaces[0]
  if (typeof workspace?.path === 'string' && workspace.path !== '') {
    return join(workspace.path, '.cot-optimizer', 'state.json')
  }
  const working = ctxRef?.get?.('workingDirectory')?.defaultDirectory
  if (typeof working === 'string' && working !== '') return join(working, '.cot-optimizer', 'state.json')
  const agents = ctxRef?.get?.('agents')
  const live = typeof agents?.list === 'function' ? agents.list() : []
  const cwd = live.find(agent => typeof agent?.session?.header?.cwd === 'string')?.session.header.cwd
  if (typeof cwd === 'string' && cwd !== '') return join(cwd, '.cot-optimizer', 'state.json')
  const persistence = ctxRef?.get?.('sessionPersistence')
  if (persistence !== undefined && typeof persistence.list === 'function') {
    try {
      const stored = await persistence.list()
      const header = stored.find(item => item?.header?.id === sessionId)?.header
        ?? stored.find(item => typeof item?.header?.cwd === 'string')?.header
      if (typeof header?.cwd === 'string' && header.cwd !== '') return join(header.cwd, '.cot-optimizer', 'state.json')
    } catch {
      // Fall through to the process directory.
    }
  }
  return join(process.cwd(), '.cot-optimizer', 'state.json')
}

async function activateFallbackState() {
  const fallback = await fallbackStatePath()
  if (statePath === fallback) return false
  const from = statePath
  // The Host process may not be allowed to read $DSH_HOME, but the spawned
  // core can. Migrate through the core when a plain copy fails.
  let copied = false
  try {
    if (!existsSync(fallback) && existsSync(statePath)) {
      copyFileSync(statePath, fallback)
      copied = true
    }
  } catch {
    // Fall through to the core migration.
  }
  if (!existsSync(fallback) && existsSync(statePath)) {
    try {
      await invokeAt('migrate', { from: statePath }, fallback)
      copied = true
    } catch {
      // Start empty if neither copy method works.
    }
  } else if (!copied && existsSync(fallback) && existsSync(statePath)) {
    try {
      if (statSync(fallback).size < statSync(statePath).size) {
        await invokeAt('migrate', { from: statePath }, fallback)
        copied = true
      }
    } catch {
      // Keep the existing fallback state.
    }
  }
  statePath = fallback
  configureLog(dirname(fallback))
  log('warn', 'state-fallback', { from, to: fallback, copied })
  return true
}

let queue = Promise.resolve()
let cachedInjection = ''
let commandRegistered = false
let backfillRunning = false
let workspaceCwd = ''
let settingsCache = { triggerEnabled: false, hardGuardEnabled: false, hardGuardMode: 'warn', experimentEnabled: false }
let settingsTouched = false
let recentTriggers = []
const triggerStates = new Map()
const TRIGGER_MAX_STEPS = 12
const TRIGGER_MAX_FAILURES = 2
const TRIGGER_MAX_REASONING = 40_000
const TRIGGER_REPEAT_CALLS = 3
const TRIGGER_COOLDOWN_STEPS = 6
const HARD_MAX_STEPS = 20
const HARD_MAX_FAILURES = 4
const HARD_MAX_REPEATS = 5

function invokeAt(command, payload, targetState) {
  if (Date.now() < spawnBlockedUntil) {
    return Promise.reject(new CoreError('sidecar spawn is blocked by the DSH sandbox (EPERM); use danger-full-access or a Node-API build', {
      command,
      code: 'EPERM',
    }))
  }
  return new Promise((resolve, reject) => {
    const child = spawn(CORE, [command, '--state', targetState], { windowsHide: true })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill()
      reject(new CoreError(`core ${command} timed out`, { command, timedOut: true }))
    }, 60_000)
    child.stdout.on('data', chunk => { stdout += chunk })
    child.stderr.on('data', chunk => { stderr += chunk })
    child.on('error', error => {
      clearTimeout(timer)
      if (error.code === 'EPERM') spawnBlockedUntil = Date.now() + 30_000
      reject(new CoreError(`core ${command} spawn failed: ${error.message}`, { command, code: error.code }))
    })
    child.on('close', code => {
      clearTimeout(timer)
      try {
        const parsed = JSON.parse(stdout)
        if (parsed.error) reject(new CoreError(parsed.error, { command, code, stderr }))
        else resolve(parsed)
      } catch {
        reject(new CoreError(`core ${command} failed (${code}): ${stderr || stdout}`, { command, code, stderr }))
      }
    })
    child.stdin.end(JSON.stringify(payload ?? {}))
  })
}

async function invoke(command, payload) {
  const started = Date.now()
  try {
    const result = await invokeAt(command, payload, statePath)
    const duration = Date.now() - started
    if (duration > 1500) log('warn', 'core-call-slow', { command, duration, statePath })
    return result
  } catch (error) {
    const duration = Date.now() - started
    const previous = statePath
    if (/cannot write state|cannot replace state/i.test(error.message) && await activateFallbackState()) {
      log('warn', 'core-call-failed', { command, duration, statePath: previous, ...errorFields(error) })
      log('info', 'state-fallback-retry', { command, previous, next: statePath })
      try {
        return await invokeAt(command, payload, statePath)
      } catch (retryError) {
        log('error', 'core-retry-failed', { command, statePath, ...errorFields(retryError) })
        throw retryError
      }
    }
    log('error', 'core-call-failed', { command, duration, statePath, ...errorFields(error) })
    throw error
  }
}

function core(command, payload) {
  const next = queue.then(() => invoke(command, payload))
  queue = next.catch(() => {})
  return next
}

async function refreshInjection() {
  try {
    cachedInjection = (await core('injection', {})).injection?.text ?? ''
  } catch (error) {
    cachedInjection = ''
    log('warn', 'injection-refresh-failed', errorFields(error))
  }
}

async function refreshSettings() {
  try {
    const status = await core('status', {})
    if (!settingsTouched && status.settings !== undefined) settingsCache = { ...settingsCache, ...status.settings }
  } catch (error) {
    log('warn', 'settings-refresh-failed', errorFields(error))
  }
}

function messageText(content) {
  if (!Array.isArray(content)) return ''
  return content.filter(block => block?.type === 'text').map(block => block.text ?? '').join('\n')
}

function reasoningChars(content) {
  if (!Array.isArray(content)) return 0
  return content
    .filter(block => block?.type === 'reasoning')
    .map(block => [...(block.text ?? '')].length)
    .reduce((sum, length) => sum + length, 0)
}

function observeTrigger(session, event) {
  const sessionId = session?.id
  if (typeof sessionId !== 'string') return
  const data = event?.data ?? {}
  if (event.type === 'turn/start') {
    triggerStates.set(sessionId, {
      turn: data.turn,
      steps: 0,
      failures: 0,
      reasoning: 0,
      tokens: 0,
      lastToolKey: '',
      repeats: 0,
      lastTriggerStep: Number.NEGATIVE_INFINITY,
      hardTripped: false,
      thresholds: undefined,
      feedbackRuleIds: [],
      feedbackKind: '',
      feedbackArm: '',
      feedbackSent: false,
      prompt: '',
      preset: typeof session?.header?.agentPreset === 'string' ? session.header.agentPreset : '',
    })
    return
  }
  const state = triggerStates.get(sessionId)
  if (state === undefined) return
  if (event.type === 'step/start') state.steps++
  else if (event.type === 'assistant/message') {
    state.reasoning += reasoningChars(data.message?.content)
    const usage = data.usage ?? {}
    state.tokens += Number(usage.inputTokens ?? 0) + Number(usage.outputTokens ?? 0) + Number(usage.cacheReadTokens ?? 0)
  } else if (event.type === 'tool/call') {
    const key = `${data.name ?? 'unknown'}:${JSON.stringify(data.args ?? data.input ?? {})}`.slice(0, 300)
    if (key === state.lastToolKey) state.repeats++
    else {
      state.lastToolKey = key
      state.repeats = 1
    }
  } else if (event.type === 'tool/result') {
    if (data.message?.isError === true || data.error !== undefined) state.failures++
  } else if (event.type === 'user/message') {
    if (state.prompt === '' && data.source?.kind === 'user') {
      const text = messageText(data.content).trim()
      if (text !== '') state.prompt = text.slice(0, 2000)
    }
  } else if (event.type === 'turn/end') {
    if (!state.feedbackSent && state.feedbackRuleIds.length > 0) {
      state.feedbackSent = true
      fireAndForget('trigger-feedback', core('feedback', {
        ruleIds: state.feedbackRuleIds,
        tokens: state.tokens,
        steps: state.steps,
        kind: state.feedbackKind,
        arm: state.feedbackArm || 'on',
        outcome: typeof data.reason === 'object' ? data.reason?.kind ?? '' : String(data.reason ?? ''),
      }))
    }
  }
}

function triggerReason(state, step, thresholds = { warnSteps: TRIGGER_MAX_STEPS }) {
  if (state === undefined) return null
  if (state.steps >= (thresholds.warnSteps ?? TRIGGER_MAX_STEPS)) return `步数 ${state.steps}（建议 ≤${thresholds.warnSteps ?? TRIGGER_MAX_STEPS}）`
  if (state.failures >= TRIGGER_MAX_FAILURES) return `工具失败 ${state.failures} 次`
  if (state.reasoning >= TRIGGER_MAX_REASONING) return `推理 ${state.reasoning} 字符`
  if (state.repeats >= TRIGGER_REPEAT_CALLS) return `重复工具调用 ${state.repeats} 次`
  return null
}

function hardGuardReason(state, thresholds = { hardSteps: HARD_MAX_STEPS }) {
  if (state === undefined) return null
  if (state.steps >= (thresholds.hardSteps ?? HARD_MAX_STEPS)) return `步数 ${state.steps}（硬上限 ${thresholds.hardSteps ?? HARD_MAX_STEPS}）`
  if (state.failures >= HARD_MAX_FAILURES) return `工具失败 ${state.failures} 次（硬上限 ${HARD_MAX_FAILURES}）`
  if (state.repeats >= HARD_MAX_REPEATS) return `重复工具调用 ${state.repeats} 次（硬上限 ${HARD_MAX_REPEATS}）`
  return null
}

function triggerHint(reason, match) {  const rules = (match?.rules ?? []).filter(rule => typeof rule?.text === 'string').slice(0, 2)
  const lines = [
    `[cot-optimizer 监控] 本回合${reason}，已超过建议的短路径预算。`,
  ]
  if (rules.length > 0) {
    lines.push('相近规则：')
    for (const rule of rules) lines.push(`- ${rule.title ?? rule.id}：${rule.text}`)
  }
  lines.push('请先用 3–5 行写出结论与剩余步骤计划，再继续；避免重复相同的工具调用或无新信息的复读。')
  return lines.join('\n').slice(0, 1200)
}

async function matchRules(prompt, preset) {
  if (typeof prompt !== 'string' || prompt === '') return { signature: '', rules: [] }
  try {
    return await core('match', { prompt, preset })
  } catch (error) {
    log('warn', 'trigger-match-failed', errorFields(error))
    return { signature: '', rules: [] }
  }
}

async function loadThresholds(prompt, preset) {
  const fallback = { signature: '', samples: 0, warnSteps: TRIGGER_MAX_STEPS, hardSteps: HARD_MAX_STEPS, adaptive: false }
  if (typeof prompt !== 'string' || prompt === '') return fallback
  try {
    return { ...fallback, ...(await core('thresholds', { prompt, preset })) }
  } catch (error) {
    log('warn', 'trigger-thresholds-failed', errorFields(error))
    return fallback
  }
}

function hardGuardHint(reason, match, cancel = true) {
  const rules = (match?.rules ?? []).filter(rule => typeof rule?.text === 'string').slice(0, 2)
  const lines = [
    cancel
      ? `[cot-optimizer 硬保护] 本回合${reason}，已中止当前回合并重新排入规划请求。`
      : `[cot-optimizer 硬保护·告警] 本回合${reason}，已超过硬上限；本次不中断，请立即收敛。`,
  ]
  if (rules.length > 0) {
    lines.push('相近规则：')
    for (const rule of rules) lines.push(`- ${rule.title ?? rule.id}：${rule.text}`)
  }
  lines.push(cancel
    ? '请先用 3–5 行写出目标、结论与剩余计划，确认后再开始工具调用；不要重复相同的失败调用。'
    : '请先用 3–5 行写出目标、结论与剩余计划，停止重复调用；下一轮仍超限将被中断。')
  return lines.join('\n').slice(0, 1200)
}

function liveSessionViews(recent) {
  const agents = ctxRef?.get?.('agents')
  if (agents === undefined || typeof agents.list !== 'function') return []
  const latest = new Map()
  for (const record of recent ?? []) {
    const previous = latest.get(record.sessionId)
    if (previous === undefined || record.endedAt > previous.endedAt) latest.set(record.sessionId, record)
  }
  return agents.list()
    .filter(agent => agent?.session?.header?.origin !== 'subagent')
    .map(agent => {
      const record = latest.get(agent.id)
      const label = record === undefined
        ? `会话 ${String(agent.id).slice(-8)}`
        : `${record.prompt.slice(0, 36)}${record.prompt.length > 36 ? '…' : ''}`
      return { id: agent.id, label, status: agent.status, createdAt: agent.session?.header?.createdAt ?? null }
    })
}

let ctxRef

async function panelFor(range) {
  const state = await core('panel', { range })
  return {
    ...state,
    statePath,
    liveSessions: liveSessionViews(state.recent),
    backfill: {
      ...state.backfill,
      running: backfillRunning,
      supported: ctxRef?.get?.('sessionPersistence') !== undefined,
    },
    capabilities: {
      backfill: ctxRef?.get?.('sessionPersistence') !== undefined,
      agents: ctxRef?.get?.('agents') !== undefined,
      commands: commandRegistered,
    },
    diagnostics: {
      logPath: logFile,
      lastError,
      recentErrors,
      recentTriggers,
      coreBlockedUntil: spawnBlockedUntil || null,
    },
  }
}

async function runBackfill() {
  if (backfillRunning) return
  const persistence = ctxRef?.get?.('sessionPersistence')
  backfillRunning = true
  let scanned = 0
  let recorded = 0
  let failed = 0
  const startedAt = Date.now()
  let status = 'done'
  log('info', 'backfill-start', { supported: persistence !== undefined, workspaceCwd, statePath })
  try {
    if (persistence === undefined) {
      status = 'unsupported'
      return
    }
    try {
      await core('backfillSet', { status: 'running', scanned: 0, recorded: 0, failed: 0, startedAt, finishedAt: null })
    } catch {
      // State writes can be denied by the DSH file sandbox; continue the scan
      // and report progress in memory instead of failing the host load.
    }
    const stored = await persistence.list()
    for (const snapshot of stored) {
      const id = snapshot?.header?.id
      if (typeof id !== 'string' || id === '') continue
      scanned++
      try {
        const handle = await persistence.open(id, 'read')
        try {
          const read = await handle.read()
          const result = await core('ingest', {
            sessionId: id,
            header: snapshot.header,
            events: read.events,
            source: 'backfill',
          })
          recorded += result.added ?? 0
        } finally {
          await handle.close()
        }
      } catch (error) {
        failed++
        log('warn', 'backfill-session-failed', { sessionId: id, ...errorFields(error) })
      }
      if (scanned % 5 === 0) {
        try {
          await core('backfillSet', { status: 'running', scanned, recorded, failed })
        } catch {
          // Keep scanning; the final status write may still succeed.
        }
      }
    }
  } catch {
    status = 'failed'
  } finally {
    backfillRunning = false
    log(status === 'done' ? 'info' : 'warn', 'backfill-finish', { status, scanned, recorded, failed, statePath })
    try {
      await core('backfillSet', { status, scanned, recorded, failed, startedAt, finishedAt: Date.now() })
    } catch (error) {
      // Never reject the background promise from a denied state write.
      log('warn', 'backfill-status-write-failed', errorFields(error))
    }
  }
}

function bucketLine(group) {
  return group.buckets.map(bucket => `${BUCKET_LABELS[bucket.id] ?? bucket.id} ${bucket.avgTokens} token（${bucket.turns} 轮）`).join('，')
}

async function modelBrief(filter) {
  const stats = await core('stats', {})
  const needle = filter.toLowerCase()
  const chosen = stats.groups
    .filter(group => group.turns >= 2 && group.buckets.length >= 2)
    .filter(group => needle === '' || group.signature.toLowerCase().includes(needle))
    .slice(0, 8)
  const lines = chosen.map(group => `- ${group.signature}：${group.turns} 轮；${bucketLine(group)}；平均 ${group.avgSteps} 步，推理 ${group.avgReasoningChars} 字符`)
  return {
    chosen: chosen.length,
    text: `共 ${stats.totals.turns} 轮、${stats.totals.tokens} token。可对比任务组：\n${lines.length === 0 ? '（暂无 ≥2 个步数桶的任务组）' : lines.join('\n')}`,
  }
}

async function summarizeInto(agent, keyword) {
  const brief = await modelBrief(keyword)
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

async function mutate(body) {
  const action = typeof body.action === 'string' ? body.action : ''
  const range = typeof body.range === 'string' ? body.range : 'all'
  if (action === 'refreshHeuristics') {
    const result = await core('refreshHeuristics', {})
    await refreshInjection()
    return { ...(await panelFor(range)), created: result.created, removed: result.removed, keptEnabled: result.keptEnabled }
  }
  if (action === 'clearRecords') {
    await core('clearRecords', {})
    await refreshInjection()
    return panelFor(range)
  }
  if (action === 'updateSettings') {
    settingsTouched = true
    if (typeof body.triggerEnabled === 'boolean') settingsCache.triggerEnabled = body.triggerEnabled
    if (typeof body.hardGuardEnabled === 'boolean') settingsCache.hardGuardEnabled = body.hardGuardEnabled
    if (typeof body.hardGuardMode === 'string') settingsCache.hardGuardMode = body.hardGuardMode
    if (typeof body.experimentEnabled === 'boolean') settingsCache.experimentEnabled = body.experimentEnabled
    const result = await core('settings', {
      autoBackfill: typeof body.autoBackfill === 'boolean' ? body.autoBackfill : undefined,
      promptChars: body.promptChars === undefined ? undefined : Number(body.promptChars),
      triggerEnabled: typeof body.triggerEnabled === 'boolean' ? body.triggerEnabled : undefined,
      hardGuardEnabled: typeof body.hardGuardEnabled === 'boolean' ? body.hardGuardEnabled : undefined,
      hardGuardMode: typeof body.hardGuardMode === 'string' ? body.hardGuardMode : undefined,
      experimentEnabled: typeof body.experimentEnabled === 'boolean' ? body.experimentEnabled : undefined,
    })
    if (result.settings !== undefined) settingsCache = { ...settingsCache, ...result.settings }
    return panelFor(range)
  }
  if (action === 'deleteSession') {
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
    if (sessionId === '') throw new Error('缺少 sessionId')
    const result = await core('deleteSession', { sessionId })
    return { ...(await panelFor(range)), deletedSession: { sessionId, removed: result.removed } }
  }
  if (action === 'createRule') {
    const text = typeof body.text === 'string' ? body.text.trim() : ''
    if (text === '') throw new Error('规则内容不能为空')
    await core('rules', {
      action: 'create',
      source: 'manual',
      title: typeof body.title === 'string' ? body.title : '',
      text,
      signature: typeof body.signature === 'string' ? body.signature : '',
      override: body.override === true,
    })
    await refreshInjection()
    return panelFor(range)
  }
  if (action === 'updateRule') {
    await core('rules', {
      action: 'update',
      id: String(body.id ?? ''),
      title: body.title,
      text: body.text,
      signature: body.signature,
      override: body.override,
      trusted: body.trusted,
      enabled: body.enabled,
    })
    await refreshInjection()
    return panelFor(range)
  }
  if (action === 'deleteRule') {
    await core('rules', { action: 'delete', id: String(body.id ?? '') })
    await refreshInjection()
    return panelFor(range)
  }
  if (action === 'backfill') {
    void runBackfill()
    return panelFor(range)
  }
  if (action === 'summarize') {
    const agents = ctxRef?.get?.('agents')
    if (agents === undefined || typeof agents.get !== 'function') {
      throw new Error('当前组合没有 agents 服务，无法触发模型总结。')
    }
    const panel = await panelFor(range)
    let target
    if (typeof body.sessionId === 'string' && body.sessionId !== '') target = agents.get(body.sessionId)
    else {
      const latest = panel.recent[0]
      const preferred = latest === undefined ? undefined : panel.liveSessions.find(session => session.id === latest.sessionId)
      const chosen = preferred ?? panel.liveSessions[0]
      target = chosen === undefined ? undefined : agents.get(chosen.id)
    }
    if (target === undefined) throw new Error('没有正在运行的主会话；请先打开一个会话再触发，或复制 /cot-rules 手动发送。')
    const result = await summarizeInto(target, typeof body.keyword === 'string' ? body.keyword : '')
    if (!result.ok) throw new Error(result.text)
    return { ...panel, summarize: result }
  }
  if (action === 'export') return core('export', {})
  throw new Error(`unknown action: ${action}`)
}

export function apply(ctx) {
  ctxRef = ctx
  let workspaceRoot = ''
  // If a previous sandboxed run already migrated the state to a workspace,
  // use it from the first read instead of showing the stale $DSH_HOME copy.
  try {
    const registry = ctx.get?.('workspaceRegistry')
    const workspaces = typeof registry?.list === 'function' ? registry.list() : []
    const sessionId = process.env.DSH_SESSION_ID
    const workspace = workspaces.find(item => item?.sessionIds?.includes?.(sessionId)) ?? workspaces[0]
    if (typeof workspace?.path === 'string' && workspace.path !== '') {
      workspaceRoot = workspace.path
      configureLog(workspace.path)
      const candidate = join(workspace.path, '.cot-optimizer', 'state.json')
      if (existsSync(candidate)) statePath = candidate
    }
  } catch (error) {
    log('warn', 'workspace-resolution-failed', errorFields(error))
  }
  if (logFile === '') configureLog(dirname(statePath))
  log('info', 'plugin-apply', { statePath, workspaceRoot, core: CORE })
  fireAndForget('injection-refresh', refreshInjection())
  fireAndForget('settings-refresh', refreshSettings())

  ctx.effect(() => ctx.on('session/event', (session, event) => {
    const sessionId = session?.id
    if (typeof sessionId !== 'string') return
    observeTrigger(session, event)
    if (typeof session?.header?.cwd === 'string' && session.header.cwd !== '') workspaceCwd = session.header.cwd
    const data = event?.data ?? {}
    const turn = typeof data.turn === 'number' ? data.turn : undefined
    if (turn === undefined) return
    const key = `${sessionId}#${turn}`
    let live = liveTurns.get(key)
    if (live === undefined) {
      live = { sessionId, turn, header: session.header ?? {}, events: [] }
      liveTurns.set(key, live)
    }
    live.events.push(event)
    if (event.type === 'turn/end') {
      liveTurns.delete(key)
      fireAndForget('live-ingest', core('ingest', { sessionId, header: live.header, events: live.events, source: 'live' }))
    }
  }), 'cot-optimizer: live feed')

  ctx.effect(() => ctx.on('session/disposed', session => {
    if (typeof session?.id !== 'string') return
    triggerStates.delete(session.id)
    for (const key of [...liveTurns.keys()]) if (key.startsWith(`${session.id}#`)) liveTurns.delete(key)
  }), 'cot-optimizer: live cleanup')

  ctx.effect(() => ctx.on('agent/pre-step', async (payload, next) => {
    const decision = await next()
    if (decision.kind === 'reject' || payload.signal?.aborted) return decision
    if (settingsCache.triggerEnabled !== true) return decision
    const sessionId = payload.agent?.id
    if (typeof sessionId !== 'string') return decision
    const state = triggerStates.get(sessionId)
    if (state === undefined) return decision
    const step = typeof payload.step === 'number' ? payload.step : state.steps
    if ((settingsCache.triggerEnabled === true || settingsCache.hardGuardEnabled === true) && state.thresholds === undefined) {
      state.thresholds = await loadThresholds(state.prompt, state.preset)
      if (payload.signal?.aborted) return decision
    }
    const thresholds = state.thresholds ?? { warnSteps: TRIGGER_MAX_STEPS, hardSteps: HARD_MAX_STEPS }
    const hardReason = hardGuardReason(state, thresholds)
    if (settingsCache.hardGuardEnabled === true && hardReason !== null && state.hardTripped !== true) {
      state.hardTripped = true
      const match = await matchRules(state.prompt, state.preset)
      if (payload.signal?.aborted) return decision
      const cancel = settingsCache.hardGuardMode === 'cancel'
      const hint = hardGuardHint(hardReason, match, cancel)
      state.feedbackKind = cancel ? 'hard-cancel' : 'hard-warn'
      state.feedbackRuleIds = [...new Set([...state.feedbackRuleIds, ...(match.rules ?? []).map(rule => rule.id)])]
      const message = {
        id: randomUUID(),
        role: 'user',
        content: [{ type: 'text', text: hint }],
        source: { kind: 'user' },
      }
      const record = {
        time: new Date().toISOString(),
        sessionId,
        step,
        kind: cancel ? 'hard-guard' : 'hard-guard-warn',
        reason: hardReason,
        steps: state.steps,
        failures: state.failures,
        reasoning: state.reasoning,
        tokens: state.tokens,
        chars: hint.length,
        signature: match.signature,
        matchedRules: (match.rules ?? []).map(rule => rule.id),
        adaptive: thresholds.adaptive === true,
        warnSteps: thresholds.warnSteps,
        hardSteps: thresholds.hardSteps,
      }
      recentTriggers = [record, ...recentTriggers].slice(0, 10)
      log(cancel ? 'warn' : 'info', cancel ? 'hard-guard-fired' : 'hard-guard-warn', record)
      if (cancel) {
        try {
          payload.agent?.cancel?.({ kind: 'user' })
          payload.agent?.followup?.(message)
        } catch (error) {
          log('error', 'hard-guard-failed', errorFields(error))
        }
        return decision
      }
      return { ...decision, messages: [...(decision.messages ?? []), message] }
    }
    if (settingsCache.triggerEnabled !== true) return decision
    if (step - state.lastTriggerStep < TRIGGER_COOLDOWN_STEPS) return decision
    const reason = triggerReason(state, step, thresholds)
    if (reason === null) return decision
    const match = await matchRules(state.prompt, state.preset)
    if (payload.signal?.aborted) return decision
    state.lastTriggerStep = step
    state.feedbackKind = 'trigger'
    state.feedbackRuleIds = [...new Set([...state.feedbackRuleIds, ...(match.rules ?? []).map(rule => rule.id)])]
    const arm = settingsCache.experimentEnabled === true ? (Math.random() < 0.5 ? 'treatment' : 'control') : 'on'
    state.feedbackArm = arm
    if (arm === 'control') {
      const record = {
        time: new Date().toISOString(),
        sessionId,
        step,
        kind: 'trigger-control',
        reason,
        steps: state.steps,
        failures: state.failures,
        reasoning: state.reasoning,
        tokens: state.tokens,
        chars: 0,
        signature: match.signature,
        matchedRules: (match.rules ?? []).map(rule => rule.id),
      }
      recentTriggers = [record, ...recentTriggers].slice(0, 10)
      log('info', 'trigger-control', record)
      return decision
    }
    const hint = triggerHint(reason, match)
    const record = {
      time: new Date().toISOString(),
      sessionId,
      step,
      kind: 'trigger-fired',
      reason,
      steps: state.steps,
      failures: state.failures,
      reasoning: state.reasoning,
      tokens: state.tokens,
      chars: hint.length,
      signature: match.signature,
      matchedRules: (match.rules ?? []).map(rule => rule.id),
      arm,
    }
    recentTriggers = [record, ...recentTriggers].slice(0, 10)
    log('info', 'trigger-fired', record)
    return {
      ...decision,
      messages: [
        ...(decision.messages ?? []),
        {
          id: randomUUID(),
          role: 'user',
          content: [{ type: 'text', text: hint }],
          source: { kind: 'user' },
        },
      ],
    }
  }), 'cot-optimizer: trigger monitor')

  ctx.effect(() => ctx.systemPrompt.context({
    name: 'cot-optimizer',
    order: 4500,
    // L1 triggered mode suppresses the always-on rule injection; hints are
    // appended per step by the agent/pre-step monitor instead.
    text: () => settingsCache.triggerEnabled === true ? '' : cachedInjection,
  }), 'cot-optimizer: prompt context')

  ctx.effect(() => ctx.tools.register({
    name: 'cot_optimizer',
    description: [
      'Inspect recorded chain-of-thought path token statistics and manage meta-rules that improve future runs.',
      'Actions: `stats` (task groups and path token averages), `rules` (list/create/update/enable/disable/delete),',
      '`refresh` (regenerate heuristic candidate rules from recorded turns), `backfill` (scan stored sessions;',
      'starts in the background), `status` (record counts and backfill progress).',
      'Rules are disabled until enabled. Model- and heuristic-sourced rules start unreviewed and are not injected until the user marks them reviewed in the panel; manual rules are reviewed by the user who writes them.',
      'A rule with override=true suppresses other injected rules with the same signature (an empty signature suppresses all other rules).',
      'Only enabled and reviewed rules are injected into the next request as system-prompt context.',
    ].join(' '),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['stats', 'rules', 'refresh', 'backfill', 'status'], description: 'Operation to perform.' },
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
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: (typeof value?.text === 'string' ? value.text : JSON.stringify(value, null, 2)).slice(0, 20000) }],
    },
    async execute(args) {
      try {
      const action = typeof args?.action === 'string' ? args.action : ''
      if (action === 'status') {
        const status = await core('status', {})
        return {
          text: `已记录 ${status.turns} 轮、${status.sessions} 个会话，共 ${status.tokens} token；规则 ${status.rules} 条（启用 ${status.enabledRules} 条）。回填：${status.backfill.status}，扫描 ${status.backfill.scanned}，失败 ${status.backfill.failed}。模型生成入口：${commandRegistered ? '已注册 /cot-rules' : '未注册（当前组合没有 commands 服务）'}。`,
          ...status,
          statePath,
          commandRegistered,
          backfill: { ...status.backfill, running: backfillRunning },
          diagnostics: { logPath: logFile, lastError, recentErrors, recentTriggers, coreBlockedUntil: spawnBlockedUntil || null },
        }
      }
      if (action === 'backfill') {
        fireAndForget('tool-backfill', runBackfill())
        return { text: '已开始后台回填已有会话。' }
      }
      if (action === 'refresh') {
        const result = await core('refreshHeuristics', {})
        await refreshInjection()
        return { text: `已重新生成 ${result.created} 条启发式候选规则（移除 ${result.removed} 条，保留启用 ${result.keptEnabled} 条；新规则默认未启用）。`, rules: (await core('rules', { action: 'list' })).rules }
      }
      if (action === 'stats') {
        const stats = await core('stats', { task: typeof args?.task === 'string' ? args.task : '' })
        return { text: stats.text, totals: stats.totals, groups: stats.groups }
      }
      if (action === 'rules') {
        const verb = typeof args?.enabled === 'boolean' && args.ruleId !== undefined
          ? (args.enabled ? 'enable' : 'disable')
          : (typeof args?.text === 'string' && args.text.trim() !== '' && args.ruleId === undefined ? 'create' : (args.ruleId === undefined ? 'list' : 'update'))
        if (verb === 'list') {
          const list = (await core('rules', { action: 'list' })).rules
          return {
            text: list.length === 0 ? '还没有规则。' : list.map(rule => `- [${rule.source}${rule.enabled ? '，已启用' : ''}${rule.trusted === true ? '' : '，未审阅'}${rule.override ? '，覆盖' : ''}${rule.signature === '' ? '' : `，作用 ${rule.signature}`}] ${rule.id}：${rule.text}`).join('\n'),
            rules: list,
          }
        }
        if (verb === 'create') {
          const rule = (await core('rules', {
            action: 'create', source: 'model',
            title: typeof args.title === 'string' ? args.title : '',
            text: args.text,
            signature: typeof args.signature === 'string' ? args.signature : '',
            override: args.override === true,
          })).rule
          await refreshInjection()
          return { text: `已创建模型规则 ${rule.id}（默认未启用、未审阅）：${rule.text}`, rule }
        }
        if (args.delete === true) {
          await core('rules', { action: 'delete', id: String(args.ruleId ?? '') })
          await refreshInjection()
          return { text: `规则 ${args.ruleId} 已删除。` }
        }
        if (verb === 'enable' || verb === 'disable') {
          const rule = (await core('rules', { action: 'update', id: args.ruleId, enabled: verb === 'enable' })).rules.find(item => item.id === args.ruleId)
          await refreshInjection()
          return { text: `规则 ${args.ruleId} 已${verb === 'enable' ? '启用' : '停用'}${verb === 'enable' && rule?.trusted !== true ? '（未审阅，不会注入；需在面板标记审阅）' : ''}。`, rule }
        }
        const rules = (await core('rules', {
          action: 'update', id: args.ruleId,
          title: args.title, text: args.text,
          signature: typeof args.signature === 'string' ? args.signature : undefined,
          override: typeof args.override === 'boolean' ? args.override : undefined,
        })).rules
        await refreshInjection()
        return { text: `规则 ${args.ruleId} 已更新。`, rule: rules.find(item => item.id === args.ruleId) }
      }
      throw new Error(`unknown action: ${action}`)
      } catch (error) {
        log('error', 'tool-execute-failed', { action: args?.action, ruleId: args?.ruleId, ...errorFields(error) })
        throw error
      }
    },
    presentCall(args) {
      return { card: 'generic', title: `cot_optimizer ${args?.action ?? ''}`.trim(), kind: 'other' }
    },
  }), 'cot-optimizer: tool')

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
        let requestId = ''
        void (async () => {
          requestId = randomUUID().slice(0, 8)
          try {
            if (req.method === 'GET') {
              const url = new URL(req.url ?? '/', 'http://localhost')
              sendJson(res, 200, await panelFor(url.searchParams.get('range') ?? 'all'))
              return
            }
            if (req.method === 'POST') {
              sendJson(res, 200, await mutate(await readJson(req)))
              return
            }
            res.writeHead(405, { allow: 'GET, POST' })
            res.end()
          } catch (error) {
            log('error', 'panel-request-failed', { requestId, method: req.method, url: req.url, ...errorFields(error) })
            sendJson(res, 400, { error: error instanceof Error ? error.message : String(error), requestId })
          }
        })()
      },
    }), 'cot-optimizer: panel API')
  })

  ctx.inject(['commands'], commandCtx => {
    commandRegistered = true
    commandCtx.effect(() => commandCtx.commands.register({
      name: 'cot-rules',
      description: 'Ask the model to summarize meta-rules from recorded token statistics',
      input: { hint: '[任务关键词]' },
      handler: async ({ agent, rawInput }) => {
        try {
          const result = await summarizeInto(agent, rawInput.trim())
          return result.ok ? { kind: 'success', text: result.text } : { kind: 'error', text: result.text }
        } catch (error) {
          log('error', 'command-summarize-failed', errorFields(error))
          return { kind: 'error', text: `总结失败：${error instanceof Error ? error.message : String(error)}` }
        }
      },
    }), 'cot-optimizer: command')
  })

  ctx.inject(['sessionPersistence'], () => {
    void (async () => {
      try {
        const status = await core('status', {})
        if (status.settings?.autoBackfill === true) fireAndForget('auto-backfill', runBackfill())
      } catch (error) {
        log('warn', 'startup-status-failed', errorFields(error))
      }
    })()
  })
}

const liveTurns = new Map()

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
