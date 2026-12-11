# 镜头工坊 V1.0 工程验收

验收日期为 2026-12-11。工作分支为 `codex/shot-workshop`，开发基线为 `58533e0a3ab3ab0c0435b02ee808990015ed481f`。开发在独立工作树完成，原开发工作树的未提交改动保留。验收使用可重复生成的合成视频。环境为 Node.js 22.19.0、npm 11.6.2、Electron 41.10.7、Python 3.13.7、FFmpeg 8.1.2。Python 的 `pip check` 通过。

## 功能验收

| 编号 | 结果 | 实测与证据 |
| --- | --- | --- |
| T01 | 通过 | 含 4 个已知切点的 25 fps 样片，自动生成 5 个镜头，切点全部精确命中。两种检测算法另有专门断言。 |
| T02 | 通过 | 无切换样片覆盖首尾，生成一个虚拟镜头。 |
| T03 | 通过 | 在 Electron 勾选 1、3、5。实际输出 6.000 秒，解码取样依次为黑、绿、白。 |
| T04 | 通过 | 通过桌面拖动排序为 5、1、3。实际成品解码依次为白、黑、绿。 |
| T05 | 通过 | 在桌面将共享切点从 4.000 秒移动至 4.200 秒，在 5.000 秒拆分，再合并、撤销及重做。第三个选片保留 4.400–5.600 秒。乱序成品为 5.200 秒，内容顺序和时长均符合预期。 |
| T06 | 通过 | 两次拼接点的音频过渡相对视频边界为 +1 ms 和 −1 ms。另测 29.97 fps 的 16 段非整帧请求，导出 87 帧，累计时长误差 5.208 ms，AAC 时长差在一个 1024 采样帧内。 |
| T07 | 通过 | 无音轨可导出，短音轨或偏移音轨补静音。主链路对 VFR、非零视频起始时间、旋转元数据和 HDR 有明确拒绝。检测器独立用 VFR、+4.25 秒 PTS 素材验证了相对时间轴。 |
| T08 | 通过 | 两个实际界面流程使用中文和空格路径。导入、播放器定位、剪切、导出与另存均完成。 |
| T09 | 通过 | 45 分钟合成视频本地自动拆出 540 镜头，539 个切点全部命中。实际浏览、选择并导出第 540 镜头，结果 5.000 秒。源视频 SHA-256 保持一致。 |
| T10 | 通过 | Chromium 用 1000 条合成镜头元数据验证虚拟化。首屏和末屏各挂载 12 张卡片，只有一个播放器。浏览过程中请求 31 张封面，峰值并发 2。另用真实 540 镜头数据在桌面打开，初始挂载 10 张卡片。 |
| T11 | 通过 | 桌面取消正在推进的长视频拆镜并成功重试。检测进程测试断言取消后立即可移动 Windows 输入文件。真实 FFmpeg 导出进程取消后检查中间文件及输出清理，原片内容完整。 |
| T12 | 通过 | 退出并重启 Electron，恢复选片范围、编排和导出记录。宿主专项验证源片内容变化会提示重新关联，内容不一致的副本被拒，同内容副本可重新关联。已加入素材库的成品可在宿主项目数据中找到。 |
| T13 | 通过 | 宿主专项拒绝空选片、越界入出点、过期修订、非法相对引用。Python 与 FFmpeg 拒绝通过媒体文件向其他路径发起隐式读取。 |
| T14 | 通过 | 分别测试 FFprobe 与 Python 缺失、坏媒体、现有输出占用。返回明确诊断。已有输出和原片内容保持一致。 |
| T15 | 通过 | 导出快照专项在后台处理期间清空当前编辑，断言导出仍接收原有两段、原有顺序与修订，编辑单独保存。此项为宿主接口隔离测试，真实成片由 T03–T06 覆盖。 |
| T16 | 部分通过 | 现有媒体后端、超级导演界面及部分 H3 回归通过，生产构建通过。全仓测试受基线既有类型错误阻断，详见下文。 |

P0 在真实桌面宿主闭环。P1 已交付共享切点校正、选片修剪、拆分、合并、撤销、重做、选择快捷键、镜头虚拟化和筛选、连续预览及导出历史。批量操作和顺序可从键盘或鼠标完成。选片区间、项目相对成品路径和原片授权由桌面侧管理。Web 启动成功并显示桌面使用说明，布局测试使用 Chromium 的镜头元数据夹具。Android 原生宿主和 Android 包本轮未验收。

## 长片性能

Windows x64，Intel Core i5-13600KF（14 核 20 线程），31.84 GiB 可见内存，NVIDIA RTX 3080 Ti 在机，拆镜使用 CPU。样片为 2700.000 秒 H.264/yuv420p、640×360、12 fps CFR、无音轨，32,400 帧，原片 1,309,292 B。每隔 5 秒硬切一次。

| 项目 | 实测 |
| --- | --- |
| 独立检测引擎 | 126.395 秒，502 条真实进度事件，Python 解码进程峰值工作集 67.70 MiB |
| Electron 全流程拆镜 | 工作树宿主 68.622 秒。打包宿主 56.039 秒，探测及校验 218 毫秒，完成取消后重试，540 镜头 |
| 镜头库初次采样 | 打包宿主在已挂载 10 张卡片时生成 6 个 JPEG，共 3,495 B。检测阶段未写出镜头视频文件。后续按滚动和搜索逐步增添封面 |
| 长片末镜头导出 | 打包宿主 257 毫秒，输出 5.000 秒、60 帧、3,333 B |
| 原片保护 | SHA-256 维持 `01780fa1f8a98dbdac1ec005adc9a34343da107eea146f5675f29f6180155dbe` |

各场次的背景负载存在差异。峰值工作集为独立 Python worker，未测整个 Electron 进程树。合成片可验证时间轴与实际处理性能，尚无 45–120 分钟真实电影素材的拆镜准确率或性能数据。

## 回归与构建

| 命令 / 检查 | 实际结果 |
| --- | --- |
| `npm.cmd run test:shot-workshop` | 退出 0。22 通过、0 失败、0 跳过，覆盖 7 项编辑/列表逻辑、6 项检测、8 项媒体处理、1 项宿主状态流程 |
| `node --test scripts/videoWorkbenchBackend.test.mjs` | 共 15 项已有媒体后端测试通过。日志另含 1 项镜头工坊状态专项，共 16/16 |
| `node scripts/shotWorkshopElectronQa.mjs short` / `long` | 工作树与生产打包宿主共四个真实场景全部通过。短片验证两个实际 MP4 和重启恢复，长片验证检测取消重试与真实导出。均未记录渲染控制台错误 |
| `node scripts/shotWorkshopUiQa.mjs` | Chromium Web 使用说明和三栏/窄窗口布局验证通过。1000 镜头为 UI 夹具，播放器读取真实短片。无页面异常 |
| `npm.cmd run test:super-director-ui` | 生产构建页面的桌面和模拟手机视图均通过 |
| `test:h3-english-budget`、`test:h3-reference-budget` | 均退出 0 |
| `test:local-antigravity`、`test:security` | 分别 9/9、1/1，退出 0 |
| `npm.cmd run build` | 退出 0。18 条原有循环分包提示和 4 个超过 500 kB 的既有 JS 分包。镜头工坊独立按需加载，新增 JS 41.05 kB、CSS 11.16 kB |
| `npm.cmd run pack:win` | 退出 0。生成 Windows x64 便携 EXE，打包宿主的短片和长片均通过真实闭环 |
| `npm.cmd run test:packaged-startup` | 退出 0。直接启动最终便携 EXE，检查隔离配置和视频导演台，正常关闭 |
| `npm.cmd run test:typecheck` | 退出 2。基线和本分支的同一组 9 个历史未使用声明阻断严格类型检查，生产构建的常规 TypeScript 编译通过 |
| `npm.cmd test` | 退出 1。执行到严格类型检查时停止，后续套件没有通过记录 |
| 独立 lint 命令 | 仓库未定义 lint 脚本 |

其余针对性回归在干净的 `58533e0` 基线复现了相同的阻断，保留原断言。

| 已知失败的套件 | 基线复核 |
| --- | --- |
| `test:video-workbench` | 前序脚本执行至旧分页断言 `useWorkbenchNamePages(filteredVideos)` 时停止。真实 FFmpeg 后端另行执行通过 |
| `test:prompt`、`test:workflow`、`test:video-generation` | 分别复现既有提示断言、导演风格加载片段匹配和「API 格式」异常断言 |
| `test:media-assets` | 5 通过、6 取消。已有缩略图测试的 Promise 未保持事件循环存活 |
| `test:electron-review` | 124 通过、2 失败、2 取消。已有上传脚本可独立执行断言和 QA 计时用例 |
| `test:bundle-budget` | 共享合约分包原有跨分包依赖断言失败 |
| `test:h3-delivery-schema` | 第一组 11 项通过，后续既有 H3 分段时间规则断言失败 |
| `test:video-desktop-transport` | 26 通过、1 失败。重复下载文件名附带「第 2 版」而断言期待原名 |

## 工程变更与处置

- `electron/shotDetect.*`、`build/shot-selector/` 提供子进程检测、依赖锁定与安装。Worker 和安装资料通过 Electron 构建资源配置交付。
- `electron/shotMedia.cjs` 提供探测、封面、预览代理、精确导出、磁盘预检查及输出验证。`electron/shotWorkshop.cjs` 负责按项目持久化、原片授权、任务和快照，通过 main/preload 扩展专用 IPC。
- `src/components/ShotWorkshop*`、`useShotWorkshopProject.ts`、`shotWorkshopModel.ts` 实现编排界面和编辑模型。App 在视觉资产组添加入口并接入现有素材库。窄窗口在宿主缩放生效时使用媒体查询，保证标签页按实际视口出现。
- 使用真实界面复验时，修正了导出目录相对路径的接入和窄窗口断点。分别重跑了实际 MP4 和 Chromium 界面证据。QA 保留单击定位和播放操作的真实区分。
- 第一次打包发现开发依赖目录通过跨卷 junction 复用，electron-builder 在依赖枚举时漏装 `pend` 等间接依赖，宿主在打开窗口之前失败。解包探测重现 `Cannot find module 'pend'`。改用独立实体依赖目录后，检查 ASAR 包含四个原来遗漏的依赖，并通过打包宿主短片及长片完整测试。原仓库与依赖锁保持原样。

## 证据

[截图、控制台记录、媒体探测及日志目录](<C:/Users/xjiam/Documents/ChatGPT/AI漫剧/镜头工坊验收-2026-12-11>)

- [短片闭环与解码记录](<C:/Users/xjiam/Documents/ChatGPT/AI漫剧/镜头工坊验收-2026-12-11/short-electron-qa.json>) · [长片闭环与解码记录](<C:/Users/xjiam/Documents/ChatGPT/AI漫剧/镜头工坊验收-2026-12-11/long-electron-qa.json>)
- [打包宿主短片](<C:/Users/xjiam/Documents/ChatGPT/AI漫剧/镜头工坊验收-2026-12-11/打包宿主-短片复验/short-electron-qa.json>) · [打包宿主长片](<C:/Users/xjiam/Documents/ChatGPT/AI漫剧/镜头工坊验收-2026-12-11/打包宿主-长片复验/long-electron-qa.json>)
- [三栏选片与预览](<C:/Users/xjiam/Documents/ChatGPT/AI漫剧/镜头工坊验收-2026-12-11/short-三栏选片与预览.png>) · [导出记录](<C:/Users/xjiam/Documents/ChatGPT/AI漫剧/镜头工坊验收-2026-12-11/short-真实成品与导出记录.png>) · [重启恢复](<C:/Users/xjiam/Documents/ChatGPT/AI漫剧/镜头工坊验收-2026-12-11/short-重启恢复.png>)
- [长片拆镜进度](<C:/Users/xjiam/Documents/ChatGPT/AI漫剧/镜头工坊验收-2026-12-11/long-拆镜进行中.png>) · [第 540 镜头](<C:/Users/xjiam/Documents/ChatGPT/AI漫剧/镜头工坊验收-2026-12-11/long-长片末镜头.png>) · [窄窗口](<C:/Users/xjiam/Documents/ChatGPT/AI漫剧/镜头工坊验收-2026-12-11/镜头库窄窗口.png>)
- [专项原始日志](<C:/Users/xjiam/Documents/ChatGPT/AI漫剧/镜头工坊验收-2026-12-11/test-shot-workshop.log>) · [基线类型检查](<C:/Users/xjiam/Documents/ChatGPT/AI漫剧/镜头工坊验收-2026-12-11/baseline-typecheck.log>) · [本分支类型检查](<C:/Users/xjiam/Documents/ChatGPT/AI漫剧/镜头工坊验收-2026-12-11/final-typecheck.log>)
- [原序成片](<C:/Users/xjiam/Documents/ChatGPT/AI漫剧/镜头工坊验收-2026-12-11/镜头工坊-原片1-3-5.mp4>) · [自定义顺序成片](<C:/Users/xjiam/Documents/ChatGPT/AI漫剧/镜头工坊验收-2026-12-11/镜头工坊-自定义5-1-3.mp4>) · [长片末镜头成片](<C:/Users/xjiam/Documents/ChatGPT/AI漫剧/镜头工坊验收-2026-12-11/镜头工坊-45分钟原片末镜头.mp4>)
- [便携包构建日志](<C:/Users/xjiam/Documents/ChatGPT/AI漫剧/镜头工坊验收-2026-12-11/pack-win-verified.log>) · [便携包冷启动记录](<C:/Users/xjiam/Documents/ChatGPT/AI漫剧/镜头工坊验收-2026-12-11/便携包冷启动/report.json>) · [启动截图](<C:/Users/xjiam/Documents/ChatGPT/AI漫剧/镜头工坊验收-2026-12-11/便携包冷启动/01-startup.png>)

## 验收结论

**镜头工坊 Windows 桌面 P0 验收通过。全仓工程验收仍受历史基线阻断。** Windows 便携包已构建并通过实际冷启动。打包后的桌面宿主完成拆镜、预览、选片排序、修剪、真实 MP4 导出与重启恢复。网页端交付桌面引导。Android 原生、真实长片的复杂转场检测效果，以及跨设备迁移选片项目均未在本轮验收。

便携文件为 `release/莲华视频导演台-5.6.6-便携版.exe`，大小 229,931,149 B。SHA-256 为 `745948a0b9c665674762ad533209af3e18bc7735d87765c63253c64caf25fbc3`，Windows Authenticode 状态为 `NotSigned`。整套工程改动、专项测试和报告保存在本地分支，无远端推送、分支合并或版本标签。
