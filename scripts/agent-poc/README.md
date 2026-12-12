# 莲华导演工作台 · 架构验证记录

2026-12-12 · Windows · feature/h3-super-director-v0.5 · ca6ec1d，含现场未提交改动

**真实验证结果更新**　DeepSeek 原生工具调用、莲华 JSON 受控调用、Codex 动态工具均已通过。建议先保留统一的宿主工具接口，Mastra 继续隔离评估。未更改主工程依赖、项目数据、业务代码或启动流程。

## 真实推理复测

三个实验均使用合成的 15 秒时长。工具执行本地规划器后才生成一个随机的 64 位十六进制回执，模型需连同 362 帧和尾窗重叠 124 帧一起返回。每条成功链路仅执行一次只读计算。未发送素材或启动渲染。

| 入口 | 观测结果 |
| --- | --- |
| Mastra → OpenAI 兼容适配器 → deepseek-v4-pro | Electron 主进程，关闭思考，流式调用。两次 HTTP 200，检查第二次请求包含 tool 消息、调用 ID 和回执，最终 JSON 完全匹配 |
| 莲华 requestTextModel → 同一 DeepSeek | 两次 HTTP 200。JSON 对象模式，宿主校验第一轮动作后执行并用文本回传，最终 JSON 完全匹配。只验证了这种受控方式，未给原接口增加原生工具参数 |
| 桌面 Codex 0.167.0-alpha.4.1 → gpt-6.2-sol | 首次未指定模型时 turn 失败，原因未确定。指定当前配置的模型并设置简短基础指令后，收到 item/tool/call、22 次文本增量和 completed，核对回执及数值通过 |

每条路径各有一次成功样例。适用范围限于上述模型及配置。没有验证其他云服务、Antigravity 真实调用、连续多次调用、持久线程或带副作用的写操作。以下保留首轮模拟和协议检查记录。

### 可选真实请求

在 Windows 工程根目录按需单独执行，每条会产生真实推理用量。默认不传 -Live 时仍只执行模拟测试。DeepSeek 仅接受当前启用的 api.deepseek.com 根地址和指定模型，Electron 用本机 safeStorage 在内存读取当前文本凭据。隔离目录使用临时加密配置，启动脚本在退出后移除该 Local State 副本。Codex 复用桌面登录。

~~~powershell
pwsh -NoProfile -File scripts/agent-poc/run.ps1 -Live json
pwsh -NoProfile -File scripts/agent-poc/run.ps1 -Live native
pwsh -NoProfile -File scripts/agent-poc/run.ps1 -Live codex
~~~

## 一、从分镜到长视频

| 现有入口 | 可以复用的能力 | 仍需补齐 |
| --- | --- | --- |
| src/sequencePlan.ts、semanticSequencePlan.ts、sequenceDurationContract.ts、sequencePromptHandoff.ts | 分镜顺序、时长约束、提示词交接 | 保存每次引用的镜头版本、素材与起止帧，支持局部改写后标明失效片段 |
| src/videoRemix.ts、videoBatch.ts、electron/shotDetect.cjs 和 .py | 参考视频改编、批处理、镜头检测 | 将检测到的片段与创作分镜显式关联。检测脚本已纳入 Git，专用 Python 环境可导入 scenedetect 0.7.4 |
| src/telaPlan.ts、electron/tela.cjs、videoWorkbench.cjs | 预估窗口、Tela 提交、裁切及 FFmpeg 处理 | 分开记录分镜与推理窗口。跨窗镜头延续同一身份、动作和时间范围，合成后检查帧数、音轨与接缝 |
| electron/statePersistenceStore.cjs、projectLibraryStore.cjs | 项目库与原子写入 | 项目保存计划版本与运行索引，独立日志保存任务状态、审批和产物。恢复时先查在途任务 |
| src/storyAnalysisSkill.ts | 内置剧情分析指令 | 接入可发现的 Skill 目录、按需读取参考资料、显式工具权限 |

本机 Tela 自报 sfumato 0.5.19、ABI v5。对当前 TypeScript 规划器使用 24 fps、窗宽 141 帧、常规重叠 39 帧，得到以下结果。

| 目标 | 对齐后帧数 | 窗口起始帧 | 尾窗重叠 | 裁切后尾窗新增画面 |
| --- | ---: | --- | ---: | ---: |
| 6 秒 | 158 | 0、17 | 124 | 5.875–6 秒，共 0.125 秒 |
| 15 秒 | 362 | 0、102、204、221 | 124 | 14.375–15 秒，共 0.625 秒 |

末窗为填满宽度而回移，现有按新增区间分派镜头的逻辑可能让跨窗动作缺少前文。**124 是现有规划器的观察值**，实验用它识别调用结果，后续优化时应同步更新样例。尚未验证引擎实际切窗或出片质量。先用这两个样例核对引擎日志和成片，再决定是否改窗宽、补帧或分段。无需让模型计算帧边界。

## 二、Mastra 的四项验证

1. **运行环境部分通过。** 在临时目录用 Node 22.19.0 和工程自带 Electron 41.10.7 主进程（Node 24.18.0）分别执行 [lab.mjs](lab.mjs)。[Mastra Agent](https://mastra.ai/docs/agents/overview) 的 stream 首轮提出工具请求，真实调用从 src/telaPlan.ts 编译的 telaWindows，第二轮收到工具结果并返回文本。捕获 tool-call、tool-result、text-delta。两轮模型输出均由内存 SSE 模拟。Electron 使用独立 profile，未验证正式 Vite、preload、IPC、ASAR 或安装包。
2. **Provider 部分通过。** [providers.ts](providers.ts) 走莲华真实 requestTextModel 和模拟 fetch，四条路径各完成两轮，第一轮解析限定 JSON，中间执行分窗，第二轮将重叠值作为文本回传。Mastra 实验另用 AI SDK 模拟原生工具协议。两条路径相互独立。真实请求结果见顶部。
3. **文件读取通过。** [Mastra Workspace Skills](https://mastra.ai/docs/workspace/skills) 在只读目录读到 preview 的 SKILL.md 和 references/windows.md。本版本 getReference 需要包含 references/ 前缀。宿主另用白名单和实际路径校验读取内容，拒绝越界文件、负时长。模型只见 preview 工具，未挂载 shell 或任意脚本。仅验证固定样例，未测试第三方 Skill 脚本沙箱。
4. **状态读回通过。** 宿主用 node:sqlite 写入事件。Electron 正常退出后以及 Node 写入 approval.pending 后以 73 退出、跳过显式关闭时，新进程均读到一次工具结果与等待审批状态。恢复分支只读。未测试 Mastra Workflow 原生挂起、断电、执行中断、任务续跑或防止重复扣费。

隔离安装固定直接版本 @mastra/core 1.89.0、@ai-sdk/openai-compatible 2.0.96、zod 4.6.7。现场增加 147 个包，约 83 MiB，非打包体积。posthog-node 5.74.0 要求 ^20.20.0 或 >=22.22.0，本机 Node 22.19.0 有引擎警告。node:sqlite 也有实验性提示。正式选型前需评估构建环境、包体和遥测配置。

## 三、现有 Provider 接口

src/types.ts 的 TextApiConfig 有六种 Provider。src/services/llm.ts 的 requestTextModel 返回 Promise<string>，支持部分结构化输出及文本增量，缺少原生 tool_calls、调用 ID 和工具结果消息往返接口。当前设置为 openai_compatible 搭配 deepseek-v4-pro，应按实际端点验证能力。

| 路径 | 本次证据 | 推荐处理 |
| --- | --- | --- |
| openai_compatible、deepseek、gemini | 模拟请求带 json_schema 和 stream，收到文本增量，未发 tools | 真机逐个验证模型与端点。结构化输出可用时由宿主校验动作 |
| claude | 当前 messages 请求未带 response_format，未流式，模拟文本返回通过 | 提示约束加本地校验，解析失败停止 |
| local_codex | 真实发现 8 个模型，已有 outputSchema 参数 | 保留一次性文本入口，独立扩展会话 |
| local_antigravity | 真实发现 1 个模型，ACP 将 schema 附到提示中 | 按文本处理，校验通过才允许预览 |

现有专项用例 localCodex 4 项、localAntigravity 11 项通过。实验前 scripts/llm.test.ts 已有 22 项失败，涉及服装范围、无人环境、剧情分析等断言，见 1537、2141 行等。此次未改动这两份 LLM 源码和测试，也未将全套回归记为通过。现场原有 20 个已跟踪文件修改，另有上传模块、测试、data 和 runtime-temp 等未跟踪内容，均保留。

## 四、Codex App Server 的扩展路径

莲华 electron/localCodex.cjs 优先按修改时间选择桌面端二进制。本次选中 0.167.0-alpha.4.1，终端 PATH 为 0.172.0。现有调用以临时工作目录、只读沙箱、单次线程运行，限制 shell、外部 MCP、插件和技能注入。保留其默认行为。

- **协议核对**　对照 [Codex App Server 文档](https://developers.openai.com/codex/app-server/) 和两版本本机生成的实验性 schema，定位 thread/start 的 dynamicTools、item/tool/call、turn/start 的 outputSchema、thread/resume、turn/interrupt 和 mcpServerStatus/list。
- **已执行**　[codex.mjs](codex.mjs) 在实际优先版本上初始化 experimentalApi，列出 8 个模型和 53 条技能记录，声明 function 类型 preview_windows，启动临时只读线程，thread/read 返回相同 ID。默认模式拒绝服务端反向请求，不发送 turn/start。技能可列出不代表进入了模型上下文。
- **后续集成**　独立启用一个会话适配器，限定合成输入。验证由模型发出 item/tool/call，校验线程、调用 ID、工具名和参数，调用同一只读预览并回传，检查流式结果及中断。版本不支持时关闭该入口。需要跨客户端共享工具时再验证仅暴露白名单方法的本地 MCP。
- **持久会话**　单独测试非临时线程和隔离工作目录，项目绑定 threadId、turnId、计划版本与任务 ID。重启后先核对 thread/read，再试 thread/resume。审批、费用与写入权限仍由莲华控制。不要把旧入口的临时线程当成可恢复任务。

## 五、下一步的准入条件

先定义轻量 DirectorAgentRuntime，让莲华负责动作校验、执行、审批和记录。第一条业务链只做「选定分镜版本 → 预览长视频时间线 → 展示跨窗镜头与尾窗风险」。模型只提议动作，未经确认不提交渲染。真实端点能稳定往返、应用打包及 IPC 通过、异常恢复不会重复提交后，再评估 Mastra 带来的收益。Codex 可作为独立可选后端。

## 复测

在工程根目录执行。第一条只运行模拟 Provider 检查。第二条包含第一条，并在新的系统临时目录安装实验依赖，打印实验目录并保留 SQLite 和锁文件供检查。需已有工程开发依赖。第三组只探测本机 Codex，无生成请求。

~~~powershell
node_modules\.bin\tsx.cmd scripts/agent-poc/providers.ts
pwsh -NoProfile -File scripts/agent-poc/run.ps1

$exe = Get-ChildItem "$env:LOCALAPPDATA\OpenAI\Codex\bin" -Recurse -Filter codex.exe |
  Sort-Object LastWriteTime -Descending | Select-Object -First 1
node scripts/agent-poc/codex.mjs $exe.FullName
~~~

默认模拟实验没有使用项目素材、云端密钥或 GPU 渲染。未提交、推送或重启莲华。
