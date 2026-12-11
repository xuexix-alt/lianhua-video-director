# 镜头工坊 V1.0

在莲华 Windows 桌面版的「视觉资产 → 镜头工坊」导入原片。自动拆镜后，从镜头卡片库搜索、筛选或多选，在预览区校正切点和选片入出点，在选片序列调整导出顺序。准备好后点「导出新视频」。成品可以预览、另存和加入当前项目素材库。单击卡片定位到镜头起点，双击播放。窄窗口使用镜头库、预览和选片序列三个标签。

导入后即可手动剪辑。把播放头拖到目标画面，点击播放栏的「拆分」生成相邻镜头。也可以展开「截取」，分别标记入点和出点，再点「截取并加入选片」。切点会吸附到原片的帧边界。后台自动拆镜可以同时运行，完成时保留手动切点与编辑期间已选的片段。

## 安装

- Windows x64 应用沿用莲华随包提供的 FFmpeg / FFprobe。开发环境使用 `build/media-tools/win32-x64`。
- 自动拆镜首次使用需在本机安装 Python 3.13。解包版的安装脚本位于 `resources/shot-selector`，仓库内位于 `build/shot-selector`。在脚本所在目录打开 PowerShell，运行下面的命令。

  ```powershell
  powershell -NoProfile -ExecutionPolicy Bypass -File .\install-python.ps1
  ```

  脚本创建 `%LOCALAPPDATA%\Lianhua Shot Selector Python`，按 `requirements.txt` 安装固定版本并执行 `pip check`。安装需要连接 PyPI。可用 `-Python "C:\路径\python.exe"` 指定已安装的 Python 3.12 或 3.13。已维护的独立环境可通过系统环境变量 `LIANHUA_SHOT_PYTHON` 指定其 Python 可执行文件。安装后重新进入工作台即可检测依赖。
- Web 和 Android 沿用同一导航入口，显示桌面版使用说明。媒体处理由 Electron 主进程启动本地工具。

## 数据流

1. 原片由桌面文件对话框授权。FFprobe 探测媒体流并验证视频的恒定帧率时间网格。宿主存储原片校验指纹，以及媒体尺寸、时长和可用音轨。
2. PySceneDetect 通过本地 Python 子进程读取 PyAV 帧及 PTS。支持自适应和内容阈值检测。结果保存为包含首帧与末尾的连续半开区间，内部使用整数微秒。自动分析缩放把画面长边限制到 512 像素，原片和导出质量独立。
3. 镜头库虚拟化，封面按可见区域请求，最多两个封面任务同时解码。预览通过已有资源协议的字节范围读取使用一个播放器。Chromium 无法播放兼容源格式时可按需生成一个 H.264 代理。
4. 选片保存到当前项目的本地记录。可用时间码移动相邻镜头的共享切点，或拆分与合并镜头。修剪过的选片如果会因切点改动而丢失，系统要求先处理冲突。暴露撤销和重做，重启后恢复已保存编辑。
5. 导出锁定当前项目修订和编排。引擎把边界映射到视频帧网格，按区间编码统一规格的 H.264 与 PCM 中间段，按序拼接，音轨仅在最终输出时编码一次 AAC。完成前校验帧数、流和时长，再将验证通过的 MP4 以新文件名发布到当前项目素材目录。作业退出清理中间段。

选片记录保存在宿主数据目录的 `shot-workshop/`，封面和代理在 `cache/shot-workshop/`，工作文件在 `temp/shot-workshop/`。移动原片后可重新关联 SHA-256 一致的副本。另一个版本需要重新导入和拆镜。已加入素材库的成品走已有项目媒体保存路径。选片边界、编排和源文件授权属于本机记录，莲华项目包当前不包含这份附属记录。

## Electron IPC

渲染器使用 `window.lianhuaDesktop.shotWorkshop`。接口需要可信的主渲染帧，本地路径通过文件对话框授权。事件携带当前项目标识。多个任务阶段通过 `subscribe` 更新，任务和编辑各有稳定标识。

| 方法 | 用途 |
| --- | --- |
| `load(projectId)` | 恢复当前修订、媒体信息、最新任务与导出记录 |
| `chooseSource(projectId, relink?)` | 原片导入或按指纹重新关联 |
| `detect(projectId, settings)` | 启动自动拆镜 |
| `update(projectId, revision, edit)` | 校验修订、镜头分区、选片区间与顺序后保存 |
| `thumbnail(projectId, detectionRevision, shotId)` | 加载当前检测版本的封面 |
| `proxy(projectId)` | 生成单份浏览代理 |
| `export(projectId, { revision, audioIndex, quality })` | 按固定修订生成并验证 MP4 |
| `cancel(projectId, jobId)` | 取消这个项目的当前任务 |
| `openExport` / `saveExport` | 打开成品、定位到目录或无覆盖地另存 |
| `clearCache(projectId)` | 清理该项目封面与预览代理 |
| `subscribe(callback)` | 订阅项目状态和后台任务进度 |

## 支持范围

当前支持能够验证时间网格的 SDR 恒定帧率输入，输出 MP4（H.264，源片有可用音轨且未选择关闭时加 AAC）。多音轨素材每次可选一条，默认使用第一条可用音轨。多声道会转换为双声道。字幕不烧录，奇数尺寸与高位深 SDR 会按兼容性转换并在界面提示。

遇到变帧率、非零视频起始时间、旋转元数据、HDR 或无法验证的时间网格时，界面说明原因。可以先在独立工具中将素材规范化为 SDR、恒定帧率、零起始时间的副本，再导入工坊。镜头检测侧支持 PTS 的能力已独立测试。

工坊保留当前项目最近一次任务及成功成品历史。应用意外退出后，将未完成工作标记中断，用户可重新发起任务。撤销、重做历史仅保留在当前界面会话。按需生成代理需要额外磁盘空间。逐镜头导出、无损拼接、云端分析和多轨剪辑未在本版交付。

## 测试

```powershell
npm.cmd run test:shot-workshop
npm.cmd run build
npm.cmd run pack:win
```

`scripts/shotWorkshopElectronQa.mjs` 可用实际桌面应用验证短片和长片。通过 `LIANHUA_SHOT_QA_EVIDENCE` 指定证据目录，通过 `LIANHUA_SHOT_QA_INPUT` 指定测试视频，默认运行工作树版 Electron。传 `short` 使用 10 秒、5 镜头有声合成片，每段 2 秒，按黑、红、绿、蓝、白排序。`long` 使用 45 分钟、540 镜头无声合成片，每段 5 秒，黑白相间。环境变量 `LIANHUA_SHOT_QA_EXE` 可切换到便携包的解包宿主。脚本以隔离数据目录启动，只替代系统文件对话框的选择结果，实际播放、探测、检测和导出都使用应用的正式接口。

技术资料见 [PySceneDetect Detector API](https://www.scenedetect.com/docs/latest/api/detectors.html)、[PySceneDetect SceneManager](https://www.scenedetect.com/docs/latest/api/scene_manager.html) 和 [FFmpeg concat 解复用器](https://ffmpeg.org/ffmpeg-formats.html#concat)。
