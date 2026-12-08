# 接入架构与工程边界

## 当前宿主（基线源码）
- src/services/llm.ts：requestDirectorDecision 仅作 narrative/action 分类；requestShotRecommendation 是分镜规划主入口，已有来源、对白、时长、场面调度和执行上下文规则。
- src/types.ts：AiStoryboardShotPlan / VideoShot 已有 purpose、camera、space、performance、direction、dialogue、result、sceneStaging 等字段，优先复用。
- src/singleSegmentPrompt.ts：generateSingleSegmentPrompt 从已采纳的分镜生成 H3 或 Seedance 交付；保留转换、翻译、身份和来源事实。
- src/h3PromptProtocol.ts、src/officialH3Context.ts：保留当前协议和项目事实，不让新规则覆盖。
- src/videoPromptExecutionContext.ts：只读实际连接已知事实；不把工作流标签当作模型或采样器证据。
- src/directorStyles.ts：已有风格库；新知识表达可观察技法，不重复风格名。

## V0.1
src/superDirector 提供纯函数 buildDirectorContext(settings, intent)，输入由宿主明确选定的功能和任务标签，不解析原剧情猜测用户意图。输出仅为规划阶段系统规则块及选用的知识条目 ID。没有 API、文件、项目写入或模型调用；没有凭空添加故事、时长、模式及参考素材。关闭时返回空规则。字数预算仅限制可选条目，必要约束不截断。

## V0.2 接口（待实现，不是现有功能）
1. 审计 requestShotRecommendation 初稿、已有审阅/修复分支、长篇 master shot 路径与创作方向设置。确认同次任务路由一致，避免转换阶段重新导演。
2. 由项目/请求显式开关调用 buildDirectorContext；仅把非空 ruleText 合并到现有分镜系统指令。已有上下文继续通过原有来源机制传递，不串联原始用户文本到系统指令。
3. 不改变 JSON schema、镜头时钟、身份绑定、来源范围、锁定项、台词、H3 正文、API 或视频任务数据。避免把导演规则、内部 ID、证据说明写入最终 H3 正文。
4. 新增设置的缺省值保持关闭，旧项目和 Seedance 路径保持行为一致；需要时由用户明确启用。审查既有 prompt 测试对固定字符串和顺序的依赖。
5. 只有 A/B 证明收益后才考虑可选 Director IR 附加元数据及 UI。不要新增自动模型请求、生成拦截或自动重试。

## 优先级
明确用户约束 > 已确认剧情/资产/连续性事实 > 宿主分镜和交付契约 > 导演建议。H3 表达由宿主现行协议和经核验的官方规范决定。物理不可达时向用户提供取舍，不暗改剧情。

## 未决
实际工作流内部、参考槽、采样配置未知时不推断。V0.1 不接收原始媒体或 API 密钥。独立 Skill 与宿主共享相同的原则；后续使用带版本的共用知识源。 
