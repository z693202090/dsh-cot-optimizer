/**
 * Panel-state test: injection preview, rule effects, recent turns, and export.
 */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'

const checks = []
function check(name, condition, detail) {
  checks.push({ name, ok: condition === true })
  if (condition !== true) console.error(`FAIL ${name}`, detail ?? '')
}

const base = Date.now() - 10000

function record(turn, endedAt, total, steps) {
  return {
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
    tokens: { input: total, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 },
    path: { steps, toolCalls: 1, toolFailures: 0, retries: 0, reasoningChars: 100, answerChars: 100, tools: { read: 1 } },
    outcome: 'completed',
    source: 'backfill',
  }
}

const home = mkdtempSync(join(tmpdir(), 'cot-panel-test-'))
process.env.DSH_HOME = home
const ruleId = 'r-test0001'
const otherRuleId = 'r-test0002'
mkdirSync(join(home, 'cot-optimizer'), { recursive: true })
writeFileSync(join(home, 'cot-optimizer', 'state.json'), JSON.stringify({
  version: 1,
  records: [record(1, base + 100, 1000, 3), record(2, base + 200, 1200, 4), record(3, base + 1000, 500, 15), record(4, base + 1100, 600, 16)],
  rules: [{
    id: ruleId,
    title: '测试规则',
    text: '这是测试规则正文。',
    source: 'manual',
    signature: 'standard|测试任务',
    override: true,
    enabled: true,
    enabledAt: base + 500,
    createdAt: 900,
    updatedAt: 1500,
  }, {
    id: otherRuleId,
    title: '被覆盖规则',
    text: '这条会被覆盖规则抑制。',
    source: 'heuristic',
    signature: 'standard|测试任务',
    override: false,
    enabled: true,
    enabledAt: 1,
    createdAt: 800,
    updatedAt: 800,
  }],
  backfill: { status: 'done', scanned: 1, recorded: 4, failed: 0, startedAt: 1, finishedAt: 2 },
}), 'utf8')

function makeCtx() {
  const captured = { routes: [], tools: [], commands: [], sent: [] }
  const agent = {
    id: 'session-p',
    status: 'idle',
    session: { header: { origin: 'main', createdAt: 1 } },
    followup(message) { captured.sent.push(message) },
  }
  const services = {
    tools: { register(definition) { captured.tools.push(definition); return () => {} } },
    systemPrompt: { context() { return () => {} } },
    commands: { register(definition) { captured.commands.push(definition); return () => {} } },
    agents: {
      list: () => [agent],
      get: id => (id === 'session-p' ? agent : undefined),
    },
    webServer: {
      register(route) { captured.routes.push(route); return () => {} },
    },
    connection: { admit() { return { peer: { id: 'p' } } } },
  }
  const ctx = {
    effect(callback) { callback(); return () => {} },
    on() { return () => {} },
    get(name) { return services[name] },
    inject(deps, callback) {
      if (deps.every(dep => services[dep] !== undefined)) return callback(ctx)
      return undefined
    },
    ...services,
  }
  return { ctx, captured }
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
  for (let index = 0; index < 200 && response.status === 0; index++) await new Promise(resolve => setTimeout(resolve, 5))
  await new Promise(resolve => setTimeout(resolve, 20))
  return { status: response.status, json: response.body === '' ? undefined : JSON.parse(response.body) }
}

try {
  const { ctx, captured } = makeCtx()
  apply(ctx, {})
  const route = captured.routes[0]
  check('panel route registered', route !== undefined && route.path === '/cot-optimizer/api')

  const state = await call(route, 'GET')
  check('GET succeeds', state.status === 200)
  check('injection preview present', state.json.injection?.chars > 0 && state.json.injection.text.includes('测试规则正文'), JSON.stringify(state.json.injection))
  check('override suppresses same-signature rule', !state.json.injection.text.includes('抑制') && state.json.injection.suppressed === 1, JSON.stringify(state.json.injection))
  check('injection limit present', state.json.injection.limit === 6000)
  check('group samples present', Array.isArray(state.json.groups?.[0]?.samples) && state.json.groups[0].samples.length === 3, JSON.stringify(state.json.groups?.[0]?.samples))
  check('sample prompt prefix', state.json.groups[0].samples[0].prompt === '测试任务')
  const effect = state.json.ruleEffects?.[ruleId]
  check('rule effect computed', effect?.beforeTurns === 2 && effect?.afterTurns === 2, JSON.stringify(effect))
  check('rule effect averages', effect?.beforeAvg === 1100 && effect?.afterAvg === 550, JSON.stringify(effect))
  check('rule effect delta', effect?.deltaPct === -50, JSON.stringify(effect))
  check('rule effect scope', effect?.scope === 'group', JSON.stringify(effect))
  check('group origins', state.json.groups?.[0]?.origins?.main === 4, JSON.stringify(state.json.groups?.[0]?.origins))
  check('group models', state.json.groups?.[0]?.models?.includes('deepseek-account/deepseek-flash'))
  check('recent turns', state.json.recent?.length === 4 && state.json.recent[0].turn === 4)
  check('recent prompt preview', state.json.recent?.[0]?.prompt === '测试任务')
  check('live sessions listed', state.json.liveSessions?.length === 1 && state.json.liveSessions[0].id === 'session-p', JSON.stringify(state.json.liveSessions))

  const ranged = await call(route, 'GET', undefined, '?range=7d')
  check('range echoed', ranged.json.range === '7d', JSON.stringify(ranged.json.range))
  check('range filters records', ranged.json.records === 4 && ranged.json.totalRecords === 4, JSON.stringify({ records: ranged.json.records, total: ranged.json.totalRecords }))

  const summarized = await call(route, 'POST', { action: 'summarize', keyword: '' })
  check('summarize succeeds', summarized.json.summarize?.ok === true, JSON.stringify(summarized.json.summarize))
  check('summarize sent one followup', captured.sent.length === 1)
  check('summarize prompt mentions tool', (captured.sent[0]?.content?.[0]?.text ?? '').includes('cot_optimizer'))

  const exported = await call(route, 'POST', { action: 'export' })
  check('export succeeds', exported.status === 200)
  check('export records', exported.json.records?.length === 4)
  check('export rules', exported.json.rules?.length === 2)

  const disabled = await call(route, 'POST', { action: 'updateRule', id: ruleId, enabled: false })
  check('disabling override releases the other rule', disabled.json.injection.text.includes('抑制') && disabled.json.injection.suppressed === 0, JSON.stringify(disabled.json.injection))
  const enabled = await call(route, 'POST', { action: 'updateRule', id: ruleId, enabled: true })
  check('re-enable sets a fresh baseline', enabled.json.rules.find(rule => rule.id === ruleId)?.enabledAt > 0)
} finally {
  rmSync(home, { recursive: true, force: true })
}

const failed = checks.filter(item => !item.ok)
console.log(`${checks.length - failed.length}/${checks.length} checks passed`)
if (failed.length > 0) process.exitCode = 1
