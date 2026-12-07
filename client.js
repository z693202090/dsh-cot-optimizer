window.__ModuleLoader__.load({
  id: '@local/dsh-cot-optimizer',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useState } = React

    const NS = 'cotOptimizer'
    const PANEL_ID = 'cot-optimizer'
    const API = 'cot-optimizer/api'

    const zh = {
      panel: '思维链优化',
      title: '思维链优化',
      intro: '记录不同思维链路径的 token 消耗，归纳为可复用的执行规则。',
      records: '已记录轮次',
      sessions: '会话数',
      tokens: '累计 token',
      enabledRules: '启用规则',
      groups: '任务分组',
      signature: '任务签名',
      groupsHint: '任务签名 = preset + 提示关键词；同一签名的不同步数桶展示不同思维链路径的开销。',
      searchGroups: '搜索任务签名',
      comparableOnly: '只看可对比（≥2 个步数桶）',
      pathLegend: '括号内为轮次；★ 为组内最低 token 的路径。',
      bucketLe5: '≤5 步',
      bucket6_10: '6–10 步',
      bucket11_20: '11–20 步',
      bucketGt20: '>20 步',
      loadingData: '正在读取统计…',
      noGroupsFiltered: '没有匹配的任务组。',
      showMore: '显示更多（剩余 {count}）',
      backfillDetail: '回填：{status}；本次扫描 {scanned}、新增 {recorded}、失败 {failed}；累计记录 {records} 轮',
      backfillUnsupported: '当前组合没有会话持久化后端，无法回填。',
      clearRecords: '清空记录',
      clearConfirm: '确认清空',
      clearImpact: '清空后统计和启发式规则会被移除；手工与模型规则保留。',
      clearedRecords: '已清空记录与启发式规则。',
      saveNotice: '已保存（默认未启用）',
      injectionOrderHint: '注入顺序：手工 → 模型 → 启发式（依次追加，不是覆盖）。输入 /cot-rules（可带任务关键词）可以让模型根据统计总结规则。',
      models: '模型',
      origin: '来源',
      originAll: '全部来源',
      originMain: '主会话',
      originSubagent: '子代理',
      filterModel: '按模型筛选',
      recent: '最近轮次',
      recentHint: '用于核对统计来源；显示最近 80 轮中的前 20 条，任务提示仅前 80 字符。',
      time: '时间',
      result: '结果',
      injectionPreview: '注入预览',
      injectionChars: '当前注入 {chars} / {limit} 字符',
      injectionTruncated: '超出上限，末尾会被截断',
      noSamples: '没有可展示的样例。',
      injectionEmpty: '没有启用的规则，暂不注入。',
      ruleEffect: '启用后 {afterTurns} 轮平均 {afterAvg} token；启用前 {beforeTurns} 轮平均 {beforeAvg}（{delta}）',
      ruleTriggerEffect: '触发 {turns} 轮，触发轮均值 {avg} token（相对组均值 {delta}）',
      ruleAbEffect: 'A/B：处理 {treatmentTurns} 轮均值 {treatmentAvg}，对照 {controlTurns} 轮均值 {controlAvg}（{delta}）',
      ruleEffectNoData: '启用后还没有足够轮次用于对比',
      effectGlobal: '全局口径',
      effectGroup: '同任务口径',
      exportData: '导出 JSON',
      exported: '已导出数据文件',
      exportFailed: '导出失败',
      reasoningProxy: '推理字符是代理指标；reasoning token 以路由上报为准。',
      toolFailureRate: '工具失败率 {pct}%',
      scopeNote: '启用的规则会注入所有会话。',
      details: '详情',
      collapse: '收起',
      samples: '样例',
      sampleLine: '第 {turn} 轮 · {model} · {steps} 步 · {tokens} token · {prompt}',
      scopeLabel: '作用：{scope}',
      globalScope: '全局',
      overrideLabel: '覆盖同签名规则',
      overrideBadge: '覆盖',
      signatureOptional: '作用任务签名（可选，留空为全局）',
      rangeLabel: '时间范围',
      rangeAll: '全部时间',
      range7: '近 7 天',
      range30: '近 30 天',
      rangeSummary: '显示 {records} / 共 {totalRecords} 轮',
      summarize: '让模型总结',
      summarizeAuto: '自动（最近活跃）',
      summarizeTarget: '目标会话',
      summarizeNoSession: '没有正在运行的主会话；可复制 /cot-rules 手动发送',
      summarizeStarted: '已触发模型总结；规则默认关闭',
      summarizeFailed: '触发失败',
      helpTitle: '工具与命令',
      helpIntro: '模型也可以自己调用 cot_optimizer；以下动作与面板按钮等价。',
      helpBody: 'cot_optimizer { action: "status" }\n 记录数、规则数、回填状态、命令入口\n\ncot_optimizer { action: "stats", task?: "关键词" }\n 任务组与路径 token 统计\n\ncot_optimizer { action: "rules", text, title?, signature?, override? }\n 模型写规则（默认关闭、未审阅）\n\ncot_optimizer { action: "rules", ruleId, enabled }\n 启用/停用规则\n\ncot_optimizer { action: "refresh" }\n 重新生成启发式候选\n\ncot_optimizer { action: "backfill" }\n 后台回填已有会话\n\n/cot-rules [关键词]\n 让当前会话的模型总结规则',
      settings: '回填与隐私',
      autoBackfill: '装载时自动回填历史会话',
      autoBackfillHint: '默认关闭；关闭时需手动点「回填历史」。',
      promptChars: '保存任务提示长度',
      promptCharsHint: '0 = 不保存原文（仅保存签名）；只影响之后写入的记录。',
      triggerEnabled: '触发式优化（L1）',
      triggerHint: '默认关闭；开启后暂停常驻规则注入，仅当步数 >12、工具失败 ≥2、推理 >40k 字符或重复调用 ≥3 时，在下一步追加一条短提示，并附带最多 2 条匹配规则（冷却 6 步）。',
      hardGuardEnabled: '硬保护（L3，实验）',
      hardGuardHint: '默认关闭；开启后按历史步数自适应阈值（样本不足时用 20 步 / 4 次失败 / 5 次重复），达到上限时按下面的模式处理。',
      hardGuardMode: '硬保护模式',
      hardGuardWarn: '仅告警（不中断）',
      hardGuardCancel: '取消当前回合并重规划',
      experimentEnabled: 'A/B 评估（L1/L2，实验）',
      experimentHint: '默认关闭；开启后仅对 L1/L2 触发做 50/50 随机对照：一半照常提示，一半只记录不提示；L3 不参与。',
      untrustedBadge: '未审阅',
      markTrusted: '标记已审阅',
      untrustedInfo: '未审阅 {count} 条规则不会注入',
      deleteSession: '删除会话',
      confirmDeleteSession: '确认删除该会话记录？',
      sessionDeleted: '已删除该会话的 {count} 轮记录',
      settingsSaved: '设置已保存',
      diagnostics: '诊断',
      lastError: '最近错误',
      logPath: '日志文件',
      suppressedInfo: '覆盖生效：注入 {enabled} 条，抑制 {suppressed} 条',
      overrideHint: '勾选后，同签名的其他已启用规则不会注入；留空签名则覆盖全部其他规则。',
      turns: '轮',
      avgTokens: '平均 token',
      avgInput: '输入',
      avgOutput: '输出',
      avgCache: '缓存读',
      avgSteps: '平均步数',
      avgReasoning: '平均推理字符',
      bestPath: '路径对比',
      noGroups: '还没有记录。开始使用后会自动采集；也可以点“回填历史”。',
      rules: '元规则',
      rulesHint: '只有启用的规则会注入下一次请求；注入时按手工 → 模型 → 启发式排序（依次追加，不是覆盖）。',
      sourceManual: '手工',
      sourceModel: '模型',
      sourceHeuristic: '启发式',
      enable: '启用',
      disable: '停用',
      enabledBadge: '已启用',
      edit: '编辑',
      delete: '删除',
      save: '保存',
      cancel: '取消',
      confirmDelete: '确认删除',
      deleteConfirm: '确认删除？此操作不可撤销。',
      newRule: '新增手工规则',
      newRuleTitle: '标题',
      newRuleTitlePlaceholder: '可选，例如：先计划再批量修改',
      newRuleText: '规则内容',
      newRuleTextPlaceholder: '例如：涉及多文件的改动，先读 2–3 个关键文件并给出 5 步内计划，再开始编辑。',
      addRule: '保存规则',
      refreshRules: '生成启发式候选',
      modelRules: '让模型总结规则',
      modelRulesCopied: '已复制 /cot-rules，粘贴到对话发送即可（会消耗一次模型调用）',
      copyFailed: '复制失败，请在对话里手动输入 /cot-rules',
      refreshData: '刷新',
      backfill: '回填历史',
      backfillRunning: '正在回填…',
      backfillStatus: '回填：{status}，已扫描 {scanned}，新增 {recorded} 轮，失败 {failed}',
      statusIdle: '未开始',
      statusRunning: '进行中',
      statusDone: '完成',
      statusFailed: '失败',
      statusUnsupported: '后端不可用',
      createdRules: '已生成 {count} 条启发式候选规则（默认未启用）',
      removedRules: '移除 {count} 条不再生成的候选',
      startedBackfill: '已开始后台回填',
      deleted: '已删除规则',
      loadError: '无法读取统计数据。',
      retry: '重试',
      unauthorized: '页面会话已失效，请刷新页面后重试。',
      emptyRules: '还没有规则。可以生成启发式候选，或让模型用 cot_optimizer 工具总结，也可以在这里手工写。',
      footerNote: '统计保存指标，以及任务提示前 N 字符（默认 200，用于分组），不保存推理全文；自动回填默认关闭，可在「回填与隐私」开启。启用规则会作为系统提示上下文注入下一次请求，启用前请确认内容。',
      totalLabel: '合计',
      failed: '失败',
    }

    const en = {
      panel: 'CoT optimizer',
      title: 'CoT optimizer',
      intro: 'Record token usage along different chain-of-thought paths and turn it into reusable execution rules.',
      records: 'Recorded turns',
      sessions: 'Sessions',
      tokens: 'Total tokens',
      enabledRules: 'Enabled rules',
      groups: 'Task groups',
      signature: 'Task signature',
      groupsHint: 'Task signature = preset + prompt keywords; different step buckets of one signature show different CoT path costs.',
      searchGroups: 'Search task signatures',
      comparableOnly: 'Comparable only (≥2 step buckets)',
      pathLegend: 'Parentheses are turns; ★ marks the cheapest path in the group.',
      bucketLe5: '≤5 steps',
      bucket6_10: '6–10 steps',
      bucket11_20: '11–20 steps',
      bucketGt20: '>20 steps',
      loadingData: 'Loading statistics…',
      noGroupsFiltered: 'No matching task groups.',
      showMore: 'Show more ({count} left)',
      backfillDetail: 'Backfill: {status}; scanned {scanned}, added {recorded}, failed {failed}; {records} turns recorded',
      backfillUnsupported: 'This composition has no session persistence backend, so backfill is unavailable.',
      clearRecords: 'Clear records',
      clearConfirm: 'Confirm clear',
      clearImpact: 'Clearing removes the statistics and heuristic rules; manual and model rules are kept.',
      clearedRecords: 'Records and heuristic rules cleared.',
      saveNotice: 'Saved (disabled by default)',
      injectionOrderHint: 'Injection order: manual → model → heuristic (appended, not overridden). Type /cot-rules (optionally with a task keyword) to have the model summarize rules from the statistics.',
      models: 'Models',
      origin: 'Origin',
      originAll: 'All origins',
      originMain: 'Main session',
      originSubagent: 'Subagent',
      filterModel: 'Filter by model',
      recent: 'Recent turns',
      recentHint: 'For checking where the statistics come from; shows 20 of the latest 80 turns, prompts truncated to 80 characters.',
      time: 'Time',
      result: 'Outcome',
      injectionPreview: 'Injection preview',
      injectionChars: 'Injected text: {chars} / {limit} characters',
      injectionTruncated: 'Over the limit; the tail will be truncated',
      noSamples: 'No samples to show.',
      injectionEmpty: 'No enabled rules; nothing is injected.',
      ruleEffect: 'After enabling: {afterTurns} turns avg {afterAvg} tokens; before: {beforeTurns} turns avg {beforeAvg} ({delta})',
      ruleTriggerEffect: 'Triggered {turns} turns; triggered avg {avg} tokens (vs group avg {delta})',
      ruleAbEffect: 'A/B: treatment {treatmentTurns} turns avg {treatmentAvg}; control {controlTurns} turns avg {controlAvg} ({delta})',
      ruleEffectNoData: 'Not enough turns after enabling to compare yet',
      effectGlobal: 'global scope',
      effectGroup: 'same-task scope',
      exportData: 'Export JSON',
      exported: 'Data file exported',
      exportFailed: 'Export failed',
      reasoningProxy: 'Reasoning characters are a proxy; reasoning tokens come from the route when reported.',
      toolFailureRate: 'tool failure rate {pct}%',
      scopeNote: 'Enabled rules are injected into every session.',
      details: 'Details',
      collapse: 'Collapse',
      samples: 'Samples',
      sampleLine: 'Turn {turn} · {model} · {steps} steps · {tokens} tokens · {prompt}',
      scopeLabel: 'Scope: {scope}',
      globalScope: 'global',
      overrideLabel: 'Override same-signature rules',
      overrideBadge: 'override',
      signatureOptional: 'Task signature (optional; empty = global)',
      suppressedInfo: 'Override active: {enabled} injected, {suppressed} suppressed',
      overrideHint: 'When checked, other enabled rules with the same signature are not injected; an empty signature overrides all other rules.',
      rangeLabel: 'Time range',
      rangeAll: 'All time',
      range7: 'Last 7 days',
      range30: 'Last 30 days',
      rangeSummary: 'Showing {records} of {totalRecords} turns',
      summarize: 'Ask the model now',
      summarizeAuto: 'Auto (most recent)',
      summarizeTarget: 'Target session',
      summarizeNoSession: 'No live main session; copy /cot-rules and send it manually',
      summarizeStarted: 'Model summarization triggered; rules stay disabled',
      summarizeFailed: 'Trigger failed',
      helpTitle: 'Tools and commands',
      helpIntro: 'The model can call cot_optimizer itself; these actions match the panel controls.',
      helpBody: 'cot_optimizer { action: "status" }\n record count, rules, backfill, command entry\n\ncot_optimizer { action: "stats", task?: "keyword" }\n task groups and path token statistics\n\ncot_optimizer { action: "rules", text, title?, signature?, override? }\n write a model rule (disabled, unreviewed)\n\ncot_optimizer { action: "rules", ruleId, enabled }\n enable or disable a rule\n\ncot_optimizer { action: "refresh" }\n regenerate heuristic candidates\n\ncot_optimizer { action: "backfill" }\n scan stored sessions in the background\n\n/cot-rules [keyword]\n ask the current session model to summarize rules',
      settings: 'Backfill and privacy',
      autoBackfill: 'Backfill stored sessions on load',
      autoBackfillHint: 'Off by default; use the Backfill button manually.',
      promptChars: 'Stored prompt length',
      promptCharsHint: '0 stores no prompt text (signature only); applies to future records.',
      triggerEnabled: 'Triggered optimization (L1)',
      triggerHint: 'Off by default; when enabled, always-on rule injection is paused and one short hint plus up to 2 matching rules is added on the next step only for >12 steps, ≥2 tool failures, >40k reasoning chars, or ≥3 repeated calls (6-step cooldown).',
      hardGuardEnabled: 'Hard guard (L3, experimental)',
      hardGuardHint: 'Off by default; when enabled, thresholds adapt to historical step counts (fallback: 20 steps / 4 failures / 5 repeats). The mode below decides what happens at the cap.',
      hardGuardMode: 'Hard guard mode',
      hardGuardWarn: 'Warn only (no interrupt)',
      hardGuardCancel: 'Cancel turn and replan',
      experimentEnabled: 'A/B evaluation (L1/L2, experimental)',
      experimentHint: 'Off by default; when enabled, L1/L2 triggers are 50/50 randomized: half get the hint, half are recorded without a hint. L3 is excluded.',
      untrustedBadge: 'unreviewed',
      markTrusted: 'Mark reviewed',
      untrustedInfo: '{count} unreviewed rules are not injected',
      deleteSession: 'Delete session',
      confirmDeleteSession: 'Delete this session’s records?',
      sessionDeleted: 'Deleted {count} turns of this session',
      settingsSaved: 'Settings saved',
      diagnostics: 'Diagnostics',
      lastError: 'Last error',
      logPath: 'Log file',
      turns: 'turns',
      avgTokens: 'avg tokens',
      avgInput: 'input',
      avgOutput: 'output',
      avgCache: 'cache read',
      avgSteps: 'avg steps',
      avgReasoning: 'avg reasoning chars',
      bestPath: 'Path comparison',
      noGroups: 'No records yet. Turns are recorded as you work; you can also backfill stored sessions.',
      rules: 'Meta-rules',
      rulesHint: 'Only enabled rules are injected into the next request; injection orders manual → model → heuristic (appended, not overridden).',
      sourceManual: 'manual',
      sourceModel: 'model',
      sourceHeuristic: 'heuristic',
      enable: 'Enable',
      disable: 'Disable',
      enabledBadge: 'enabled',
      edit: 'Edit',
      delete: 'Delete',
      save: 'Save',
      cancel: 'Cancel',
      confirmDelete: 'Confirm delete',
      deleteConfirm: 'Delete this rule? This cannot be undone.',
      newRule: 'New manual rule',
      newRuleTitle: 'Title',
      newRuleTitlePlaceholder: 'Optional, e.g. Plan before batch edits',
      newRuleText: 'Rule text',
      newRuleTextPlaceholder: 'e.g. For multi-file edits, read 2–3 key files and write a ≤5-step plan before editing.',
      addRule: 'Save rule',
      refreshRules: 'Generate heuristic candidates',
      modelRules: 'Ask the model for rules',
      modelRulesCopied: 'Copied /cot-rules — paste it into the conversation to send (uses one model call)',
      copyFailed: 'Copy failed; type /cot-rules in the conversation',
      refreshData: 'Refresh',
      backfill: 'Backfill history',
      backfillRunning: 'Backfilling…',
      backfillStatus: 'Backfill: {status}, scanned {scanned}, added {recorded} turns, failed {failed}',
      statusIdle: 'not started',
      statusRunning: 'running',
      statusDone: 'done',
      statusFailed: 'failed',
      statusUnsupported: 'backend unavailable',
      createdRules: 'Generated {count} heuristic candidate rules (disabled by default)',
      removedRules: 'removed {count} candidates no longer generated',
      startedBackfill: 'Backfill started in the background',
      deleted: 'Rule deleted',
      loadError: 'Could not load the statistics.',
      retry: 'Retry',
      unauthorized: 'The page session expired. Reload the page and try again.',
      emptyRules: 'No rules yet. Generate heuristic candidates, ask the model to summarize with the cot_optimizer tool, or write one here.',
      footerNote: 'Statistics store metrics plus the first N characters of each task prompt (default 200, used for grouping), never the full reasoning. Automatic backfill is off by default; enable it under Backfill and privacy. Enabled rules are injected into the next request as system-prompt context; review them before enabling.',
      totalLabel: 'Total',
      failed: 'failed',
    }

    const CSS = `
.dsh-cot-page{display:flex;flex-direction:column;height:100%;min-height:0;width:100%;box-sizing:border-box;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);font-size:14px;line-height:1.6}
.dsh-cot-scroll{flex:1;min-height:0;overflow:auto;scrollbar-gutter:stable}
.dsh-cot-content{max-width:960px;margin:0 auto;padding:28px clamp(24px,4vw,48px) 56px}
.dsh-cot-head{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:16px;margin-bottom:8px}
.dsh-cot-title{margin:0;font-size:20px;line-height:28px;font-weight:500}
.dsh-cot-intro{margin:4px 0 0;font-size:13px;color:var(--dsw-alias-label-secondary)}
.dsh-cot-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;box-sizing:border-box;height:28px;padding:0 10px;border-radius:6px;border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-primary);font-size:13px;line-height:1;cursor:pointer;white-space:nowrap}
.dsh-cot-btn-xs{height:22px;padding:0 6px;font-size:11px;margin-top:4px}
.dsh-cot-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.dsh-cot-btn:disabled{opacity:.5;cursor:default}
.dsh-cot-btn:focus-visible{outline:2px solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));outline-offset:2px}
.dsh-cot-btn-primary{border-color:transparent;background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground)}
.dsh-cot-btn-primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover)}
.dsh-cot-btn-danger{color:var(--dsw-alias-state-error-primary)}
.dsh-cot-toolbar{display:flex;flex-wrap:wrap;gap:8px}
.dsh-cot-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:20px 0 0}
.dsh-cot-card{padding:12px 14px;border:1px solid var(--dsw-alias-settings-card-stroke);border-radius:10px;background:var(--dsw-alias-settings-card-fill)}
.dsh-cot-card-label{margin:0;font-size:11px;color:var(--dsw-alias-label-tertiary)}
.dsh-cot-card-value{margin:4px 0 0;font-size:20px;line-height:26px;font-weight:600}
.dsh-cot-section{margin-top:28px}
.dsh-cot-section-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-bottom:6px}
.dsh-cot-section-title{margin:0;font-size:14px;font-weight:600}
.dsh-cot-hint{margin:0 0 12px;font-size:12px;color:var(--dsw-alias-label-tertiary)}
.dsh-cot-notice{margin-top:14px;padding:10px 12px;border-radius:8px;font-size:13px;display:flex;align-items:flex-start;justify-content:space-between;gap:12px;overflow-wrap:anywhere}
.dsh-cot-notice-error{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}
.dsh-cot-notice-ok{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary)}
.dsh-cot-table-wrap{border:1px solid var(--dsw-alias-border-l2);border-radius:10px;overflow:auto}
.dsh-cot-filters{display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin-bottom:10px}
.dsh-cot-filters .dsh-cot-input{width:200px}
.dsh-cot-filters .dsh-cot-select{max-width:160px}
.dsh-cot-check{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--dsw-alias-label-secondary);cursor:pointer}
.dsh-cot-settings{display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin-top:14px;padding:10px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1)}
.dsh-cot-settings .dsh-cot-select{max-width:120px}
.dsh-cot-diagnostic{margin-top:14px;padding:10px 12px;border:1px solid var(--dsw-alias-state-warn-primary);border-radius:8px;background:var(--dsw-alias-bg-layer-1)}
.dsh-cot-diagnostic p{margin:4px 0 0;font-size:12px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.dsh-cot-caption{caption-side:top;text-align:left;font-size:11px;color:var(--dsw-alias-label-tertiary);padding:8px 10px}
.dsh-cot-table{width:100%;border-collapse:collapse;font-size:12px}
.dsh-cot-table th,.dsh-cot-table td{padding:8px 10px;text-align:left;vertical-align:top;border-bottom:1px solid var(--dsw-alias-border-l1);white-space:nowrap}
.dsh-cot-table th{font-weight:600;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-1);position:sticky;top:0}
.dsh-cot-table tr:last-child td{border-bottom:none}
.dsh-cot-signature{white-space:normal;max-width:240px;font-size:12px;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
.dsh-cot-buckets{white-space:normal;min-width:220px;color:var(--dsw-alias-label-secondary)}
.dsh-cot-bucket{display:flex;flex-direction:column;gap:2px;margin-bottom:4px}
.dsh-cot-bucket-label{font-size:11px}
.dsh-cot-bar-wrap{display:block;height:4px;border-radius:2px;background:var(--dsw-alias-bg-layer-2);overflow:hidden}
.dsh-cot-bar{display:block;height:100%;border-radius:2px;background:var(--dsw-alias-label-tertiary)}
.dsh-cot-bar-best{background:var(--dsw-alias-brand-primary)}
.dsh-cot-rules{display:flex;flex-direction:column;gap:10px;margin:0;padding:0;list-style:none}
.dsh-cot-rule{padding:12px 14px;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-1);display:flex;gap:12px;align-items:flex-start}
.dsh-cot-rule[data-enabled="true"]{border-color:var(--dsw-alias-border-l3);background:var(--dsw-alias-settings-card-fill)}
.dsh-cot-rule-main{flex:1;min-width:0}
.dsh-cot-rule-top{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
.dsh-cot-rule-title{font-weight:600;font-size:13px}
.dsh-cot-badge{display:inline-flex;align-items:center;height:18px;padding:0 6px;border-radius:5px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:11px;line-height:1}
.dsh-cot-badge-on{background:var(--dsw-alias-interactive-bg-hover-accent);color:var(--dsw-alias-brand-text)}
.dsh-cot-badge-warn{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-state-warn-primary)}
.dsh-cot-rule-text{margin:4px 0 0;font-size:13px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.dsh-cot-rule-actions{display:flex;flex-wrap:wrap;gap:6px;justify-content:flex-end}
.dsh-cot-form{margin-top:14px;padding:16px;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-1);display:flex;flex-direction:column;gap:10px}
.dsh-cot-label{font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary)}
.dsh-cot-input,.dsh-cot-textarea{box-sizing:border-box;padding:6px 8px;border-radius:6px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:13px;font-family:inherit}
.dsh-cot-select{box-sizing:border-box;height:30px;padding:0 8px;border-radius:6px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:13px;font-family:inherit}
.dsh-cot-select:focus-visible{outline:2px solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));outline-offset:2px}
.dsh-cot-sub{margin-top:2px;font-size:11px;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere;white-space:normal}
.dsh-cot-rule-effect{margin:4px 0 0;font-size:11px;color:var(--dsw-alias-state-success-primary);overflow-wrap:anywhere}
.dsh-cot-rule-scope{margin:2px 0 0;font-size:11px;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere}
.dsh-cot-samples{padding:8px 10px;border-radius:6px;background:var(--dsw-alias-bg-base)}
.dsh-cot-sample{margin-top:4px;font-size:11px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.dsh-cot-details{margin:6px 0 12px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.dsh-cot-details summary{cursor:pointer;color:var(--dsw-alias-label-secondary);font-size:12px}
.dsh-cot-pre{margin:8px 0 0;padding:10px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);max-height:240px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px}
.dsh-cot-textarea{min-height:64px;resize:vertical}
.dsh-cot-input:focus-visible,.dsh-cot-textarea:focus-visible{outline:2px solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));outline-offset:2px}
.dsh-cot-form-actions{display:flex;flex-wrap:wrap;gap:8px}
.dsh-cot-empty{padding:24px 16px;border:1px dashed var(--dsw-alias-border-l2);border-radius:10px;text-align:center;font-size:13px;color:var(--dsw-alias-label-secondary)}
.dsh-cot-footer{margin-top:32px;padding-top:14px;border-top:1px solid var(--dsw-alias-border-l1);font-size:11px;color:var(--dsw-alias-label-tertiary)}
.dsh-cot-footer p{margin:0 0 4px}
@media (max-width:720px){.dsh-cot-content{padding:20px 16px 40px}.dsh-cot-rule{flex-wrap:wrap}.dsh-cot-rule-actions{justify-content:flex-start;width:100%}}
`

    /* ------------------------------------------------------------ helpers */

    async function loadState(signal, range = 'all') {
      const response = await fetch(`${API}?range=${encodeURIComponent(range)}`, { credentials: 'same-origin', signal })
      if (response.status === 401 || response.status === 403) throw new Error('unauthorized')
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    }

    async function postAction(payload, range = 'all') {
      const response = await fetch(API, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...payload, range }),
      })
      const body = await response.json().catch(() => ({}))
      if (response.status === 401 || response.status === 403) throw new Error('unauthorized')
      if (!response.ok) throw new Error(typeof body.error === 'string' ? body.error : `HTTP ${response.status}`)
      return body
    }

    function format(template, values) {
      return template.replace(/\{(\w+)\}/g, (match, key) => (values[key] === undefined ? match : String(values[key])))
    }

    function number(value) {
      return typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString() : '0'
    }

    function bucketLabel(t, id) {
      if (id === 'le5') return t('bucketLe5')
      if (id === '6-10') return t('bucket6_10')
      if (id === '11-20') return t('bucket11_20')
      return t('bucketGt20')
    }

    function sourceLabel(t, source) {
      if (source === 'manual') return t('sourceManual')
      if (source === 'model') return t('sourceModel')
      return t('sourceHeuristic')
    }

    function statusLabel(t, status) {
      if (status === 'running') return t('statusRunning')
      if (status === 'done') return t('statusDone')
      if (status === 'failed') return t('statusFailed')
      if (status === 'unsupported') return t('statusUnsupported')
      return t('statusIdle')
    }

    /* --------------------------------------------------------------- icon */

    function PanelIcon({ size }) {
      const edge = typeof size === 'number' && Number.isFinite(size) ? size : 18
      return h('svg', {
        width: edge,
        height: edge,
        viewBox: '0 0 18 18',
        fill: 'none',
        'aria-hidden': 'true',
        focusable: 'false',
      },
        h('path', { d: 'M4 14V9', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }),
        h('path', { d: 'M9 14V5', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }),
        h('path', { d: 'M14 14v-3', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }),
        h('circle', { cx: 4, cy: 7.4, r: 1.3, fill: 'currentColor' }),
        h('circle', { cx: 9, cy: 3.4, r: 1.3, fill: 'currentColor' }),
        h('circle', { cx: 14, cy: 9.4, r: 1.3, fill: 'currentColor' }),
      )
    }

    /* -------------------------------------------------------------- pieces */

    function RuleRow({ t, rule, effect, busy, confirming, onToggle, onTrust, onEdit, onDelete, onConfirm, onCancelConfirm }) {
      const canEdit = rule.source !== 'heuristic'
      const label = `${sourceLabel(t, rule.source)} ${rule.title}`
      const delta = effect?.deltaPct === null || effect?.deltaPct === undefined
        ? '—'
        : `${effect.deltaPct > 0 ? '+' : ''}${effect.deltaPct}%`
      const effectLine = effect === undefined
        ? null
        : effect.afterTurns === 0 || effect.afterAvg === null
          ? (rule.enabled ? t('ruleEffectNoData') : null)
          : `${format(t('ruleEffect'), {
            afterTurns: effect.afterTurns,
            afterAvg: number(effect.afterAvg),
            beforeTurns: effect.beforeTurns,
            beforeAvg: effect.beforeAvg === null ? '—' : number(effect.beforeAvg),
            delta,
          })}（${effect.scope === 'group' ? t('effectGroup') : t('effectGlobal')}）`
      const triggerLine = effect?.triggeredTurns > 0 && effect.triggeredAvg !== null
        ? format(t('ruleTriggerEffect'), {
            turns: effect.triggeredTurns,
            avg: number(effect.triggeredAvg),
            delta: effect.triggeredDeltaPct === null || effect.triggeredDeltaPct === undefined
              ? '—'
              : `${effect.triggeredDeltaPct > 0 ? '+' : ''}${effect.triggeredDeltaPct}%`,
          })
        : null
      const abLine = effect?.treatmentTurns > 0 && effect?.controlTurns > 0
        ? format(t('ruleAbEffect'), {
            treatmentTurns: effect.treatmentTurns,
            treatmentAvg: number(effect.treatmentAvg),
            controlTurns: effect.controlTurns,
            controlAvg: number(effect.controlAvg),
            delta: effect.abDeltaPct === null || effect.abDeltaPct === undefined
              ? '—'
              : `${effect.abDeltaPct > 0 ? '+' : ''}${effect.abDeltaPct}%`,
          })
        : null
      return h('li', { className: 'dsh-cot-rule', 'data-enabled': rule.enabled ? 'true' : 'false' },
        h('div', { className: 'dsh-cot-rule-main' },
          h('div', { className: 'dsh-cot-rule-top' },
            h('span', { className: 'dsh-cot-rule-title' }, rule.title),
            h('span', { className: `dsh-cot-badge ${rule.enabled ? 'dsh-cot-badge-on' : ''}` }, sourceLabel(t, rule.source)),
            rule.trusted !== true ? h('span', { className: 'dsh-cot-badge dsh-cot-badge-warn' }, t('untrustedBadge')) : null,
            rule.override ? h('span', { className: 'dsh-cot-badge' }, t('overrideBadge')) : null,
            rule.enabled ? h('span', { className: 'dsh-cot-badge dsh-cot-badge-on' }, t('enabledBadge')) : null,
          ),
          h('p', { className: 'dsh-cot-rule-text' }, rule.text),
          h('p', { className: 'dsh-cot-rule-scope' }, format(t('scopeLabel'), { scope: rule.signature === '' ? t('globalScope') : rule.signature })),
          effectLine === null ? null : h('p', { className: 'dsh-cot-rule-effect' }, effectLine),
          triggerLine === null ? null : h('p', { className: 'dsh-cot-rule-effect' }, triggerLine),
          abLine === null ? null : h('p', { className: 'dsh-cot-rule-effect' }, abLine),
          confirming
            ? h('p', { className: 'dsh-cot-rule-text', role: 'alert' }, t('deleteConfirm'))
            : null,
        ),
        h('div', { className: 'dsh-cot-rule-actions' },
          h('button', {
            className: 'dsh-cot-btn',
            type: 'button',
            disabled: busy,
            'aria-label': `${rule.enabled ? t('disable') : t('enable')}: ${label}`,
            onClick: onToggle,
          }, rule.enabled ? t('disable') : t('enable')),
          rule.trusted !== true
            ? h('button', {
              className: 'dsh-cot-btn',
              type: 'button',
              disabled: busy,
              'aria-label': `${t('markTrusted')}: ${label}`,
              onClick: onTrust,
            }, t('markTrusted'))
            : null,
          canEdit
            ? h('button', { className: 'dsh-cot-btn', type: 'button', disabled: busy, 'aria-label': `${t('edit')}: ${label}`, onClick: onEdit }, t('edit'))
            : null,
          confirming
            ? h('button', { className: 'dsh-cot-btn dsh-cot-btn-danger', type: 'button', disabled: busy, onClick: onConfirm }, t('confirmDelete'))
            : h('button', { className: 'dsh-cot-btn dsh-cot-btn-danger', type: 'button', disabled: busy, 'aria-label': `${t('delete')}: ${label}`, onClick: onDelete }, t('delete')),
          confirming ? h('button', { className: 'dsh-cot-btn', type: 'button', disabled: busy, onClick: onCancelConfirm }, t('cancel')) : null,
        ),
      )
    }

    /* ---------------------------------------------------------------- page */

    function Page({ t, usePanelInfo }) {
      const [data, setData] = useState(null)
      const [loading, setLoading] = useState(true)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(null)
      const [notice, setNotice] = useState(null)
      const [editing, setEditing] = useState(null)
      const [draft, setDraft] = useState({ title: '', text: '', signature: '', override: false })
      const [query, setQuery] = useState('')
      const [modelFilter, setModelFilter] = useState('')
      const [originFilter, setOriginFilter] = useState('all')
      const [range, setRange] = useState('all')
      const [targetSession, setTargetSession] = useState('')
      const [expandedGroup, setExpandedGroup] = useState(null)
      const [comparableOnly, setComparableOnly] = useState(false)
      const [limit, setLimit] = useState(20)
      const [confirmDelete, setConfirmDelete] = useState(null)
      const [confirmClear, setConfirmClear] = useState(false)
      const [confirmSession, setConfirmSession] = useState(null)
      const activePanelId = usePanelInfo(info => info.activePanelId)

      const applyPayload = useCallback(payload => {
        setData(payload)
        setError(null)
        setLoading(false)
      }, [])

      const refresh = useCallback(async signal => {
        setLoading(true)
        try {
          applyPayload(await loadState(signal, range))
        } catch (failure) {
          if (failure.name === 'AbortError') return
          setError(failure.message === 'unauthorized' ? { unauthorized: true } : { message: failure.message })
          setLoading(false)
        }
      }, [applyPayload, range])

      const post = useCallback(payload => postAction(payload, range), [range])

      useEffect(() => {
        if (activePanelId !== PANEL_ID) return undefined
        const controller = new AbortController()
        void refresh(controller.signal)
        return () => controller.abort()
      }, [activePanelId, refresh, range])

      useEffect(() => {
        if (notice === null || notice.kind !== 'ok') return undefined
        const timer = setTimeout(() => setNotice(null), 6000)
        return () => clearTimeout(timer)
      }, [notice])

      useEffect(() => {
        if (activePanelId !== PANEL_ID) return undefined
        const onFocus = () => void refresh()
        window.addEventListener('focus', onFocus)
        return () => window.removeEventListener('focus', onFocus)
      }, [activePanelId, refresh])

      const running = data?.backfill?.running === true
      useEffect(() => {
        if (!running) return undefined
        const timer = setInterval(() => void refresh(), 3000)
        return () => clearInterval(timer)
      }, [running, refresh])

      const run = useCallback(async operation => {
        setBusy(true)
        setNotice(null)
        try {
          await operation()
        } catch (failure) {
          const reason = failure.message === 'unauthorized' ? t('unauthorized') : failure.message
          setNotice({ kind: 'error', text: reason })
        } finally {
          setBusy(false)
        }
      }, [t])

      const groups = data?.groups ?? []
      const diagnostics = data?.diagnostics
      const rules = data?.rules ?? []
      const liveSessions = data?.liveSessions ?? []
      const enabledCount = rules.filter(rule => rule.enabled).length
      const totals = data?.totals
      const hasData = data !== null
      const errorText = error === null
        ? null
        : error.unauthorized === true ? t('unauthorized') : `${t('loadError')} ${error.message ?? ''}`
      const visibleGroups = useMemo(() => {
        const needle = query.trim().toLowerCase()
        const modelNeedle = modelFilter.trim().toLowerCase()
        return groups.filter(group => {
          if (comparableOnly && group.buckets.length < 2) return false
          if (needle !== '' && !group.signature.toLowerCase().includes(needle)) return false
          if (modelNeedle !== '' && !(group.models ?? []).some(model => model.toLowerCase().includes(modelNeedle))) return false
          if (originFilter !== 'all' && (group.origins?.[originFilter] ?? 0) === 0) return false
          return true
        })
      }, [groups, comparableOnly, query, modelFilter, originFilter])

      const visibleRecent = useMemo(() => {
        const needle = query.trim().toLowerCase()
        const modelNeedle = modelFilter.trim().toLowerCase()
        return (data?.recent ?? []).filter(record => {
          if (needle !== '' && !record.signature.toLowerCase().includes(needle)) return false
          if (modelNeedle !== '' && !`${record.provider}/${record.model}`.toLowerCase().includes(modelNeedle)) return false
          if (originFilter !== 'all' && record.origin !== originFilter) return false
          return true
        }).slice(0, 20)
      }, [data, query, modelFilter, originFilter])

      const refreshHeuristics = () => run(async () => {
        const payload = await post({ action: 'refreshHeuristics' })
        applyPayload(payload)
        const removed = payload.removed ?? 0
        setNotice({
          kind: 'ok',
          text: removed > 0
            ? `${format(t('createdRules'), { count: payload.created ?? 0 })}；${format(t('removedRules'), { count: removed })}`
            : format(t('createdRules'), { count: payload.created ?? 0 }),
        })
      })

      const startBackfill = () => run(async () => {
        if (data?.capabilities?.backfill === false) {
          setNotice({ kind: 'error', text: t('backfillUnsupported') })
          return
        }
        const payload = await post({ action: 'backfill' })
        applyPayload(payload)
        setNotice({ kind: 'ok', text: t('startedBackfill') })
      })

      const clearRecords = () => run(async () => {
        const payload = await post({ action: 'clearRecords' })
        applyPayload(payload)
        setConfirmClear(false)
        setNotice({ kind: 'ok', text: t('clearedRecords') })
      })

      const toggleRule = rule => run(async () => {
        const next = !rule.enabled
        applyPayload(await post({
          action: 'updateRule',
          id: rule.id,
          enabled: next,
          ...(next ? { trusted: true } : {}),
        }))
      })

      const markTrusted = rule => run(async () => {
        applyPayload(await post({ action: 'updateRule', id: rule.id, trusted: true }))
      })

      const updateSettings = values => run(async () => {
        applyPayload(await post({ action: 'updateSettings', ...values }))
        setNotice({ kind: 'ok', text: t('settingsSaved') })
      })

      const deleteSession = sessionId => run(async () => {
        const payload = await post({ action: 'deleteSession', sessionId })
        applyPayload(payload)
        setConfirmSession(null)
        setNotice({ kind: 'ok', text: format(t('sessionDeleted'), { count: payload.deletedSession?.removed ?? 0 }) })
      })

      const deleteRule = rule => run(async () => {
        applyPayload(await post({ action: 'deleteRule', id: rule.id }))
        if (editing !== null && editing === rule.id) setEditing(null)
        setConfirmDelete(null)
        setNotice({ kind: 'ok', text: t('deleted') })
      })

      const startEdit = rule => {
        setEditing(rule.id)
        setDraft({ title: rule.title, text: rule.text, signature: rule.signature ?? '', override: rule.override === true })
      }

      const saveRule = () => run(async () => {
        const body = {
          title: draft.title,
          text: draft.text,
          signature: draft.signature.trim(),
          override: draft.override === true,
        }
        if (editing === 'new') {
          if (draft.text.trim() === '') return
          applyPayload(await post({ action: 'createRule', ...body }))
        } else if (editing !== null) {
          applyPayload(await post({ action: 'updateRule', id: editing, ...body }))
        }
        setEditing(null)
        setDraft({ title: '', text: '', signature: '', override: false })
        setNotice({ kind: 'ok', text: t('saveNotice') })
      })

      const copyModelCommand = () => {
        const line = '/cot-rules'
        const clipboard = typeof navigator === 'object' ? navigator.clipboard : undefined
        if (clipboard === undefined || typeof clipboard.writeText !== 'function') {
          setNotice({ kind: 'error', text: t('copyFailed') })
          return
        }
        void clipboard.writeText(line)
          .then(() => setNotice({ kind: 'ok', text: t('modelRulesCopied') }))
          .catch(() => setNotice({ kind: 'error', text: t('copyFailed') }))
      }

      const exportData = () => run(async () => {
        const payload = await post({ action: 'export' })
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
        const url = URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.href = url
        link.download = `cot-optimizer-${new Date().toISOString().slice(0, 10)}.json`
        document.body.appendChild(link)
        link.click()
        link.remove()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
        setNotice({ kind: 'ok', text: t('exported') })
      })

      const summarizeNow = () => run(async () => {
        const payload = await post({
          action: 'summarize',
          sessionId: targetSession === '' ? undefined : targetSession,
          keyword: query.trim(),
        })
        applyPayload(payload)
        setNotice({ kind: 'ok', text: payload.summarize?.text ?? t('summarizeStarted') })
      })

      return h('section', {
        className: 'dsh-cot-page',
        'aria-label': t('title'),
        'aria-busy': loading || busy,
      },
        h('style', null, CSS),
        h('div', { className: 'dsh-cot-scroll' },
          h('div', { className: 'dsh-cot-content' },
            h('div', { className: 'dsh-cot-head' },
              h('div', null,
                h('h1', { className: 'dsh-cot-title' }, t('title')),
                h('p', { className: 'dsh-cot-intro' }, t('intro')),
              ),
              h('div', { className: 'dsh-cot-toolbar' },
                h('button', { className: 'dsh-cot-btn', type: 'button', disabled: busy, onClick: () => void refresh() }, t('refreshData')),
                h('button', { className: 'dsh-cot-btn', type: 'button', disabled: busy || running || data?.capabilities?.backfill === false, onClick: startBackfill },
                  running ? t('backfillRunning') : t('backfill')),
                h('button', { className: 'dsh-cot-btn dsh-cot-btn-primary', type: 'button', disabled: busy || !hasData, onClick: refreshHeuristics }, t('refreshRules')),
                h('button', { className: 'dsh-cot-btn', type: 'button', disabled: busy || !hasData, onClick: copyModelCommand }, t('modelRules')),
                h('button', { className: 'dsh-cot-btn', type: 'button', disabled: busy || !hasData, onClick: exportData }, t('exportData')),
                confirmClear
                  ? h('button', { className: 'dsh-cot-btn dsh-cot-btn-danger', type: 'button', disabled: busy, onClick: clearRecords }, t('clearConfirm'))
                  : h('button', { className: 'dsh-cot-btn dsh-cot-btn-danger', type: 'button', disabled: busy || !hasData, onClick: () => setConfirmClear(true) }, t('clearRecords')),
              ),
            ),

            errorText === null ? null : h('div', { className: 'dsh-cot-notice dsh-cot-notice-error', role: 'alert' },
              h('span', null, errorText),
              error.unauthorized === true ? null : h('button', { className: 'dsh-cot-btn', type: 'button', onClick: () => void refresh() }, t('retry')),
            ),

            notice === null ? null : h('div', {
              className: `dsh-cot-notice dsh-cot-notice-${notice.kind === 'error' ? 'error' : 'ok'}`,
              role: notice.kind === 'error' ? 'alert' : 'status',
            }, h('span', null, notice.text)),

            confirmClear
              ? h('div', { className: 'dsh-cot-notice dsh-cot-notice-error', role: 'alert' },
                h('span', null, t('clearImpact')),
                h('button', { className: 'dsh-cot-btn', type: 'button', disabled: busy, onClick: () => setConfirmClear(false) }, t('cancel')))
              : null,

            h('p', { className: 'dsh-cot-hint', role: 'status' },
              data?.capabilities?.backfill === false
                ? t('backfillUnsupported')
                : `${format(t('backfillDetail'), {
                  status: statusLabel(t, data?.backfill?.status ?? 'idle'),
                  scanned: data?.backfill?.scanned ?? 0,
                  recorded: data?.backfill?.recorded ?? 0,
                  failed: data?.backfill?.failed ?? 0,
                  records: data?.totalRecords ?? 0,
                })}${data?.backfill?.finishedAt ? ` · ${new Date(data.backfill.finishedAt).toLocaleString()}` : ''}`),

            h('div', { className: 'dsh-cot-settings' },
              h('span', { className: 'dsh-cot-label' }, t('settings')),
              h('label', { className: 'dsh-cot-check' },
                h('input', {
                  type: 'checkbox',
                  checked: data?.settings?.autoBackfill === true,
                  disabled: busy || !hasData,
                  onChange: event => void updateSettings({ autoBackfill: event.target.checked }),
                }),
                h('span', null, t('autoBackfill')),
              ),
              h('span', { className: 'dsh-cot-hint' }, t('autoBackfillHint')),
              h('label', { className: 'dsh-cot-label', htmlFor: 'dsh-cot-prompt-chars' }, t('promptChars')),
              h('select', {
                id: 'dsh-cot-prompt-chars',
                className: 'dsh-cot-select',
                value: String(data?.settings?.promptChars ?? 200),
                disabled: busy || !hasData,
                onChange: event => void updateSettings({ promptChars: Number(event.target.value) }),
              },
                [0, 40, 80, 120, 200].map(value => h('option', { key: value, value: String(value) }, String(value))),
              ),
              h('span', { className: 'dsh-cot-hint' }, t('promptCharsHint')),
              h('label', { className: 'dsh-cot-check' },
                h('input', {
                  type: 'checkbox',
                  checked: data?.settings?.triggerEnabled === true,
                  disabled: busy || !hasData,
                  onChange: event => void updateSettings({ triggerEnabled: event.target.checked }),
                }),
                h('span', null, t('triggerEnabled')),
              ),
              h('span', { className: 'dsh-cot-hint' }, t('triggerHint')),
              h('label', { className: 'dsh-cot-check' },
                h('input', {
                  type: 'checkbox',
                  checked: data?.settings?.hardGuardEnabled === true,
                  disabled: busy || !hasData,
                  onChange: event => void updateSettings({ hardGuardEnabled: event.target.checked }),
                }),
                h('span', null, t('hardGuardEnabled')),
              ),
              h('span', { className: 'dsh-cot-hint' }, t('hardGuardHint')),
              h('label', { className: 'dsh-cot-check' },
                h('input', {
                  type: 'checkbox',
                  checked: data?.settings?.experimentEnabled === true,
                  disabled: busy || !hasData,
                  onChange: event => void updateSettings({ experimentEnabled: event.target.checked }),
                }),
                h('span', null, t('experimentEnabled')),
              ),
              h('span', { className: 'dsh-cot-hint' }, t('experimentHint')),
              h('label', { className: 'dsh-cot-check' },
                h('span', null, t('hardGuardMode')),
                h('select', {
                  value: data?.settings?.hardGuardMode ?? 'warn',
                  disabled: busy || !hasData,
                  onChange: event => void updateSettings({ hardGuardMode: event.target.value }),
                },
                h('option', { value: 'warn' }, t('hardGuardWarn')),
                h('option', { value: 'cancel' }, t('hardGuardCancel')),
                ),
              ),
            ),

            diagnostics?.lastError
              ? h('div', { className: 'dsh-cot-diagnostic', role: 'status' },
                h('strong', null, t('lastError')),
                h('p', null, diagnostics.lastError.message ?? diagnostics.lastError.event ?? '—'),
                diagnostics.logPath ? h('p', null, `${t('logPath')}: ${diagnostics.logPath}`) : null,
              )
              : null,

            h('div', { className: 'dsh-cot-cards' },
              h('div', { className: 'dsh-cot-card' }, h('p', { className: 'dsh-cot-card-label' }, t('records')), h('p', { className: 'dsh-cot-card-value' }, hasData ? number(data.records) : '—')),
              h('div', { className: 'dsh-cot-card' }, h('p', { className: 'dsh-cot-card-label' }, t('sessions')), h('p', { className: 'dsh-cot-card-value' }, hasData ? number(data.sessions) : '—')),
              h('div', { className: 'dsh-cot-card' }, h('p', { className: 'dsh-cot-card-label' }, t('tokens')), h('p', { className: 'dsh-cot-card-value' }, hasData ? number(totals?.tokens ?? 0) : '—')),
              h('div', { className: 'dsh-cot-card' }, h('p', { className: 'dsh-cot-card-label' }, t('enabledRules')), h('p', { className: 'dsh-cot-card-value' }, hasData ? `${enabledCount} / ${rules.length}` : '—')),
            ),

            hasData ? h('div', { className: 'dsh-cot-section' },
              h('h2', { className: 'dsh-cot-section-title' }, t('groups')),
              h('p', { className: 'dsh-cot-hint' }, t('groupsHint')),
              h('div', { className: 'dsh-cot-filters' },
                h('input', {
                  className: 'dsh-cot-input',
                  value: query,
                  placeholder: t('searchGroups'),
                  'aria-label': t('searchGroups'),
                  onChange: event => setQuery(event.target.value),
                }),
                h('input', {
                  className: 'dsh-cot-input',
                  value: modelFilter,
                  placeholder: t('filterModel'),
                  'aria-label': t('filterModel'),
                  onChange: event => setModelFilter(event.target.value),
                }),
                h('select', {
                  className: 'dsh-cot-select',
                  value: originFilter,
                  'aria-label': t('origin'),
                  onChange: event => setOriginFilter(event.target.value),
                },
                  h('option', { value: 'all' }, t('originAll')),
                  h('option', { value: 'main' }, t('originMain')),
                  h('option', { value: 'subagent' }, t('originSubagent')),
                ),
                h('select', {
                  className: 'dsh-cot-select',
                  value: range,
                  'aria-label': t('rangeLabel'),
                  onChange: event => setRange(event.target.value),
                },
                  h('option', { value: 'all' }, t('rangeAll')),
                  h('option', { value: '7d' }, t('range7')),
                  h('option', { value: '30d' }, t('range30')),
                ),
                h('span', { className: 'dsh-cot-hint' }, format(t('rangeSummary'), {
                  records: data?.records ?? 0,
                  totalRecords: data?.totalRecords ?? 0,
                })),
                h('label', { className: 'dsh-cot-check' },
                  h('input', {
                    type: 'checkbox',
                    checked: comparableOnly,
                    onChange: event => setComparableOnly(event.target.checked),
                  }),
                  h('span', null, t('comparableOnly')),
                ),
                h('span', { className: 'dsh-cot-hint' }, t('pathLegend')),
              ),
              loading && !hasData
                ? h('p', { className: 'dsh-cot-hint', role: 'status' }, t('loadingData'))
                : groups.length === 0
                  ? h('div', { className: 'dsh-cot-empty' }, t('noGroups'))
                  : visibleGroups.length === 0
                    ? h('div', { className: 'dsh-cot-empty' }, t('noGroupsFiltered'))
                    : h('div', null,
                      h('div', { className: 'dsh-cot-table-wrap', tabIndex: 0, role: 'region', 'aria-label': t('groups') },
                        h('table', { className: 'dsh-cot-table' },
                          h('caption', { className: 'dsh-cot-caption' }, t('groupsHint')),
                          h('thead', null, h('tr', null,
                            h('th', { scope: 'col' }, t('signature')),
                            h('th', { scope: 'col' }, t('turns')),
                            h('th', { scope: 'col' }, t('bestPath')),
                            h('th', { scope: 'col' }, t('avgTokens')),
                            h('th', { scope: 'col' }, t('avgInput')),
                            h('th', { scope: 'col' }, t('avgOutput')),
                            h('th', { scope: 'col' }, t('avgSteps')),
                            h('th', { scope: 'col' }, t('avgReasoning')),
                          )),
                          h('tbody', null, visibleGroups.slice(0, limit).map(group => h(React.Fragment, { key: group.signature },
                            h('tr', null,
                              h('td', { className: 'dsh-cot-signature' },
                                h('div', null, group.signature),
                                (group.models ?? []).length === 0 ? null : h('div', { className: 'dsh-cot-sub' }, `${t('models')}: ${group.models.join(' · ')}`),
                                h('div', { className: 'dsh-cot-sub' }, `${t('originMain')} ${group.origins?.main ?? 0} · ${t('originSubagent')} ${group.origins?.subagent ?? 0} · ${format(t('toolFailureRate'), { pct: Math.round((group.failureRate ?? 0) * 100) })}`),
                                h('button', {
                                  className: 'dsh-cot-btn dsh-cot-btn-xs',
                                  type: 'button',
                                  'aria-expanded': expandedGroup === group.signature,
                                  onClick: () => setExpandedGroup(expandedGroup === group.signature ? null : group.signature),
                                }, expandedGroup === group.signature ? t('collapse') : t('details')),
                              ),
                              h('td', null, number(group.turns)),
                              h('td', { className: 'dsh-cot-buckets' },
                                group.buckets.length === 0
                                  ? '—'
                                  : group.buckets.map((bucket, index) => {
                                    const max = Math.max(...group.buckets.map(item => item.avgTokens), 1)
                                    const width = Math.max(8, Math.round(bucket.avgTokens / max * 100))
                                    return h('div', { key: bucket.id, className: 'dsh-cot-bucket' },
                                      h('span', { className: 'dsh-cot-bucket-label' }, `${bucketLabel(t, bucket.id)} ${number(bucket.avgTokens)}（${bucket.turns}）${index === 0 ? ' ★' : ''}`),
                                      h('span', { className: 'dsh-cot-bar-wrap', 'aria-hidden': 'true' },
                                        h('span', {
                                          className: `dsh-cot-bar${index === 0 ? ' dsh-cot-bar-best' : ''}`,
                                          style: { width: `${width}%` },
                                        }),
                                      ),
                                    )
                                  })),
                              h('td', null, number(group.avgTokens)),
                              h('td', null, number(group.avgInput)),
                              h('td', null, number(group.avgOutput)),
                              h('td', null, String(group.avgSteps)),
                              h('td', null, number(group.avgReasoningChars)),
                            ),
                            expandedGroup === group.signature
                              ? h('tr', null,
                                h('td', { colSpan: 8 },
                                  h('div', { className: 'dsh-cot-samples' },
                                    h('div', { className: 'dsh-cot-label' }, t('samples')),
                                    (group.samples ?? []).length === 0
                                      ? h('span', { className: 'dsh-cot-hint' }, t('noSamples'))
                                      : group.samples.map(sample => h('div', { key: sample.id, className: 'dsh-cot-sample' },
                                        format(t('sampleLine'), {
                                          turn: sample.turn,
                                          model: sample.model === '' ? '—' : sample.model,
                                          steps: sample.steps,
                                          tokens: number(sample.tokens),
                                          prompt: sample.prompt,
                                        }))),
                                  ),
                                ),
                              )
                              : null,
                          ))),
                        ),
                      ),
                      visibleGroups.length > limit
                        ? h('button', {
                          className: 'dsh-cot-btn',
                          type: 'button',
                          style: { marginTop: '10px' },
                          onClick: () => setLimit(limit + 20),
                        }, format(t('showMore'), { count: visibleGroups.length - limit }))
                        : null,
                    ),
            ) : null,

            hasData && visibleRecent.length > 0 ? h('div', { className: 'dsh-cot-section' },
              h('h2', { className: 'dsh-cot-section-title' }, t('recent')),
              h('p', { className: 'dsh-cot-hint' }, t('recentHint')),
              h('div', { className: 'dsh-cot-table-wrap', tabIndex: 0, role: 'region', 'aria-label': t('recent') },
                h('table', { className: 'dsh-cot-table' },
                  h('thead', null, h('tr', null,
                    h('th', { scope: 'col' }, t('time')),
                    h('th', { scope: 'col' }, t('signature')),
                    h('th', { scope: 'col' }, t('models')),
                    h('th', { scope: 'col' }, t('origin')),
                    h('th', { scope: 'col' }, t('avgSteps')),
                    h('th', { scope: 'col' }, t('avgTokens')),
                    h('th', { scope: 'col' }, t('result')),
                    h('th', { scope: 'col' }, t('deleteSession')),
                  )),
                  h('tbody', null, visibleRecent.map(record => h('tr', { key: record.id },
                    h('td', null, new Date(record.endedAt).toLocaleString()),
                    h('td', { className: 'dsh-cot-signature' }, record.signature, h('div', { className: 'dsh-cot-sub' }, record.prompt)),
                    h('td', null, `${record.provider}/${record.model}`.replace(/^\/$/, '—')),
                    h('td', null, record.origin === 'subagent' ? t('originSubagent') : t('originMain')),
                    h('td', null, String(record.steps)),
                    h('td', null, number(record.totalTokens)),
                    h('td', null, record.outcome),
                    h('td', null, confirmSession === record.sessionId
                      ? h('div', { className: 'dsh-cot-form-actions' },
                        h('button', { className: 'dsh-cot-btn dsh-cot-btn-danger', type: 'button', disabled: busy, onClick: () => void deleteSession(record.sessionId) }, t('confirmDeleteSession')),
                        h('button', { className: 'dsh-cot-btn', type: 'button', disabled: busy, onClick: () => setConfirmSession(null) }, t('cancel')),
                      )
                      : h('button', {
                        className: 'dsh-cot-btn dsh-cot-btn-danger',
                        type: 'button',
                        disabled: busy,
                        onClick: () => setConfirmSession(record.sessionId),
                      }, t('deleteSession'))),
                  ))),
                ),
              ),
            ) : null,

            hasData ? h('div', { className: 'dsh-cot-section' },
              h('h2', { className: 'dsh-cot-section-title' }, t('rules')),
              h('p', { className: 'dsh-cot-hint' }, t('rulesHint')),
              h('p', { className: 'dsh-cot-hint' }, t('injectionOrderHint')),
              h('div', { className: 'dsh-cot-filters' },
                h('select', {
                  className: 'dsh-cot-select',
                  value: targetSession,
                  'aria-label': t('summarizeTarget'),
                  onChange: event => setTargetSession(event.target.value),
                },
                  h('option', { value: '' }, t('summarizeAuto')),
                  liveSessions.map(session => h('option', { key: session.id, value: session.id }, `${session.label}（${session.status === 'running' ? t('statusRunning') : t('statusIdle')}）`)),
                ),
                h('button', {
                  className: 'dsh-cot-btn dsh-cot-btn-primary',
                  type: 'button',
                  disabled: busy || liveSessions.length === 0,
                  onClick: summarizeNow,
                }, t('summarize')),
                liveSessions.length === 0 ? h('span', { className: 'dsh-cot-hint' }, t('summarizeNoSession')) : null,
              ),
              h('details', { className: 'dsh-cot-details' },
                h('summary', null, `${t('injectionPreview')} · ${format(t('injectionChars'), {
                  chars: data?.injection?.chars ?? 0,
                  limit: data?.injection?.limit ?? 6000,
                })}`),
                data?.injection?.suppressed > 0
                  ? h('p', { className: 'dsh-cot-hint', role: 'status' }, format(t('suppressedInfo'), {
                    enabled: data.injection.enabled ?? 0,
                    suppressed: data.injection.suppressed ?? 0,
                  }))
                  : null,
                data?.injection?.untrusted > 0
                  ? h('p', { className: 'dsh-cot-hint', role: 'status' }, format(t('untrustedInfo'), {
                    count: data.injection.untrusted ?? 0,
                  }))
                  : null,
                data?.injection?.truncated === true
                  ? h('p', { className: 'dsh-cot-hint', role: 'status' }, t('injectionTruncated'))
                  : null,
                data?.injection?.text ? h('pre', { className: 'dsh-cot-pre' }, data.injection.text) : h('p', { className: 'dsh-cot-hint' }, t('injectionEmpty')),
              ),
              rules.length === 0
                ? h('div', { className: 'dsh-cot-empty' }, t('emptyRules'))
                : h('ul', { className: 'dsh-cot-rules' },
                  rules.map(rule => h(RuleRow, {
                    key: rule.id,
                    t,
                    rule,
                    effect: data?.ruleEffects?.[rule.id],
                    busy,
                    confirming: confirmDelete === rule.id,
                    onToggle: () => void toggleRule(rule),
                    onTrust: () => void markTrusted(rule),
                    onEdit: () => startEdit(rule),
                    onDelete: () => setConfirmDelete(rule.id),
                    onConfirm: () => void deleteRule(rule),
                    onCancelConfirm: () => setConfirmDelete(null),
                  }))),
              editing === null || editing === 'new'
                ? h('button', {
                  className: 'dsh-cot-btn',
                  type: 'button',
                  disabled: busy,
                  onClick: () => {
                    setEditing('new')
                    setDraft({ title: '', text: '', signature: '', override: false })
                  },
                  style: { marginTop: '12px' },
                }, t('newRule'))
                : null,
              editing === null ? null : h('div', { className: 'dsh-cot-form' },
                h('label', { className: 'dsh-cot-label', htmlFor: 'dsh-cot-rule-title' }, t('newRuleTitle')),
                h('input', {
                  id: 'dsh-cot-rule-title',
                  className: 'dsh-cot-input',
                  value: draft.title,
                  maxLength: 120,
                  placeholder: t('newRuleTitlePlaceholder'),
                  autoFocus: true,
                  onChange: event => setDraft(previous => ({ ...previous, title: event.target.value })),
                }),
                h('label', { className: 'dsh-cot-label', htmlFor: 'dsh-cot-rule-text' }, t('newRuleText')),
                h('textarea', {
                  id: 'dsh-cot-rule-text',
                  className: 'dsh-cot-textarea',
                  value: draft.text,
                  maxLength: 1200,
                  placeholder: t('newRuleTextPlaceholder'),
                  onChange: event => setDraft(previous => ({ ...previous, text: event.target.value })),
                }),
                h('span', { className: 'dsh-cot-hint' }, `${draft.text.length} / 1200`),
                h('label', { className: 'dsh-cot-label', htmlFor: 'dsh-cot-rule-signature' }, t('signatureOptional')),
                h('input', {
                  id: 'dsh-cot-rule-signature',
                  className: 'dsh-cot-input',
                  list: 'dsh-cot-signatures',
                  value: draft.signature,
                  maxLength: 200,
                  placeholder: t('globalScope'),
                  onChange: event => setDraft(previous => ({ ...previous, signature: event.target.value })),
                }),
                h('datalist', { id: 'dsh-cot-signatures' },
                  groups.map(group => h('option', { key: group.signature, value: group.signature })),
                ),
                h('label', { className: 'dsh-cot-check' },
                  h('input', {
                    type: 'checkbox',
                    checked: draft.override === true,
                    onChange: event => setDraft(previous => ({ ...previous, override: event.target.checked })),
                  }),
                  h('span', null, t('overrideLabel')),
                ),
                h('span', { className: 'dsh-cot-hint' }, t('overrideHint')),
                h('div', { className: 'dsh-cot-form-actions' },
                  h('button', { className: 'dsh-cot-btn dsh-cot-btn-primary', type: 'button', disabled: busy || draft.text.trim() === '', onClick: saveRule }, t('save')),
                  h('button', { className: 'dsh-cot-btn', type: 'button', disabled: busy, onClick: () => setEditing(null) }, t('cancel')),
                ),
              ),
            ) : null,

            h('div', { className: 'dsh-cot-footer' },
              h('details', { className: 'dsh-cot-details' },
                h('summary', null, t('helpTitle')),
                h('p', { className: 'dsh-cot-hint' }, t('helpIntro')),
                h('pre', { className: 'dsh-cot-pre' }, t('helpBody')),
              ),
              h('p', null, t('footerNote')),
              h('p', null, t('scopeNote')),
              h('p', null, t('reasoningProxy')),
            ),
          ),
        ),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'cot-optimizer: dictionaries')
        const t = ctx.locale.bind(NS)

        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          locale: NS,
        }, Page))

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 30,
          locale: NS,
          label: () => t('panel'),
        }, PanelIcon))
      },
    }
  },
})
