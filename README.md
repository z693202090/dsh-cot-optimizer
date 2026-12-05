# 思维链优化（CoT optimizer）

[![check](https://github.com/z693202090/dsh-cot-optimizer/actions/workflows/check.yml/badge.svg?branch=main)](https://github.com/z693202090/dsh-cot-optimizer/actions/workflows/check.yml)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![version](https://img.shields.io/badge/version-1.0.0-blue.svg)](https://github.com/z693202090/dsh-cot-optimizer/releases/tag/v1.0.0)
[![DSH plugin](https://img.shields.io/badge/DSH-plugin-6f42c1.svg)](https://github.com/deepseek-ai/deepseek-harness)

记录不同思维链路径执行类似任务时的 token 消耗，归纳成可复核、可开关的执行规则，并把启用的规则注入后续请求的系统提示。

## 安装

本仓库是一个 DSH bundle（`package.json` 中的 `dsh.bundle.patch` 指向 `cordis.patch.yml`）。

1. 在 DSH 的 **Plugins** 页面选择 **Add plugin** → 本地目录，指向本仓库目录；或
2. 让 Agent 调用 `plugin_manager { action: "install_bundle", target: "<本仓库绝对路径>" }`。

安装后左侧栏出现「思维链优化」，首次装载会自动回填已有会话。需要当前组合提供 `webServer`、`connection`、`commands`、`sessionPersistence`（缺失时对应功能不可用，工具仍可用）。

## 适用范围

插件面向**中文用户**：Host 生成的启发式规则、`/cot-rules` 提示词与注入到系统提示的规则文本均为中文；英文界面只覆盖基础标签（DSH 客户端要求 zh/en 基线字典）。手工/模型规则的语言由写入者决定。因此不做服务端规则文本的多语言化。

## 风险提示（AI 插件）

- 插件装载时会**自动回填本 profile 下全部会话日志**；只保存指标、模型/会话标识与任务提示前 200 字符，不保存推理全文。
- 提示片段可能包含代码或业务信息，以明文保存在 `$DSH_HOME/cot-optimizer/state.json`；面板「最近轮次/样例」、导出 JSON 与模型工具都可能展示这些片段。
- 启用的规则会注入**所有会话**的系统提示；手工/模型规则本质是可执行的自然语言指令，可能改变模型行为或引入提示注入。只启用你审阅过的规则，并用「注入预览」确认最终文本。
- `/cot-rules` 与面板「让模型总结」会把统计摘要（任务签名等）发给你配置的模型服务商；是否发送受该服务商隐私政策约束。
- token 统计为近似值（每步最终 usage，失败重试可能未累加），**不能作为计费依据**；规则效果是观察性对比，不是因果保证。
- 本插件是第三方代码，安装即获得 Host 权限（读取会话、写文件、注入提示）；请审阅源码并仅从可信来源安装。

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
| signature / prompt | 任务签名（preset + 关键词）与任务提示（截断 200 字符） |
| outcome / durationMs | 结束原因（completed/aborted/error/…）与耗时 |

数据来源：

- **实时**：监听 `session/event`，在 `turn/end` 落库。
- **回填**：插件装载后自动用 `sessionPersistence.list()` 读取本机已有会话日志，按会话去重（同一 `session#turn` 只保留一条）；面板或工具可再次触发。

状态文件：`$DSH_HOME/cot-optimizer/state.json`（0600，最多保留 8000 轮）。面板提供 **清空记录**（同时移除启发式规则，保留手工/模型规则）。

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
| 最近轮次 | 最近 80 轮中的前 20 条：时间、签名、模型、来源、步数、token、结果（任务提示截断 80 字符） |
| 规则 | 来源/覆盖/启用徽章、作用签名、启用开关、编辑/删除（启发式不可编辑）、二次确认 |
| 模型总结 | 目标会话下拉（自动=最近活跃）+「让模型总结」按钮，直接触发 `/cot-rules`；无运行会话时禁用 |
| 注入预览 | 展开可见最终注入文本与字符数；覆盖生效时显示抑制条数；超过 6000 字符会标注截断 |
| 规则效果 | 已启用规则显示启用前后平均 token 与差值（同任务口径 / 全局口径） |
| 工具与命令 | 页脚可展开查看 `cot_optimizer` 动作与 `/cot-rules` 说明 |
| 数据 | 导出 JSON；清空记录（二次确认，移除启发式规则） |

## 规则

| 来源 | 生成方式 | 注入顺序 |
|---|---|---|
| `manual` | 面板手写 | 第 1 |
| `model` | 模型通过 `cot_optimizer rules` 或 `/cot-rules` 写入 | 第 2 |
| `heuristic` | 插件按统计确定性生成（可再生成） | 第 3 |

- 规则默认**不启用**；只有启用的规则会通过 `systemPrompt.context` 注入下一次请求。
- 注入是依次追加，不是覆盖；总长度上限约 6000 字符，超出时末尾被截断（注入预览会标注）。
- 每条规则可绑定一个**作用任务签名**（留空为全局）。勾选 **覆盖同签名规则** 后，同签名的其他已启用规则不再注入；空签名 + 覆盖会抑制所有其他规则。注入预览显示实际注入数与抑制数。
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

模型想“总结元规则”时：先 `stats` 看分组与路径差异，再用 `rules` 写入若干条（默认关闭），最后由用户在面板里启用。

## 限制

- 每步只使用 `assistant/message.usage`（最终尝试的 usage）；同一步内失败重试的 token 只记录次数，不计入 token 合计。
- 回填会读取全部会话日志，首次运行可能较慢；在后台顺序执行，可重复触发（自动去重）。
- 任务分组是词法启发式，不做语义聚类；需要时可手工在面板里按组写规则。
- 规则效果是观察性对比（按启用时间切分），样本少、混杂因素多时不能证明因果；同任务口径只适用于带签名的启发式规则，手工/模型规则按全局口径。
- 规则注入会影响所有会话的系统提示；启用前请确认内容，停用后下一轮生效。
- 推理字符数是代理指标；`reasoningTokens` 以路由上报为准（当前路由可能为 0）。
- 面板与 `/cot-rules` 都依赖当前组合提供 `commands`/`webServer`/`connection` 服务；缺少时工具仍可用，但面板或命令不可用。
- 「让模型总结」需要至少一个**正在运行的主会话**；子代理会话不会出现在目标列表里。
- 时间范围只过滤统计展示，不会过滤规则效果或导出数据。

## License

[MIT](LICENSE) © 2026 mr.all
