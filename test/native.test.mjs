import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const core = process.env.COT_CORE ?? join(root, 'native', 'bin', 'cot-core.exe')
mkdirSync(join(root, 'native', 'tmp'), { recursive: true })
const work = mkdtempSync(join(root, 'native', 'tmp', 'test-'))
const state = join(work, 'state.json')
let checks = 0

function check(label, condition, detail) {
  checks++
  assert.ok(condition, `${label}${detail === undefined ? '' : `: ${JSON.stringify(detail)}`}`)
}

function call(command, payload) {
  const result = spawnSync(core, [command, '--state', state], {
    input: JSON.stringify(payload),
    encoding: 'utf8',
    env: { ...process.env, TEMP: join(root, 'native', 'tmp'), TMP: join(root, 'native', 'tmp') },
  })
  assert.equal(result.status, 0, result.stderr || result.stdout)
  return JSON.parse(result.stdout)
}

const events = [
  { type: 'turn/start', time: 1000, data: { turn: 1 } },
  { type: 'step/start', time: 1100, data: { turn: 1 } },
  { type: 'step/start', time: 1200, data: { turn: 1 } },
  { type: 'user/message', time: 1050, data: { turn: 1, source: { kind: 'user' }, content: [{ type: 'text', text: '测试任务：检查导出' }] } },
  {
    type: 'assistant/message',
    time: 1300,
    data: {
      turn: 1,
      usage: { inputTokens: 100, outputTokens: 50, cacheReadTokens: 20, cacheWriteTokens: 0, reasoningTokens: 0 },
      message: { content: [{ type: 'reasoning', text: '思考' }, { type: 'text', text: '完成' }], source: { provider: 'deepseek-account', model: 'deepseek-flash' } },
    },
  },
  { type: 'tool/call', time: 1250, data: { turn: 1, name: 'read' } },
  { type: 'tool/result', time: 1260, data: { turn: 1, message: { isError: false } } },
  { type: 'turn/end', time: 2000, data: { turn: 1, reason: { kind: 'completed' } } },
]

mkdirSync(work, { recursive: true })
try {
  const ingested = call('ingest', {
    sessionId: 'session-cpp',
    header: { agentPreset: 'standard', origin: 'main' },
    events,
    source: 'backfill',
  })
  check('ingest records one turn', ingested.added === 1 && ingested.records === 1)

  const panel = call('panel', { range: 'all' })
  check('panel groups by signature', panel.groups.length === 1 && panel.groups[0].signature === 'standard|测试任务 检查导出')
  check('token total includes cache read', panel.totals.tokens === 170, panel.totals)
  check('bucket computed', panel.groups[0].buckets[0].id === 'le5' && panel.groups[0].buckets[0].turns === 1)
  check('settings default off', panel.settings?.autoBackfill === false && panel.settings?.triggerEnabled === false && panel.settings?.hardGuardEnabled === false && panel.settings?.hardGuardMode === 'warn' && panel.settings?.experimentEnabled === false)
  check('prompt truncated to 200', panel.groups[0].samples[0].prompt === '测试任务：检查导出')

  const manual = call('rules', { action: 'create', source: 'manual', title: '手工', text: '手工规则' }).rule
  call('rules', { action: 'update', id: manual.id, enabled: true })
  const model = call('rules', { action: 'create', source: 'model', title: '模型', text: '模型规则' }).rule
  call('rules', { action: 'update', id: model.id, enabled: true })

  const gated = call('injection', {}).injection
  check('untrusted model rule is not injected', gated.enabled === 1 && gated.untrusted === 1 && !gated.text.includes('模型规则'), gated)
  const matched = call('match', { prompt: '测试任务：检查导出', preset: 'standard' })
  check('match returns task signature', matched.signature === 'standard|测试任务 检查导出', matched.signature)
  check('match selects trusted rule only', matched.rules.length === 1 && matched.rules[0].text === '手工规则', matched.rules)
  const thresholds = call('thresholds', { prompt: '测试任务：检查导出', preset: 'standard' })
  check('thresholds return bounds', thresholds.signature === 'standard|测试任务 检查导出' && thresholds.warnSteps >= 8 && thresholds.hardSteps > thresholds.warnSteps, thresholds)
  call('feedback', { ruleIds: [manual.id], tokens: 100, steps: 5, arm: 'treatment' })
  call('feedback', { ruleIds: [manual.id], tokens: 200, steps: 6, arm: 'control' })
  const withFeedback = call('panel', { range: 'all' })
  check('feedback updates triggered effect', withFeedback.ruleEffects[manual.id]?.triggeredTurns === 2 && withFeedback.ruleEffects[manual.id]?.triggeredAvg === 150, withFeedback.ruleEffects[manual.id])
  check('feedback splits A/B arms', withFeedback.ruleEffects[manual.id]?.treatmentTurns === 1 && withFeedback.ruleEffects[manual.id]?.controlTurns === 1 && withFeedback.ruleEffects[manual.id]?.abDeltaPct === -50, withFeedback.ruleEffects[manual.id])

  call('rules', { action: 'update', id: model.id, trusted: true })
  const trusted = call('injection', {}).injection
  check('reviewed rule is injected', trusted.enabled === 2 && trusted.untrusted === 0 && trusted.text.includes('模型规则'), trusted)

  const status = call('status', {})
  check('status counts rules', status.rules === 2 && status.enabledRules === 2, status)

  const deleted = call('deleteSession', { sessionId: 'session-cpp' })
  check('deleteSession removes records', deleted.removed === 1 && call('panel', { range: 'all' }).records === 0)

  console.log(`${checks}/${checks} core checks passed`)
} finally {
  rmSync(work, { recursive: true, force: true })
}
