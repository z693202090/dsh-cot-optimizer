# 思维链优化（CoT optimizer）

[![check](https://github.com/z693202090/dsh-cot-optimizer/actions/workflows/check.yml/badge.svg?branch=main)](https://github.com/z693202090/dsh-cot-optimizer/actions/workflows/check.yml)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![version](https://img.shields.io/badge/version-2.0.8-blue.svg)](https://github.com/z693202090/dsh-cot-optimizer/releases/tag/v2.0.8)
[![DSH plugin](https://img.shields.io/badge/DSH-plugin-6f42c1.svg)](https://github.com/deepseek-ai/deepseek-harness)

记录不同思维链路径执行类似任务时的 token 消耗，归纳成可复核、可开关的执行规则，并把启用的规则注入后续请求的系统提示。

自 v2.0.0 起 Host 核心由 **C++17 sidecar** 实现；`index.js` 只保留 DSH 接线与 core 调用，浏览器面板 `client.js` 保持不变。

## 安装

本仓库是一个 DSH bundle（`package.json` 中的 `dsh.bundle.patch` 指向 `cordis.patch.yml`）。

1. 在 DSH 的 **Plugins** 页面选择 **Add plugin** → 本地目录，指向本仓库目录；或
2. 让 Agent 调用 `plugin_manager { action: "install_bundle", target: "<本仓库绝对路径>" }`。

安装后左侧栏出现「思维链优化」。**装载时默认不回填历史会话**；可在面板「回填与隐私」开启自动回填，或手动点「回填历史」。需要当前组合提供 `webServer`、`connection`、`commands`、`sessionPersistence`（缺失时对应功能不可用，工具仍可用）。

## C++ Host 核心（v2.0.0+）

```text
DSH session/event ─┐
DSH Persistence ───┼─► index.js（DSH 适配层）─► native/bin/cot-core.exe（C++17）
DSH HTTP/tool/cmd ─┘                                  │
                                                      └─► state.json / plugin.log
浏览器面板 client.js ◄── /cot-optimizer/api ◄── index.js 转发的 core JSON
```

C++ 负责：

- 会话事件折叠、状态读写（原子替换）
- 任务签名、步数分桶、分组聚合
- 启发式规则、规则 CRUD、覆盖与审阅门控
- 注入文本、规则效果、最近轮次、导出、面板数据聚合

JS 只负责 DSH 服务接线、读取会话日志（zstd 解码由 DSH 提供）、HTTP 鉴权与面板 API。

### 构建与测试

Windows 已提交预编译 `native/bin/cot-core.exe`，安装即用。其他平台用 `g++` 重建：

```bash
g++ -std=c++17 -O2 -I native/third_party -o native/bin/cot-core native/src/core.cpp
```

Windows 本地构建：

```powershell
powershell -ExecutionPolicy Bypass -File native/build.ps1 -Cxx "C:\path\to\g++.exe"
```

测试：

```bash
COT_CORE=native/bin/cot-core node test/native.test.mjs
COT_CORE=native/bin/cot-core node test/bridge.test.mjs
```

Linux/macOS 需按主机平台设置 `COT_CORE` 指向编译出的二进制；Windows 默认为 `native/bin/cot-core.exe`，也可用环境变量 `COT_CORE` 覆盖。

## 适用范围

插件面向**中文用户**：Host 生成的启发式规则、`/cot-rules` 提示词与注入到系统提示的规则文本均为中文；英文界面只覆盖基础标签（DSH 客户端要求 zh/en 基线字典）。手工/模型规则的语言由写入者决定。因此不做服务端规则文本的多语言化。

## 风险提示（AI 插件）

> 本插件为AI生成，尚未完成人工审阅，存在大量安全风险与非预期行为，请谨慎下载，同时欢迎大家提交意见

- **自动回填默认关闭**；只有你在面板「回填与隐私」开启，或手动点「回填历史」时，才会读取本 profile 下的历史会话日志。只保存指标、模型/会话标识与任务提示（默认前 200 字符，可调至 0 = 不保存原文），不保存推理全文。
- 提示片段可能包含代码或业务信息，以明文保存在 `$DSH_HOME/cot-optimizer/state.json`（沙箱受限时回退到 `<workspace>/.cot-optimizer/state.json`）；面板「最近轮次/样例」、导出 JSON 与模型工具都可能展示这些片段。可在面板按会话删除记录，或清空全部记录。
- 启用的规则会注入**所有会话**的系统提示；手工/模型规则本质是可执行的自然语言指令，可能改变模型行为或引入提示注入。**模型与启发式规则默认「未审阅」，未审阅规则不会注入**；在面板标记审阅或启用后才生效。启用前请用「注入预览」确认最终文本。
- `/cot-rules` 与面板「让模型总结」会把统计摘要（任务签名等）发给你配置的模型服务商；是否发送受该服务商隐私政策约束。
- token 统计为近似值（每步最终 usage，失败重试可能未累加），**不能作为计费依据**；规则效果是观察性对比，不是因果保证。
- 本插件是第三方代码，安装即获得 Host 权限（读取会话、写文件、注入提示），并运行本地 sidecar 二进制 `native/bin/cot-core.exe`；请审阅 `index.js` 与 `native/src/core.cpp`，并仅从可信来源安装。

完整的隐私与风险评估见 [PRIVACY.md](PRIVACY.md)。

## 在哪里

- 左侧栏 **思维链优化** 图标（`order: 30`）打开面板。
- 模型侧使用 `cot_optimizer` 工具读取统计、写规则。

## 记录什么

按轮（turn）记录以下指标，**不保存推理全文**：

| 字段 | 含义 |
|---|---|
| tokens.input / output / cacheRead / cacheWrite / reasoning | 来自该轮每次模型调用上报的 usage（失败重试的尝试单独计数为 `retries`）；平均 token 按未缓存输入 + 缓存读 + 缓存写 + 输出计 |
| path.steps | 该轮 step 数 |
| path.toolCalls / toolFailures / tools | 工具调用次数、失败次数、按工具名分布 |
| path.reasoningChars / answerChars | 推理与回答字符数 |
| signature / prompt | 任务签名（preset + 关键词）与任务提示（默认前 200 字符，可配置；0 = 不保存原文） |
| outcome / durationMs | 结束原因（completed/aborted/error/…）与耗时 |

数据来源：

- **实时**：监听 `session/event`，在 `turn/end` 落库。
- **回填**：默认**不自动**执行；在面板开启「装载时自动回填」或点「回填历史」后，用 `sessionPersistence.list()` 读取本机已有会话日志，按会话去重（同一 `session#turn` 只保留一条）。

状态文件：优先 `$DSH_HOME/cot-optimizer/state.json`；若 DSH 沙箱只允许 sidecar 写工作区，插件会自动迁移到 `<workspace>/.cot-optimizer/state.json` 并继续运行。创建时 `0600`（Windows 上由文件系统 ACL 决定，不保证等价）；最多保留 8000 轮。面板提供 **按会话删除**、**清空记录**（同时移除启发式规则，保留手工/模型规则）。

## 分组与路径

- 任务签名 = `preset + 规范化任务提示的前若干关键词`；同一签名的多轮记录归为一组。
- 组内按步数分桶（≤5 / 6–10 / 11–20 / >20）计算平均 token，用于对比“短链 vs 长链”。
- 组行还展示参与的模型、主会话/子代理轮数、工具失败率；可搜索签名、按模型筛选、按来源筛选。

## 面板

| 区域 | 内容 |
|---|---|
| 总览卡片 | 记录轮数、会话数、累计 token、启用规则数（加载中显示 `—`） |
| 任务分组表 | 签名、轮次、路径对比（★ 最低 + 条形图）、平均 token/输入/输出/步数/推理；每行可展开看 3 条样例 |
| 筛选 | 签名搜索、模型筛选、主会话/子代理、**时间范围（全部/7 天/30 天）**、只看可对比（≥2 个步数桶） |
| 最近轮次 | 最近 80 轮中的前 20 条：时间、签名、模型、来源、步数、token、结果（任务提示截断 80 字符）；可按会话删除 |
| 规则 | 来源/覆盖/审阅/启用徽章、作用签名、启用开关、标记审阅、编辑/删除（启发式不可编辑）、二次确认 |
| 回填与隐私 | 自动回填开关（默认关）、任务提示保存长度（0–200，默认 200）、**触发式优化 L1/L2 开关**、**硬保护 L3 开关与模式（均默认关；触发模式开启后暂停常驻注入）**；只影响之后的记录 |
| 模型总结 | 目标会话下拉（自动=最近活跃）+「让模型总结」按钮，直接触发 `/cot-rules`；无运行会话时禁用 |
| 注入预览 | 展开可见最终注入文本与字符数；覆盖/未审阅规则会显示抑制与未注入条数；超过 6000 字符会标注截断 |
| 规则效果 | 已启用规则显示启用前后平均 token 与差值；有触发记录时额外显示触发轮数、触发轮均值与相对组均值；开启 A/B 后显示处理/对照均值 |
| 工具与命令 | 页脚可展开查看 `cot_optimizer` 动作与 `/cot-rules` 说明 |
| 数据 | 导出 JSON；清空记录（二次确认，移除启发式规则） |

## 规则

| 来源 | 生成方式 | 注入顺序 |
|---|---|---|
| `manual` | 面板手写 | 第 1 |
| `model` | 模型通过 `cot_optimizer rules` 或 `/cot-rules` 写入 | 第 2 |
| `heuristic` | 插件按统计确定性生成（可再生成） | 第 3 |

- 规则默认**不启用**；模型/启发式规则默认**未审阅**，只有「已启用 + 已审阅」的规则会通过 `systemPrompt.context` 注入下一次请求。面板里启用规则会自动标记审阅；工具写入的模型规则保持未审阅，避免模型自我授权。
- 注入是依次追加，不是覆盖；总长度上限约 6000 字符，超出时末尾被截断（注入预览会标注）。
- 每条规则可绑定一个**作用任务签名**（留空为全局）。勾选 **覆盖同签名规则** 后，同签名的其他已注入规则不再注入；空签名 + 覆盖会抑制所有其他规则。注入预览显示实际注入数、抑制数与未审阅数。
- 覆盖是独立机制，不改变“手工 → 模型 → 启发式”的排序。
- 规则效果是**观察性对比**（启用时间前后、同签名/全局的平均 token），不是受控实验，只能作为参考。
- 生成启发式候选：面板按钮，或 `cot_optimizer { action: "refresh" }`。
- 手写/模型规则可编辑；启发式规则只可启用、停用或删除，重新生成会覆盖其文本但保留启用状态。

## 让模型生成规则

除了面板手写和 `cot_optimizer` 工具，插件还注册了斜杠命令：

```text
/cot-rules             # 按全部可对比任务组总结
/cot-rules 翻译        # 只看签名包含“翻译”的任务组
```

命令会先构造一段统计摘要（各可对比任务组的步数桶与平均 token、推理长度），然后向当前会话提交一条用户消息，要求模型归纳 3–5 条可执行规则并用 `cot_optimizer rules` 写入（默认未启用）。这会消耗一次模型调用；规则写好后仍需在面板里确认并启用。

面板 **模型总结** 区域可以**直接触发**同一逻辑：选择目标会话（默认最近活跃的主会话）后点「让模型总结」，无需复制命令；没有运行中的主会话时按钮禁用，仍可复制 `/cot-rules` 手动发送。面板右上角的 **让模型总结规则** 按钮保留，用于复制命令。

## 时间范围与路径图

- 时间范围只影响**总览、任务分组与最近轮次**；规则、注入预览与规则效果始终基于全部记录（效果需要历史样本）。
- 路径单元格为每个步数桶显示平均 token 与条形图（★ 为组内最低）；柱越长表示该路径越贵。

## 工具

```text
cot_optimizer { action: "stats", task?: "关键词" }
cot_optimizer { action: "status" }
cot_optimizer { action: "backfill" }
cot_optimizer { action: "refresh" }
cot_optimizer { action: "rules" }                                  # 列出
cot_optimizer { action: "rules", text: "...", title: "..." }       # 模型写规则
cot_optimizer { action: "rules", text: "...", signature: "preset|关键词", override: true }  # 带作用域/覆盖
cot_optimizer { action: "rules", ruleId: "r-...", enabled: true }  # 启用/停用
cot_optimizer { action: "rules", ruleId: "r-...", text: "..." }    # 更新
```

模型想“总结元规则”时：先 `stats` 看分组与路径差异，再用 `rules` 写入若干条（默认关闭、未审阅），最后由用户在面板里标记审阅并启用。模型不能通过工具把规则标记为已审阅。

## 触发式优化（L1/L2 原型，默认关闭）

开启「触发式优化（L1/L2）」后，插件**暂停常驻规则注入**，改用**监控 + 触发**路径：

- 开关：面板「回填与隐私」→「触发式优化（L1/L2）」，默认关闭。
- 模式：开启后 `systemPrompt.context` 返回空字符串，常驻规则注入暂停；规则仍保留在库中，L2 再按签名定向注入。
- 监控：插件实时观察当前回合的步数、工具失败、推理字符、重复工具调用。
- 触发条件（满足任一）：
  - 步数 ≥ 自适应阈值（按该任务签名的历史步数计算；样本 <3 时用 12）
  - 工具失败 ≥ 2 次
  - 推理字符 ≥ 40,000
  - 同一工具调用重复 ≥ 3 次
- 干预：在 `agent/pre-step` 时，向下一步追加一条**约 200 字符**的短提示，要求模型先写结论/剩余计划再继续；不会把规则全文重新注入。
- 匹配规则（L2）：按当前任务签名从已启用 + 已审阅规则中选最多 **2 条**——先精确签名，再全局规则；未审阅规则不参与。提示中最多附带这 2 条规则，而不是全部规则。
- 冷却：同一回合触发后至少间隔 6 步，避免反复打扰。
- 日志：`trigger-fired` 事件记录 session、step、触发原因、步数、失败数、推理字符与提示长度；不记录提示原文。
- 诊断：`cot_optimizer status` / 面板诊断返回 `recentTriggers`。

### 硬保护（L3，实验，默认关闭）

- 开关：面板「回填与隐私」→「硬保护（L3，实验）」，默认关闭。
- 硬上限（满足任一）：
  - 步数 ≥ 自适应硬阈值（按该任务签名的历史步数计算；样本 <3 时用 20）
  - 工具失败 ≥ 4 次
  - 同一工具调用重复 ≥ 5 次
- 模式（面板可选）：
  - **仅告警**（默认）：追加一条 `hard-guard-warn` 短提示，不中断当前回合。
  - **取消当前回合**：调用 `agent.cancel({ kind: 'user' })` 中止当前回合，并用 `agent.followup` 排入一条“重规划”消息（含触发原因与最多 2 条匹配规则）。
- 每回合最多触发一次；记录 `hard-guard-warn` / `hard-guard-fired`，并写入 `recentTriggers`。
- **风险**：取消模式会真正中断当前回合，可能误杀合法的长任务；默认是仅告警，取消模式需显式选择。它与 L1/L2 开关相互独立。

这是 L1/L2/L3 原型：软提示 + 定向规则 + 可选硬保护；步数阈值按任务签名自适应，但样本少时仍回退到固定值。

## 触发反馈与规则效果

- 触发（L1/L2）或硬保护（L3）命中后，插件在 `turn/end` 把匹配到的规则与最终 token/步数写回 core。
- core 在 `state.ruleStats` 累计每个规则的触发轮数、token 与步数；面板「规则效果」额外显示：
  - 触发轮数
  - 触发轮平均 token
  - 相对同签名组均值的差值
- 这是**观察性归因**：未开启 A/B 时触发不是随机分配，触发轮通常本来就更长/更难，所以“触发轮更贵”不代表规则无效。
- **A/B 评估（L1/L2，默认关闭）**：开启后，命中触发的回合按 50/50 随机分为处理组（照常追加提示）与对照组（只记录、不追加提示）；L3 不参与。面板「规则效果」在两组都有样本时显示处理/对照均值与差值。
- A/B 仍是小样本实验：需要足够多的触发轮才能判断；同一任务分布变化时结论可能失效。
- 反馈只保存规则 id、token、步数与结果，不保存提示原文。

## 日志与错误处理

- 日志文件：`<workspace>/.cot-optimizer/plugin.log`（JSON Lines；超过 1 MB 轮换为 `.1`）。
- 记录事件：插件加载、状态路径回退/迁移、core 调用耗时与失败、回填开始/结束/失败会话、面板请求失败、工具执行失败、命令失败。
- 日志只记录命令名、耗时、状态路径、错误码/堆栈与参数摘要，不记录提示原文或规则正文。
- 错误统一包装为 `CoreError`（spawn/超时/非零退出/错误 JSON/写状态失败）；状态写入失败会自动回退并重试一次。
- 实时 ingest、回填、注入刷新、启动状态等后台 Promise 均有错误边界，不会因未处理 rejection 触发 Host fatal load failure。
- 面板顶部在存在最近错误时显示「最近错误」与日志路径；`cot_optimizer status` 返回 `diagnostics`（`logPath`、`lastError`、`recentErrors`、`coreBlockedUntil`）。

## 限制

- 每步只使用 `assistant/message.usage`（最终尝试的 usage）；同一步内失败重试的 token 只记录次数，不计入 token 合计。
- 回填读取全部会话日志，首次运行可能较慢；现在**默认关闭**，可手动触发或在设置里开启；可重复触发（自动去重）。
- 任务分组是词法启发式，不做语义聚类；需要时可手工在面板里按组写规则。
- 规则效果是观察性对比（按启用时间切分），样本少、混杂因素多时不能证明因果；同任务口径只适用于带签名的启发式规则，手工/模型规则按全局口径。触发轮次同样不是随机分配，触发效果只能作为参考。
- 规则注入会影响所有会话的系统提示；启用前请确认内容，停用后下一轮生效。
- 推理字符数是代理指标；`reasoningTokens` 以路由上报为准（当前路由可能为 0）。
- 面板与 `/cot-rules` 都依赖当前组合提供 `commands`/`webServer`/`connection` 服务；缺少时工具仍可用，但面板或命令不可用。
- 「让模型总结」需要至少一个**正在运行的主会话**；子代理会话不会出现在目标列表里。
- 时间范围只过滤统计展示，不会过滤规则效果或导出数据。
- 「任务提示保存长度」与「自动回填」只影响之后写入的记录；已有记录需按会话删除或清空后重建。
- 每次 core 调用都会启动 sidecar 进程并读写状态文件；记录量大时延迟高于纯 JS 实现。
- 预编译二进制为 Windows x86_64；Linux/macOS 需在本地用 `g++` 重建并设置 `COT_CORE`。
- C++ 不实现 zstd 会话日志解码；日志读取仍由 DSH `sessionPersistence` 完成，core 接收已解码事件。
- 状态写入失败时的回退路径与日志见「日志与错误处理」；安装插件即信任 sidecar 二进制。

## License

[MIT](LICENSE) © 2026 mr.all
