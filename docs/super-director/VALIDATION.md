# V0.1 定向验证记录

测试对象：提交 c2902198229ccb46c53d012da0880f068213caba 中新增的四个 TypeScript 模块与 scripts/superDirector.test.ts。
本地环境 Node v22.16.0、TypeScript 5.8.3。由于本地 DNS 无法解析 github.com，未克隆全仓库；复原五个文件后用 git hash-object 与 GitHub 返回的 blob SHA 逐一核对，全部一致。

执行结果：
- tsc --noEmit --strict --target ES2020 --module ESNext --moduleResolution Bundler src/superDirector/index.ts：通过。
- tsc --noCheck --target ES2020 --module commonjs --esModuleInterop --outDir dist scripts/superDirector.test.ts && node dist/scripts/superDirector.test.js：通过，输出 super director context checks passed。
- 测试覆盖：禁用态、稳定输出、八类知识、六类任务、条目上限、可选预算为零、长镜头空间与资产优先、音乐事实、单变量修复。
- GitHub 分支差异：初始提交仅新增12个文件，不修改宿主原有文件。

局限：测试脚本采用本地 tsc 转译运行，未在宿主依赖环境用 tsx 执行；未运行完整类型检查、构建、Android/Windows 打包、模型或真实视频 A/B；没有生产链路接入。不得将以上结果解读为 H3 生成质量已获得验证。
