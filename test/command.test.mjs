/**
 * Command-registration test: the /cot-rules command exists and submits a
 * statistics message to the receiving agent.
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

function seedState(home) {
  const record = (turn, steps, tokens) => ({
    id: `session-test#${turn}`,
    sessionId: 'session-test',
    turn,
    createdAt: 1,
    endedAt: 1000 + turn,
    durationMs: 500,
    preset: 'standard',
    origin: 'main',
    provider: 'deepseek-account',
    model: 'deepseek-flash',
    signature: 'standard|测试任务',
    prompt: `测试任务 ${turn}`,
    tokens: { input: tokens, output: 10, cacheRead: 0, cacheWrite: 0, reasoning: 0 },
    path: { steps, toolCalls: 2, toolFailures: 0, retries: 0, reasoningChars: 5000, answerChars: 400, tools: { pwsh: 2 } },
    outcome: 'completed',
    source: 'backfill',
  })
  const dir = join(home, 'cot-optimizer')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'state.json'), JSON.stringify({
    version: 1,
    records: [record(1, 8, 1000), record(2, 9, 1200), record(3, 24, 9000)],
    rules: [],
    backfill: { status: 'idle', scanned: 0, recorded: 0, failed: 0, startedAt: null, finishedAt: null },
  }), 'utf8')
}

function makeCtx() {
  const captured = { commands: [], tools: [] }
  const services = {
    tools: { register(definition) { captured.tools.push(definition); return () => {} } },
    systemPrompt: { context() { return () => {} } },
    commands: { register(definition) { captured.commands.push(definition); return () => {} } },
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

const home = mkdtempSync(join(tmpdir(), 'cot-cmd-test-'))
process.env.DSH_HOME = home
seedState(home)
try {
  const { ctx, captured } = makeCtx()
  apply(ctx, {})
  const tool = captured.tools.find(item => item.name === 'cot_optimizer')
  check('tool registered', tool !== undefined)
  check('one command registered', captured.commands.length === 1)
  const command = captured.commands[0]
  check('command name', command.name === 'cot-rules', command.name)

  const sent = []
  const agent = { id: 'session-test', followup(message) { sent.push(message) } }
  const result = command.handler({ agent, rawInput: '', attachments: [] })
  check('command succeeds', result.kind === 'success', JSON.stringify(result))
  check('one follow-up sent', sent.length === 1)
  const text = sent[0]?.content?.[0]?.text ?? ''
  check('prompt mentions cot_optimizer', text.includes('cot_optimizer'))
  check('prompt includes stats', text.includes('可对比任务组') && text.includes('token'))
  check('prompt asks for 3–5 rules', text.includes('3–5'))
  check('prompt forbids enabling', text.includes('不要自行启用'))
  check('message role/source', sent[0]?.role === 'user' && sent[0]?.source?.kind === 'user')
} finally {
  rmSync(home, { recursive: true, force: true })
}

const failed = checks.filter(item => !item.ok)
console.log(`${checks.length - failed.length}/${checks.length} checks passed`)
if (failed.length > 0) process.exitCode = 1
