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
