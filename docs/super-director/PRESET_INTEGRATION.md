# 导演预设接入审查

基线为 PR #2 的 5306e8b，含 PR #1 的 a4acfac。原分支 74f55d8 无分叉。原有六项本地改动不纳入预设提交。

| 入口 | 任务 | 系统层与数据层 | 保留的输出协议 |
|---|---|---|---|
| storyAnalysisSkill → llm.requestStoryAnalysis | story-analysis | 核心、分析示例、项目题材条件、story_analysis_data | characters / locations / props / scenes 原 JSON 与可选资料 |
| llm 画面理解 | visual-planning | 动作规则、手物示例、当前画面数据 | 原理解结果及末尾指令 |
| llm 画面改写 | visual-rewrite | 忠实改写、手物示例、原镜数据 | 原文或调用方结构 |
| singleSegmentPrompt 规划 | shot-planning | 切点、动作示例、时长和说话人 | 现有分镜 JSON |
| singleSegmentPrompt H3 交付 | h3-delivery | 当前模式规范、匹配的语言示例、参考编号 | 原交付 JSON、三段或六段、身份约束 |
| directorRuntime.textProvider | long-video | 窗口、接续示例、锁定镜头、当前分镜 | compile_h3 / preview_windows 原协议 |

调用方原先的规则层与最终输入由编译器接管排布，业务数据仍由原有序列化器提供。其他翻译、识图、修复、图像生成和独立 Agent 路径不根据用户正文猜测任务。项目开关由 App.tsx 读写，storage.ts 持久化，分析路径继续传 nsfwEnabled。预设只读取同一个布尔值，不拉取私密档案。

## 使用和数据边界

从顶部工具栏「提示词预设」进入。复制内置方案，选定当前项目的固定预设或设为默认，试组装后保存。试组装使用示例协议。在当前项目勾选「发送前预览并确认」后，实际请求还会展示脱敏请求体，取消即停止本次调用。图片仅保留编号。复制内容可能包含剧本和人物资料，请勿公开分享。

![试组装界面](preset-preview.png)

本机 localStorage 的 lh-presets-v1 保存预设、项目固定关系、项目与章节变量、确认偏好。导出单个预设不会同步这些项目设置。旧格式导入会保留隔离的原文，导出时仍可能包含私人内容。预设不随项目跨机同步。仅匹配携带项目上下文、系统层含已知 V1 规则的请求，独立修复请求和未识别路径沿用原流程。规则版本变化后须复测识别。多组角色顺序可在编辑器中试组装，生产未传 characterId 时使用第一组。

## 内置方案 1.0.0

15 项在顺序表均默认开启。初始位置 0、深度 0、顺序值 100，同值按列表顺序。空资料跳过，最后两项始终置底。

| ID | 角色 | 内容与生效条件 |
|---|---|---|
|init|system|初始化变量，无正文时不发消息|
|director|system|V1 共用规则|
|style|system|默认电影化执行，可选忠实改写、自然对白、文学叙述或自定义|
|quality|system|锁定事实、对白、时序和结构|
|mature|system|仅项目启用且请求未禁止，可显式改用独立文风|
|official|system|按 V1 当前模式规范|
|task|system|仅当前任务指导|
|example|system|仅 V1 匹配范例|
|characters|user|本次人物名索引|
|world|user|本次场景、道具名索引|
|history|user|前镜或手选历史，最多 20 条，每条 2000 字符|
|speaker|user|有对白时的说话人|
|refs|user|本次参考编号或标签|
|contract|system|锁定业务协议|
|input|user|锁定本次输入与最终要求|

项目 storyAnalysisNsfwEnabled → App 的 textApiForProject 或 TelaPanel → scoped → requestPlan → mature 条件。显式 nsfwEnabled=false 继续收窄。已接入路径抑制旧的重复前缀，业务分析 schema 仍由原调用方选择。开关关闭时跳过成熟模块、标记历史与相关变量，不自动识别任意自定义文本的主题。

## 原始预设迁移

已使用 deepseek-v4.1f-1_1.json 原件核对 [36 项映射](PRESET_MAPPING.md)。点击「提示词预设 → 导入 JSON」，选择[可移植影视版](lianhua-director-deepseek.json)或原件，选择项目固定预设，保存设置。未自动替换现有项目。可移植版只含适配后的模块与顺序。

- src/promptPreset/migration.ts 按完整 ID 集合识别该版本。保留组 100001 的 35 个引用和原开关，另附 15 个导演模块。SPresetSettings 只作配置。默认折叠旧项，可勾选「显示原预设 35 项」查看。
- 在「变量与风格」填写主视角人物、主要角色和主视角说话人。附加槽位由相应原顺序项与模块共同控制。旧标题、标记和已由内置模块接管的空项不重复发送，修改这些空项的开关不会关闭独立的内置模块。旧脚本不执行。旧任务模板由当前业务的 V1 指导接管。
- 已清理 extensions.SPreset、extensions.regex_scripts、SPresetSettings 内三处重复的 7 条正则，关闭两处日志上传，清空上传地址。已知版本去除旧定义正文，保留顺序与配置字段。其他未识别格式的旧正文仍可能保存在隔离区。原件未修改。
- scripts/directorPresetOriginal.ts 接受原件路径及可选输出路径。检查原件结构、顺序、序列化、参数继承与六任务各两种题材状态。scripts/directorPresetUi.mjs 可在截图路径后传入预设文件。原件与可移植版均通过生产页面导入、人物编辑、试组装和保存。没有向模型或日志服务发送原件。

## 封装能力

扩展默认关闭。以下按端到端验收口径保守标记。

|机制|状态|已验证范围或限制|
|---|---|---|
|ChatSquash|部分|合并手选历史，固定 user，保留前后缀和分隔符，不做语义摘要|
|FinalRequestProcessing|部分|自建指导的换行与空白整理|
|FixedPresetName|部分|项目固定使用稳定 ID，旧名称字段只归档|
|ForcedPostProcessing|部分|仅合法 JSON 外部空白，不修复内容|
|LogUpload|部分|可选本地控制台摘要，禁用外传|
|MacroNest|部分|受限变量引用、条件、默认值与循环检测，深度 8，不执行模板代码|
|MessageInjections|部分|支持位置、条件、任务和数据角色，未验证旧插件全部触发器|
|OutputPreprocessing|部分|仅完整合法 JSON 围栏，流式增量保持原样|
|RegexBinding|部分|默认空，限制匹配语法，仅自建指导，无任意脚本|
|ToolBindings|部分|展示注册与授权交集，单次调用不执行工具|
|Provider 参数|部分|默认继承原参数，仅非本地可显式调低 max_tokens，温度不变|

## 文件职责

- src/promptPreset/model.ts 定义类型、内置模块和校验。compiler.ts 负责规则拆分、变量、排序和执行记录。importer.ts 负责格式迁移及导出。
- 同目录 pipeline.ts 负责请求和结果处理。runtime.ts 负责项目隔离、任务匹配与发送确认。Manager.tsx 与 manager.css 提供编辑器、预览及样式。
- src/App.tsx 注入项目范围并挂载管理器。src/services/llm.ts 在原单次调用中应用消息和预览。vite.config.ts 独立拆分导演规则，解决生产启动初始化顺序问题。
- scripts/directorPreset.test.ts 覆盖编译与模拟业务请求。scripts/directorPresetUi.mjs 验证生产页面。scripts/directorPresetComparison.ts 离线对照及导入清单。本文与 preset-preview.png 记录验收。

## 离线对照和验证

运行无参数的 directorPresetComparison.ts，同一成年旧友递伞样例、同一 JSON 要求。按消息正文 JS length 求和。

|组|消息数|字符数|
|---|---:|---:|
|A V1 规则与协议|3|896|
|B 关闭专项、官方和范例|5|707|
|C 标准方案，成熟关闭|7|943|
|D 标准方案，成熟开启|8|989|

仅验证组装差异。没有发送真实模型请求，无法评价拒答、保真、动作、对白、schema 合格率、token、耗时、成本或稳定性。下一步可固定模型和参数做多样本重复对照。

专项 10/10 通过，含合成 36 定义、35 顺序、7 正则，六类规则不重复，条件与权限，模拟请求取消 0 次、确认 1 次，核对脱敏样例请求体和剧情分析解析器。生产浏览器冒烟覆盖启动、复制、默认值、确认偏好、试组装、保存与重载。未做 Electron 端到端实机推理。

npm run build 通过，有大分块提示。无独立 lint 脚本。上一阶段 npm test 在严格类型检查停止，9 项既有未使用声明。拆开运行后续脚本及额外的 story-visual-action，26 组通过、56 组失败。失败组在干净的 5306e8b 上均得到相同退出码，不能据此判断每条断言都相同。另单跑 h3SharedVisualTimeline、directorRuntime、longVideoM2 通过，h3PromptProtocol、h3ReferenceExecution、speechFirstPlanning 两边均失败。建议先修复严格类型检查，再按组排查规则文案和业务预期。

### 各组退出码

首列为测试脚本标记。基线仅复跑失败组。

|组|本地|5306e8b|
|---|---:|---:|
|test-typecheck|2|2|
|test-battle-scene|1|1|
|test-rhtv|1|1|
|test-rhtv-electron|0|—|
|test-story-preparation|1|1|
|test-video-tail-reference|1|1|
|test-video-workbench|1|1|
|test-grid-director|1|1|
|test-master-timeline|0|—|
|test-segmentation|1|1|
|test-source-integrity|0|—|
|test-long-story-regression|0|—|
|test-dialogue-speaker|1|1|
|test-dialogue-performance|1|1|
|test-sequence-plan|0|—|
|test-single-segment-prompt|1|1|
|test-character-participation|0|—|
|test-prompt-delivery-recovery|1|1|
|test-sequence-reference|1|1|
|test-h3-english-budget|0|—|
|test-h3-reference-budget|0|—|
|test-h3-multi-reference|0|—|
|test-visual-styles|0|—|
|test-director-styles|1|1|
|test-prompt|1|1|
|test-nsfw-continuity|0|—|
|test-nsfw-private-assets|1|1|
|test-audio-policy|1|1|
|test-soundscape|1|1|
|test-prompt-translation|1|1|
|test-official-prompt|1|1|
|test-storage|1|1|
|test-adapters|0|—|
|test-workflow|1|1|
|test-integrity|0|—|
|test-video-tasks|0|—|
|test-video-generation|1|1|
|test-video-cancellation-persistence|0|—|
|test-renderer-crash-recovery|0|—|
|test-video-settings|1|1|
|test-runninghub|1|1|
|test-runninghub-credentials|1|1|
|test-video-batch|1|1|
|test-video-batch-deletion|1|1|
|test-video-director-draft|1|1|
|test-semantic-video-prompt-context|1|1|
|test-h3-identity|1|1|
|test-h3-prompt-compiler|1|1|
|test-video-director-references|1|1|
|test-video-reference-slots|0|—|
|test-video-preparation-recovery|0|—|
|test-video-desktop-transport|1|1|
|test-app-effects|1|1|
|test-project-library|0|—|
|test-project-background|13|13|
|test-styles|1|1|
|test-media-unit|0|—|
|test-image-generation|1|1|
|test-reference-image-format|0|—|
|test-image-size|1|1|
|test-image-rules|1|1|
|test-landscape-image|1|1|
|test-image-rule-app|1|1|
|test-novelai|0|—|
|test-image-queue|1|1|
|test-storyboard-images|1|1|
|test-storyboard-image-to-image|1|1|
|test-llm|1|1|
|test-storyboard-repair|1|1|
|test-comfyui|1|1|
|test-comfyui-settings|0|—|
|test-comfyui-request|0|—|
|test-media-assets|1|1|
|test-storyboard-versions|0|—|
|test-app-context|1|1|
|test-audit-recovery|1|1|
|test-extended-regression|1|1|
|test-security|0|—|
|test-bundle-budget|1|1|
|test-electron-review|1|1|
|test-release-review|1|1|
|test-workflow-smoke-unit|1|1|
|test-story-visual-action|1|1|
