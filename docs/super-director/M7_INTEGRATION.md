# M7 导演工作台与上游 6.0.3

上游基线为 0449f42，本地合并前快照为 b26b1f6。使用工作区源码启动。旧便携包和 EXE 仍是原来的版本。

## 从分镜到交付

1. 在分镜确认人物、场景、道具和手部状态。检查场景图的适用镜头，手选素材和自动场景图分开处理。素材编号以目标工作流实际输入为准。
2. 在提示词管理中为 H3、Seedance、Wan 3.0、HappyWan 分别选择交付任务。在试组装中检查模块和顺序。后三种在中文写稿时注入预设，英文翻译沿用各自的源稿协议。超级导演的 H3 专属附加规则仅对 H3 生效。
3. 在长视频导演台导入分镜。跨窗时仍在同一镜，用“接续状态”描述动作进度。下一窗正好从下一镜开始时，优先取上一镜“镜尾状态”，该值来自分镜结果，可手改，留空回退到接续状态。明确换场时选择“切换场景”。手动用 || 分窗的稿件由用户控制。
4. 送入 Tela 前核对每窗的新增帧与重叠帧。生成确认页按实际执行计划提示总时长、尾窗、重复素材、换人参考用途与相邻重复对白。提醒只在本机处理，不会改稿或自动提交。

## 验证边界

用 npm run build 构建。专项回归入口包括 scripts/directorM7.test.ts、scripts/directorRuntime.test.ts、scripts/longVideoM2.test.ts、scripts/sequencePromptHandoffApp.test.ts。界面检查使用 scripts/directorPresetUi.mjs、scripts/directorUiSmoke.mjs、scripts/directorWorkspaceSmoke.mjs 和 scripts/telaQualitySmoke.mjs。

本机检查针对文本和执行计划。实际人物一致性、动作接续和口型仍需审核渲染结果。预设原文件和项目素材不随代码提交。
