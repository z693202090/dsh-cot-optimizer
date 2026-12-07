import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const tmpRoot = join(root, 'native', 'tmp')
mkdirSync(tmpRoot, { recursive: true })
const home = mkdtempSync(join(tmpRoot, 'bridge-'))
process.env.DSH_HOME = home
mkdirSync(join(home, 'cot-optimizer'), { recursive: true })

const now = Date.now()
const record = (turn, endedAt, tokens, steps) => ({
  id: `session-p#${turn}`,
  sessionId: 'session-p',
  turn,
  createdAt: endedAt - 900,
  endedAt,
  durationMs: 900,
  preset: 'standard',
  origin: 'main',
  provider: 'deepseek-account',
  model: 'deepseek-flash',
  signature: 'standard|测试任务',
  prompt: '测试任务',
  tokens: { input: tokens, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 },
  path: { steps, toolCalls: 1, toolFailures: 0, retries: 0, reasoningChars: 100, answerChars: 100, tools: { read: 1 } },
  outcome: 'completed',
  source: 'backfill',
})
const base = now - 10000
writeFileSync(join(home, 'cot-optimizer', 'state.json'), JSON.stringify({
  version: 1,
  records: [record(1, base + 100, 1000, 3), record(2, base + 200, 1200, 4), record(3, base + 1000, 500, 15), record(4, base + 1100, 600, 16)],
  rules: [
    { id: 'r-manual', title: '手工规则', text: '手工规则正文', source: 'manual', signature: 'standard|测试任务', override: true, trusted: true, enabled: true, enabledAt: base + 500, createdAt: 1, updatedAt: 2 },
    { id: 'r-heuristic', title: '被覆盖', text: '被覆盖规则正文', source: 'heuristic', signature: 'standard|测试任务', override: false, trusted: true, enabled: true, enabledAt: 1, createdAt: 1, updatedAt: 2 },
    { id: 'r-untrusted', title: '未审阅', text: '未审阅规则正文', source: 'model', signature: '', override: false, trusted: false, enabled: true, enabledAt: 1, createdAt: 1, updatedAt: 2 },
  ],
  settings: { autoBackfill: false, promptChars: 200 },
  backfill: { status: 'done', scanned: 1, recorded: 4, failed: 0, startedAt: 1, finishedAt: 2 },
}), 'utf8')

const captured = { routes: [], tools: [], commands: [], sent: [], handlers: {} }
const agent = { id: 'session-p', status: 'idle', session: { header: { origin: 'main', createdAt: 1 } }, followup(message) { captured.sent.push(message) } }
const services = {
  tools: { register(definition) { captured.tools.push(definition); return () => {} } },
  systemPrompt: { context(definition) { captured.context = definition; return () => {} } },
  commands: { register(definition) { captured.commands.push(definition); return () => {} } },
  agents: { list: () => [agent], get: id => (id === 'session-p' ? agent : undefined) },
  webServer: { register(route) { captured.routes.push(route); return () => {} } },
  connection: { admit() { return { peer: { id: 'p' } } } },
  sessionPersistence: { list: async () => [], open: async () => ({ read: async () => ({ events: [] }), close: async () => {} }) },
}
const ctx = {
  effect(callback) { callback(); return () => {} },
  on(event, handler) { (captured.handlers[event] ??= []).push(handler); return () => {} },
  get(name) { return services[name] },
  inject(deps, callback) { if (deps.every(dep => services[dep] !== undefined)) return callback(ctx); return undefined },
  ...services,
}

function fakeResponse() {
  return {
    status: 0,
    body: '',
    writeHead(status) { this.status = status },
    end(body) { this.body = body ?? '' },
  }
}

async function call(route, method, body, query = '') {
  const response = fakeResponse()
  const payload = body === undefined ? '' : JSON.stringify(body)
  const req = {
    method,
    url: `/cot-optimizer/api${query}`,
    headers: { host: '127.0.0.1:1' },
    async *[Symbol.asyncIterator]() { if (payload !== '') yield Buffer.from(payload) },
  }
  route.handler(req, response)
  for (let index = 0; index < 400 && response.status === 0; index++) await new Promise(resolve => setTimeout(resolve, 5))
  await new Promise(resolve => setTimeout(resolve, 20))
  return { status: response.status, json: response.body === '' ? undefined : JSON.parse(response.body) }
}

let checks = 0
function check(label, condition, detail) {
  checks++
  assert.ok(condition, `${label}${detail === undefined ? '' : `: ${JSON.stringify(detail)}`}`)
}

try {
  const { apply } = await import('../index.js')
  apply(ctx, {})
  await new Promise(resolve => setTimeout(resolve, 400))
  const route = captured.routes[0]
  check('panel route registered', route !== undefined && route.path === '/cot-optimizer/api')

  const state = await call(route, 'GET')
  check('GET succeeds', state.status === 200, state)
  check('manual rule injected', state.json.injection?.text.includes('手工规则正文'), state.json.injection)
  check('override suppresses same signature', state.json.injection?.suppressed === 1, state.json.injection)
  check('untrusted rule excluded', state.json.injection?.untrusted === 1 && !state.json.injection.text.includes('未审阅规则正文'), state.json.injection)
  check('groups computed by core', state.json.groups?.length === 1 && state.json.groups[0].turns === 4, state.json.groups)
  check('core tokens include cache', state.json.totals?.tokens === 3300, state.json.totals)
  check('recent timestamps are milliseconds', state.json.recent?.[0]?.endedAt > 1_000_000_000_000, state.json.recent?.[0]?.endedAt)
  check('settings read from core', state.json.settings?.autoBackfill === false && state.json.settings?.promptChars === 200)

  const created = await call(route, 'POST', { action: 'createRule', title: '桥接规则', text: '桥接规则正文' })
  check('createRule persists through core', created.json.rules?.some(rule => rule.text === '桥接规则正文'), created.json.rules)

  const updated = await call(route, 'POST', { action: 'updateSettings', promptChars: 0 })
  check('settings update through core', updated.json.settings?.promptChars === 0, updated.json.settings)

  const triggered = await call(route, 'POST', { action: 'updateSettings', triggerEnabled: true })
  check('trigger setting enabled', triggered.json.settings?.triggerEnabled === true, triggered.json.settings)
  check('trigger mode suppresses always-on injection', captured.context?.text() === '', captured.context?.text())
  const onSession = captured.handlers['session/event']?.[0]
  const onPreStep = captured.handlers['agent/pre-step']?.[0]
  check('trigger handlers registered', onSession !== undefined && onPreStep !== undefined)
  const session = { id: 'session-p', header: { cwd: process.cwd(), agentPreset: 'standard' } }
  onSession(session, { type: 'turn/start', data: { turn: 2 } })
  onSession(session, { type: 'user/message', data: { turn: 2, source: { kind: 'user' }, content: [{ type: 'text', text: '测试任务' }] } })
  for (let step = 0; step < 13; step++) onSession(session, { type: 'step/start', data: { turn: 2 } })
  onSession(session, { type: 'tool/result', data: { message: { isError: true } } })
  onSession(session, { type: 'tool/result', data: { message: { isError: true } } })
  const decision = await onPreStep({
    agent: { id: 'session-p' },
    messages: [],
    step: 14,
    signal: { aborted: false },
  }, async () => ({ kind: 'continue', messages: [] }))
  check('trigger injects one short hint', decision.messages?.length === 1 && decision.messages[0].content[0].text.includes('cot-optimizer 监控'), decision)
  check('trigger includes matched rule', decision.messages?.[0]?.content?.[0]?.text?.includes('手工规则正文'), decision.messages?.[0]?.content?.[0]?.text)
  onSession(session, { type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } })
  await new Promise(resolve => setTimeout(resolve, 500))
  const feedbackPanel = await call(route, 'GET')
  check('trigger feedback persisted', (feedbackPanel.json.ruleEffects?.['r-manual']?.triggeredTurns ?? 0) >= 1, feedbackPanel.json.ruleEffects?.['r-manual'])

  const hard = await call(route, 'POST', { action: 'updateSettings', hardGuardEnabled: true, hardGuardMode: 'cancel' })
  check('hard guard setting enabled', hard.json.settings?.hardGuardEnabled === true, hard.json.settings)
  let cancelled = false
  let replan = null
  const hardAgent = {
    id: 'session-p',
    cancel() { cancelled = true },
    followup(message) { replan = message },
  }
  onSession(session, { type: 'turn/start', data: { turn: 3 } })
  onSession(session, { type: 'user/message', data: { turn: 3, source: { kind: 'user' }, content: [{ type: 'text', text: '测试任务' }] } })
  for (let step = 0; step < 70; step++) onSession(session, { type: 'step/start', data: { turn: 3 } })
  const hardDecision = await onPreStep({
    agent: hardAgent,
    messages: [],
    step: 71,
    signal: { aborted: false },
  }, async () => ({ kind: 'continue', messages: [] }))
  check('hard guard cancels turn', cancelled === true)
  check('hard guard queues replan', replan?.content?.[0]?.text?.includes('cot-optimizer 硬保护') === true, replan)
  check('hard guard returns original decision', hardDecision.messages?.length === 0, hardDecision)

  await call(route, 'POST', { action: 'updateSettings', hardGuardMode: 'warn' })
  cancelled = false
  replan = null
  onSession(session, { type: 'turn/start', data: { turn: 4 } })
  onSession(session, { type: 'user/message', data: { turn: 4, source: { kind: 'user' }, content: [{ type: 'text', text: '测试任务' }] } })
  for (let step = 0; step < 70; step++) onSession(session, { type: 'step/start', data: { turn: 4 } })
  const warnDecision = await onPreStep({
    agent: hardAgent,
    messages: [],
    step: 71,
    signal: { aborted: false },
  }, async () => ({ kind: 'continue', messages: [] }))
  check('hard warn does not cancel', cancelled === false && replan === null)
  check('hard warn appends warning', warnDecision.messages?.[0]?.content?.[0]?.text?.includes('硬保护·告警') === true, warnDecision)

  const experiment = await call(route, 'POST', { action: 'updateSettings', hardGuardEnabled: false, experimentEnabled: true })
  check('experiment setting enabled', experiment.json.settings?.experimentEnabled === true, experiment.json.settings)
  const originalRandom = Math.random
  Math.random = () => 0.9
  check('random override works', Math.random() === 0.9)
  onSession(session, { type: 'turn/start', data: { turn: 5 } })
  onSession(session, { type: 'user/message', data: { turn: 5, source: { kind: 'user' }, content: [{ type: 'text', text: '测试任务' }] } })
  for (let step = 0; step < 70; step++) onSession(session, { type: 'step/start', data: { turn: 5 } })
  const controlDecision = await onPreStep({
    agent: hardAgent,
    messages: [],
    step: 71,
    signal: { aborted: false },
  }, async () => ({ kind: 'continue', messages: [] }))
  Math.random = originalRandom
  check('experiment control adds no hint', controlDecision.messages?.length === 0, controlDecision)
  onSession(session, { type: 'turn/end', data: { turn: 5, reason: { kind: 'completed' } } })
  await new Promise(resolve => setTimeout(resolve, 500))
  const abPanel = await call(route, 'GET')
  check('experiment control feedback persisted', (abPanel.json.ruleEffects?.['r-manual']?.controlTurns ?? 0) >= 1, abPanel.json.ruleEffects?.['r-manual'])

  const deleted = await call(route, 'POST', { action: 'deleteSession', sessionId: 'session-p' })
  check('deleteSession through core', deleted.json.deletedSession?.removed === 4 && deleted.json.records === 0, deleted.json.deletedSession)

  const tool = captured.tools.find(item => item.name === 'cot_optimizer')
  const status = await tool.execute({ action: 'status' })
  check('tool status works', status.text.includes('已记录') && status.commandRegistered === true, status)

  const logPath = join(home, 'cot-optimizer', '.cot-optimizer', 'plugin.log')
  check('structured log written', existsSync(logPath) && readFileSync(logPath, 'utf8').includes('"event":"plugin-apply"'), logPath)

  console.log(`${checks}/${checks} bridge checks passed`)
} finally {
  rmSync(home, { recursive: true, force: true })
}
