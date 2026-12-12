# 本机 H3-tela Studio 视频 API

适配 Studio 1.8.0 的队列、状态查询和 MP4 下载。莲华桌面版使用已有的通用视频 API。

## 安装到现有 Studio

1. 在 Studio 任务结束后关闭程序，备份安装目录中的 `webui/server.py`。
2. 将本目录的 `lianhua_video_api.py` 复制到 Studio 的 `webui`。
3. 在 **Studio 安装目录**打开终端，使用此目录中补丁文件的完整路径执行 `git apply --check "<路径>/server.patch"`。检查通过后执行 `git apply "<路径>/server.patch"`。已经接入的安装无需重复打补丁。
4. 启动 Studio。在莲华的视频 API 设置选择「通用视频 API」，API 地址填 `http://127.0.0.1:8770`，默认留空 API Key、任务端点与请求模板，点击「获取模型」。若本机访问受限，检查莲华的「允许访问本机与局域网模型端点」设置。

| 模型 | 参考图 |
| --- | --- |
| `tela-h3-t2v` | 无参考图 |
| `tela-h3-i2v` | 首帧图 |
| `tela-h3-fl2v` | 首尾帧各一张 |
| `tela-h3-ref2v` | 1–8 张参考图 |
| `tela-h3` | 有图时使用多图参考，无图时使用文生视频 |

视频 API 监听本机。成片保存在 Studio 的 `webui/outputs`，可由莲华下载至自己的项目。可选的取消端点为 `POST /v1/videos/{id}/cancel`。如设置了 `TELA_LIANHUA_API_KEY`，莲华使用同一 Key 进行 Bearer 认证。

本机已实测首帧生视频、双图参考和 MP4 下载。双图参考采用能被本机 tela 引擎加载的 Ref2VA INT8 权重。模块测试可在安装了适配文件的目录中通过 Python `unittest` 运行。Studio 更新后需重新核对服务入口。
