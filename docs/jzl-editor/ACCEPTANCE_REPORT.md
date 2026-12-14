# H3 全能编辑与规则中心验收报告

2026-12-14 · `feature/h3-jzl-video-editor` · **源码已补全，构建通过，工程验收未全部通过。**

开始和结束 HEAD 均为 `7d6dc47315464fc67772286cc29e6309754fa749`。旧任务书基线 `a8827a6` 已合入当前分支。开始时工作区干净，领先远端跟踪分支 29 个提交。Node 22.19.0，沿用 package-lock.json 和已安装依赖。结束时改动留在工作区，未提交、推送、发版或改动 main。未迁移用户预设、已保存稿件和成片。

## 1. 规则中心的判断

最容易损害成片的是**引用范围不清**。例如同一张穿衣模特图，换装应当取衣服，换脸只取五官，整体换人还需要鞋和配饰。仅写“按图替换并保持一致”会让三种操作趋同。另一个问题是把“保留”写成全局要求，动作迁移恰好需要放弃源场景。以下判断来自源码、上游逐项比对和捕获的模拟请求。未调用真实文本模型评分，也没有以成片主观观感作结论。

| 检查点 | 原有实现与风险 | 处理 |
|---|---|---|
| 规则中心到模型 | `storage.ts` 的默认规则与转换器经 `appEffects.ts` 去掉共用段落后重组。单段普通交付和精简画面路径在 `singleSegmentPrompt.ts` 分别调用 `buildDirectorInstruction`。只改预设显示文字会漏掉精简路径。 | 将共同规则放在 `directorInstructions.ts` 的 H3_REF，两路共享。规则中心 → 转换器模板可只读查看同一常量和 24 条专项摘要。用户编辑区仍保存原有自定义规则。 |
| 引用与身份 | 已有 `h3TraitPictures.ts`、`h3PerformancePlan.ts` 负责按角色输出标签，旧全参考提示只泛称区分保留和修改。 | 明确一个人多图共用身份、合照按既有绑定拆分、每项来源与作用镜头。服装、场景、风格、动作分别限定用途。现有姿态、创意等弱参考继续由原编译器处理。 |
| 保留分析 | 只写“其余不变”很难区分完整身份、局部属性或纯运动驱动。 | 在 retention_analysis 逐项写适用镜头、原样部分和变化部分，在对应镜头兑现。对普通 Ref2VA 保留原有多镜、时间点和已确认台词。 |
| 连续性 | 默认示例主要展示转头、持物，少有交叉、离画和重新出现的指引。 | 重现时延续身份、握点和运动方向。只在目标可见时替换，按指定机位、动作、幅度、速度写正向结果。 |
| 声音 | 中英文示例把一次门铃同时写入镜头和全局声景。语音参考容易被当成文本。 | 门铃留在发生镜头，声景只写底声。无配乐用 N/A。普通稿保留原话，23/24 仅迁移表演与音色。 |
| 规则冲突 | JZL 旧预审拼接两遍通用规则，服务器或自定义全文进 system，摘要和原文同时生效。 | 系统协议只写一遍。原文或自定义全文以 user JSON 的 skillText 提供，摘要仅显式选择时加入。来源读取失败不会触发摘要请求。只发文字和选图文件名。 |
| 模式隔离 | 普通生成、参考片改编和 JZL 长片编辑有不同时间语义。 | 三字段模式不注入 H3_REF。JZL 包裹标记、通用窗口、篇幅、声音档位只在编辑器。原版直通交给插件，莲华不额外请求模型。 |

### 三个可复核的编写样例

以下只示范差异，均为人工编写的局部片段。源人物在门前举杯，目标图为模特穿着的外套。

- **10 换装**　`<Subject 1> is the wearer from <Video 1>. <Subject 2> is the coat from <Picture 1>. [Shot 1] <Subject 1> lifts the cup. The sleeve of <Subject 2> folds at the elbow, preserving the original grip and face.`
- **12 动作迁移**　`<Video 1> (source video, motion driver): partially_preserved - arm timing, grip and camera movement. The performer, wardrobe, room and lighting follow <Picture 1>.` 换装沿用门前环境，迁移时只有目标图或文字明确给出门才保留门。
- **17 组合编辑**　若另有一张环境图，分别指定第一张图的外套与第二张图的场景。两项各写一行保留范围。手、杯柄和袖口的遮挡由源动作决定。只在明确存在下转时写 `The camera tilts down with small amplitude at slow speed toward the cup.`

## 2. 24 项逐条对照

基准取自作者 [JZL 0.10.02 的 skills/jzl](https://github.com/wjluoxiao/ComfyUI-JZL-MiniMax-H3/tree/6b92c5a0ea3488ccd1708ef50a503d7d1505d8f2/skills/jzl)。24 个文件均按“编号-原名skill.md”实际读取，名称、顺序、六字段和全文传递检查通过。06、07 的括号方向只在界面显示。分类与最少图数是莲华对任务语义的映射，原插件没有逐项强制的图片数量表。每项均有源视频，0 表示允许没有独立参考图。23、24 需参考音频。旧摘要的主要遗漏和补全如下。

| ID | 原名 | 类别 | 最少图 | 关键差异与保留边界 |
|---|---|---|---:|---|
| 01 | 单人替换 | 主体 | 1 | 全身连鞋饰，保留路人、人数、口型与握点 |
| 02 | 多人替换 | 主体 | 2 | 每人独立对图，交叉遮挡后仍回到原身份 |
| 03 | 单物替换 | 主体 | 1 | 保持握点、遮挡、尺度、承重和投影 |
| 04 | 多物替换 | 主体 | 2 | 每物独立绑定持有者、轨迹与转手状态 |
| 05 | 动物替换 | 主体 | 1 | 补充花纹、足部着地与人宠接触 |
| 06 | 动物换人 | 主体 | 1 | 人→动物，用目标物种结构演绎动作意图 |
| 07 | 人换动物 | 主体 | 1 | 动物→人，人体重心与原动物路径分开处理 |
| 08 | 死物替换 | 主体 | 1 | 按材质刚性和可动关节承接原表演 |
| 09 | 背景替换 | 场景 | 1 | 新环境为主体，前景轮廓与接地视差保留 |
| 10 | 人物换装 | 主体 | 1 | 原穿着者和新服装分成两个 Subject |
| 11 | 人物换脸 | 主体 | 1 | 保留部分和参考面部分开，表情、发际和受光连续 |
| 12 | 动作迁移 | 表演 | 1 | motion driver，目标图决定身份、环境、光影 |
| 13 | 风格转绘 | 风格 | 1 | 风格与源内容各一主体，保留构图透视 |
| 14 | 物体消除 | 场景 | 0 | 定义补全后背景，连同投影反射处理，可给净景 |
| 15 | 素模渲染 | 风格 | 1 | geometry driver，从第一帧直接渲染成片 |
| 16 | 材质替换 | 风格 | 0 | 材质与载体分别定义，曲面贴合和反射一致 |
| 17 | 组合编辑 | 综合 | 0 | 每项一个目标及保留范围，图按用户指定分工，至多九图。仅文字组合是莲华允许的用法，原文主要描述有图组合 |
| 18 | 添加物体 | 场景 | 1 | 原表为 0，按原文新增物对应参考图改为 1，保留原物与支撑面 |
| 19 | 人物消失 | 场景 | 0 | 去除影子反射，补全背景随运镜移动 |
| 20 | 局部移除 | 场景 | 0 | 只恢复局部遮挡处皮肤、布料或底纹 |
| 21 | 黑白上色 | 风格 | 0 | 采用分节详规的 fully_preserved，保留结构、颗粒和年代感，同物同色 |
| 22 | 氛围改造 | 场景 | 0 | 只换光色天气，实体位置、阴影反射和透视自洽 |
| 23 | 口播修改 | 音频 | 1 | 保留停顿、手势和视线，只迁移声音属性，不转写台词 |
| 24 | 唱歌修改 | 音频 | 0 | 原文允许保留歌手。有图换人，明确多机位时沿用源切镜。保留换气、走位与律动，不编歌词 |

原文内部有几处需要取舍。21 的格式示意与分节详规不同，采用详规。24 的任务开头允许保留歌手，后面的示例使用定妆图，无图时按保留歌手处理。声音档位优先于示例中的音轨用语。英文篇幅按 01–23 约 220 词、24 约 250 词指导，无本地截断。H3 三字段与六字段的通用格式另对照本机 h3-prompt-writing 的 base-en.txt 与 ref-en.txt。

## 3. 插件、工作流与任务链

核对依据为作者发布的同版本源码。没有拿到当时远程上传附件的独立校验值，无法证明它与作者版逐字节相同。

- [09 原工作流](https://github.com/wjluoxiao/XB_ToolBox/blob/34808248ce96e45e13e163f561edd51328c0075c/jzl_workflows/data/minimaxh3_09.json) 是画布 JSON，SHA256 为 `F6922AAA8D971219C05AED3A831EA2406BF35580D819866A09AC7BC6E4AC0031`。下载模板仍为展开后的 API JSON。保留顶层 2784 传入的 Ref2VA 和 int8 VAE 选择，避免误用子图内部 FL2VA 默认值。
- 子图 2760/2761/2762/2763 对应模板 1–4 的 UNET、CLIP、视频及音频 VAE。2774 → 2787 → 2679 对应 5–7 的 XB_TripleLoraLoaderModelOnly、MiniMaxH3SigmaShift（12/3）、XB_SageAttentionAccelerator。核对 XB 的 nodes/core/nodes_lora_loader.py、nodes_sageatt.py。模型文件与可用后端仍依赖服务端。
- 2832 → 2839 → 2795 对应 8 → 9 → 10。原画布连线 3236 为 bus，3231 为 videos，均来自输出 0。模板清除演示媒体、API 配置和示例说明，采用安全的输出前缀、随机种子初值和预审默认值。工作流库可导入并激活，动态媒体槽不再当作缺失的独立节点输入。
- [加载器](https://github.com/wjluoxiao/ComfyUI-JZL-MiniMax-H3/blob/6b92c5a0ea3488ccd1708ef50a503d7d1505d8f2/nodes_h3_media_loader.py#L159) 的 parse_settings、resolve_media_path 和 547 行附近确认 v2。images 按序传 path/enabled，videos 传 24 fps、skip/width/height/cap 为 0 和 audio_enabled，audios 的 start/duration 为 0。空列表由加载器补位。原总线 9 图、3 视频、3 音频，编辑节点实际取首个非空视频、同槽源音轨及独立音频槽 0。莲华适配 9/1/1。
- [编辑节点](https://github.com/wjluoxiao/ComfyUI-JZL-MiniMax-H3/blob/6b92c5a0ea3488ccd1708ef50a503d7d1505d8f2/nodes_character_swap.py) 的 126、259、922、1434、1507、2315、2399 行附近核对声音、提示词来源及总线。原声只在落盘切片复用。参考音频只编码独立音色，模型生成档不传独立音频。后两档关闭源音轨、依赖 audio_vae，插件回退时可能静音。界面输入直传确认稿，内置skill 使用本地 LLM，原插件失败可能退回输入描述。
- [Skill 接口](https://github.com/wjluoxiao/ComfyUI-JZL-MiniMax-H3/blob/6b92c5a0ea3488ccd1708ef50a503d7d1505d8f2/__init__.py#L1589) 是 GET /jzl/swap_skill_text，target=builtin，name 为编码文件名，成功返回 ok/name/text，错误 HTTP 400。客户端沿用现有 Desktop 代理或 fetch。实机鉴权、代理及跨域未验证。
- gen_params.segment 为固定 4–20 秒整数（nodes_asset_manager.py 107），09 默认 6 秒，megapixels 范围 0.1–4，界面提供 0.4/0.6/1/1.5/2。sample_decode 沿用 4 步、euler、simple、自定义 sigmas、cfg 1、seam.window 22，补齐 selflift 和关闭状态的 second 设置。归并旧 sample_decode.prompt_cfg，避免其覆盖本次来源。保留用户原比例、保存开关和未知采样字段。
- [XB 拼接](https://github.com/wjluoxiao/XB_ToolBox/blob/34808248ce96e45e13e163f561edd51328c0075c/nodes/video/nodes_batch_video_merge.py#L113) 先预览分段，再追加合并结果。单个视频透传。多段失败仍可能输出第一个视频对象。莲华仅从该任务绑定节点回收，按源码 166 行的 merged 计数后缀区分合并文件。结合 JZL nodes_asset_manager.py 3200 行，单独带分段编号的预览不能当成片。沿用用户 keep_segments，模板默认保留。历史异常缺项或第三方重命名时仍需人工核实，不能仅凭名称证明完整时长。

任务路径为 VideoRemix → JzlEditPanel → App.openVideoDirector → VideoDirectorView 的 remix 草稿 → 原 VideoGenerationEngine 的单项或批量预检 → 任务快照与上传回执 → 工作流副本绑定 → /prompt → queue/history → resolveComfyVideoOutputs → 下载及项目资产。单项、批量和真实绑定分别位于 videoGeneration.ts 的 2189、1722、2489 行附近。测试中模拟了三次上传、一次提交、仅一次合并成片下载。

## 4. 其他修复与验证

高优先级问题包括预审规则互相覆盖、旧来源优先级错误、单个分段误判、连续对白漏掉右引号后的第二位说话人。主要修改位于 src/jzlVideoEditor.ts、jzlWorkflowTemplate.ts、comfyuiVideo.ts、videoAudioReferences.ts。中优先级问题包括确认状态回跳、图片顺序不便调整、媒体职责全标人物、工作流假警告和取消后已失败任务仍显示恢复按钮，涉及 JzlEditPanel.tsx、videoWorkflowLibrary.ts、VideoDirectorView.tsx。App.tsx 与 directorInstructions.ts 共享规则展示及交付文本。

测试脚本适配了现有的设置组件依赖、任务卡与章节选择函数、普通稿入口、槽位页签、状态查询超时和明暗主题动画。尾帧真实媒体用例补上项目自动保存，保留落盘断言。另一个测试继续覆盖自动保存延迟时独立任务日志的作用。测试媒体工具从本机现有 FFmpeg、FFprobe 读取，未替换发行工具。

| 实际命令 | 结果与证据 |
|---|---|
| `npm run build` | 通过。tsc 和 Vite 完成，有大于 500 kB 的分块提示。 |
| `npm run test:typecheck` | 未通过。应用侧 9 个未使用声明，涉及 App.tsx、MobileAppNavigation.tsx、customImageGeneration.ts、videoGeneration.ts、videoSegmentCharacters.ts。 |
| `node_modules/.bin/tsc.cmd -p tsconfig.tests.json --skipLibCheck false` | 未通过。70 个测试文件 147 条类型诊断，含旧样例缺少 converterPresetId、purpose 等。没有本次新增的 JZL 测试文件诊断。未放宽 tsconfig。 |
| `node_modules/.bin/tsx.cmd scripts/jzlVideoEditor.test.ts` | 通过。设置 JZL_SKILLS_DIR 指向作者版 skills/jzl 时，24/24 份原文核对成功。另覆盖接口错误、取消、三种声音、0/1/9 张与超限、非法路径、图克隆和分段回收。 |
| `node_modules/.bin/tsx.cmd scripts/directorInstructions.test.ts` | 通过。检查模式、示例、中文工作稿及规则来源。 |
| `node scripts/jzlEditorUiQa.mjs` | 通过。390 px 浏览器，三种规则来源、失败不降级、取消、模拟流式、手工修改、重新确认、直通交付。真实任务引擎配模拟 transport，3 上传、1 提交、1 下载。 |
| `npm run test:comfyui`、`npm run test:video-reference-slots` | 均通过。导入及普通图回收、稳定槽位和 13 项传输检查。 |
| `npm run test:video-settings` | 工作流库通过。组件测试首轮缺 EnvironmentPicker，更新依赖和文件选择控件后单跑 `tsx scripts/videoSettingsPanel.test.ts` 28 项通过。 |
| `npm run test:video-audio-reference-ui` | 通过。4 条合成音频，6 次模拟单项、1 次模拟批量，覆盖发声人、继承、覆盖与禁用。 |
| `npm run test:video-director-ui` | 通过。1 次模拟提交、3 次查询、1 次下载，900 px 无水平溢出。 |
| `npm run test:super-director`、`npm run test:super-director-ui` | 均通过。后者覆盖桌面和手机。 |
| `npm run test:video-generation` | 聚合命令首轮缺少发行版 FFmpeg，指定本机 LIANHUA_FFMPEG_PATH 和 LIANHUA_FFPROBE_PATH 后，归档 12 项、选择持久化 24 项及基础、批量、ZIP 回归通过。后续尾帧用例在旧保存环境中失败。以下按失败点分段运行，未宣称聚合命令一次全绿。 |
| `npm run test:video-tail-chain`、`npm run test:video-batch-continue` | 尾帧原片及重生成共 6 个本地视频、4 个末帧，批次状态通过。后续旧组件测试依赖缺失，修复后单跑 `tsx scripts/videoTaskCard.test.ts` 26 项、`tsx scripts/videoBatchContinueUi.test.ts` 通过。续跑安全 27 项通过。 |
| `npm run test:video-checkpoint`，分别以 tsx 运行 videoGenerationPerformance、videoRuntimeStore、videoGenerationController 的 .test.ts | 断点 30 项，性能、运行时 11 项及控制器生命周期 6 项通过。 |

日志在本地 output/jzl-*.log。临时上游核对材料位于 output/jzl-audit-6b92c5a，均未纳入 Git。

## 5. 真实服务验收

本机未发现监听默认 8188 端口的服务。未获得可确认安装目标版本且可用于本次测试的 GPU 实例。未向外部模型发送用户素材。真实文本生成、Electron 原生代理、Android 设备和真实 ComfyUI 均未执行。

| 场景 | 实机结果 | 仍需观察 |
|---|---|---|
| 单人、多人、换背景、换装、动作迁移、组合 | 未执行 | 身份与局部边界、遮挡恢复、源与目标场景 |
| 口播、唱歌、原声、模型生成音频 | 未执行 | 参考编码、音轨、口型、音频 VAE 与静音回退 |
| 多窗口、拼接失败 | 未执行 | 时长、帧数、接缝、真实 history、分段与成片 |
| 取消、断线恢复 | 未执行 | 远端状态确认、旧任务回收与唯一提交 |

当前没有实机任务 ID、耗时、显存、音轨和分辨率证据。结构检查不能判定人物串位、音画同步或修改质量。下一步优先用同一源片测试 09 与 12 的场景归属、10 与 11 的局部边界、17 的多人多图以及 24 的无图多机位，再记录其余实机矩阵。仓库范围的类型清理建议独立处理。
