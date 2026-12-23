# 第三方组件与来源

本项目组合成熟开源组件，不训练新的基础模型。

| 组件 | 用途 | 上游 |
|---|---|---|
| Electron | Windows 桌面、剪贴板、托盘、快捷键 | https://www.electronjs.org/ |
| React / Vite / TypeScript | 界面与构建 | https://react.dev/ 、https://vite.dev/ 、https://www.typescriptlang.org/ |
| Lucide | 界面图标 | https://lucide.dev/ |
| Zod / Chokidar | 数据验证、文件夹变化监听 | https://github.com/colinhacks/zod 、https://github.com/paulmillr/chokidar |
| @fastify/send 4.1.2 (MIT) | 本机长路径媒体流、MIME 与 Range/HEAD 响应；复用现有组件并列为生产依赖 | https://github.com/fastify/send |
| @modelcontextprotocol/sdk 1.32.2 (MIT) | 本机 MCP Streamable HTTP 服务 | https://github.com/modelcontextprotocol/typescript-sdk |
| Ajv 8.17.1 (MIT) | 校验本机 MCP 工具参数 | https://github.com/ajv-validator/ajv |
| Python embeddable distribution | 便携推理运行时 | https://docs.python.org/3.12/using/windows.html#the-embeddable-package |
| PyTorch / Transformers | 本地 CUDA 模型推理 | https://pytorch.org/ 、https://huggingface.co/docs/transformers/ |
| Chinese-CLIP | 中文语义与图像向量 | https://github.com/OFA-Sys/Chinese-CLIP 、https://huggingface.co/OFA-Sys/chinese-clip-vit-base-patch16 |
| DINOv2 | 视觉相似向量 | https://github.com/facebookresearch/dinov2 、https://huggingface.co/facebook/dinov2-small |
| LanceDB / PyArrow | 本机向量持久化和检索 | https://lancedb.com/ 、https://arrow.apache.org/ |
| SQLite | 本机资料与历史缓存 | https://sqlite.org/ |

本次读取上游：Chinese-CLIP 仓库为 MIT 许可证（`MIT-LICENSE.txt`），DINOv2 仓库及模型卡为 Apache-2.0。原文随独立模型包保存。模型具体 revision、文件哈希见 `models/manifest.json`；Python 及依赖版本见便携运行时的 `runtime-manifest.json`。

便携包保留 Electron / Chromium 的许可证文件、Python LICENSE，以及 Python 分发包 `.dist-info` 内的许可证、NOTICE 和相关资料。测试界面素材为本项目自行绘制的虚构数据；Figma 链接未预置。

## 0.3.0 媒体工具与界面参考

FFmpeg / FFprobe 8.1.2-full_build-www.gyan.dev，以独立进程使用，Gyan 构建声明 GPL v3。`media-tools/LICENSE`、`media-tools/README.txt` 保留原始声明，README 标明 FFmpeg 源码提交 https://github.com/FFmpeg/FFmpeg/commit/38b88335f9 。该 full build 含外部组件，对外再分发前需核验其对应源码及构建材料的供给义务。

布局和可见交互参考飞牛素材库 Seek（https://fnnas.com/seek），实现为本项目原创代码；未复制其源代码、图标、商标、用户素材或服务端接口。未连接或修改用户的 NAS 资料。

## 0.4.0 团队协作与专业预览

| 组件 | 用途 | 许可证/上游 |
|---|---|---|
| Node.js 24 | 局域网服务端、内置 SQLite | Node.js LICENSE，https://nodejs.org/ |
| Fastify 与 cookie/session/csrf/helmet/multipart/static/rate-limit/compress 插件 | HTTP、会话、授权边界、上传与静态资源 | MIT，https://fastify.dev/ 、https://github.com/fastify |
| Sharp / libvips | 缩略图、水印、图像转换 | Apache-2.0 / LGPL-2.1-or-later，https://sharp.pixelplumbing.com/ |
| WaveSurfer.js | 波形与试听 | BSD-3-Clause，https://wavesurfer.xyz/ |
| PDF.js | 浏览器 PDF | Apache-2.0，https://mozilla.github.io/pdf.js/ |
| Three.js | 3D 预览 | MIT，https://threejs.org/ |
| ExcelJS / pdf-lib / fontkit | 评论导出和 PDF 水印 | MIT，https://github.com/exceljs/exceljs 、https://pdf-lib.js.org/ |
| archiver / yauzl / qrcode | ZIP 导出、文件夹包同步、Eagle 解析、二维码 | MIT，https://github.com/archiverjs/node-archiver 、https://github.com/thejoshwolfe/yauzl 、https://github.com/soldair/node-qrcode |
| rawpy / LibRaw | RAW 解码 | MIT / LGPL-2.1 或 CDDL-1.0，https://github.com/letmaik/rawpy 、https://www.libraw.org/ |
| psd-tools | PSD / PSB 合成预览 | MIT，https://github.com/psd-tools/psd-tools |
| ag-psd | 验收用 PSD 文件生成 | MIT，https://github.com/Agamnentzar/ag-psd |
| LibreOffice | 系统安装的 Office 转换器，不随包分发 | MPL-2.0，https://www.libreoffice.org/ |

Node 模块目录保留各包 LICENSE / NOTICE；Python wheel 的 `.dist-info` 保留许可信息。Windows 自带字体仅在本机调用，不打包苹果字体或 Windows 字体。模型仍是原独立模型包，不修改其许可证或权重。商业再分发前仍需完成 FFmpeg / libvips / LibRaw 等二进制对应的源码供给与许可证审核；本地交付不等同于已完成公开发行合规审查。

## 0.5.0 共享项目

- proper-lockfile 4.1.2（MIT）：跨进程/跨机器目录租约，https://github.com/moxystudio/node-proper-lockfile 。随 Node 依赖保留原许可证。
- Apache Arrow / PyArrow（Apache-2.0）：复用已有推理运行时，使用 Arrow IPC 交换经过校验的特征文件，https://arrow.apache.org/docs/python/ipc.html 。
- SQLite 和 LanceDB 仅在本机打开，NAS 上不共享运行中的数据库文件。SQLite WAL 的网络文件系统限制参考 https://sqlite.org/wal.html 。

## 0.5.1 可浏览素材目录

- sanitize-filename 1.6.4（ISC 许可选项）：处理 Windows 保留名与文件名字符，https://github.com/parshap/node-sanitize-filename 。依赖与原许可随包保留。
- 沿用 proper-lockfile 跨进程目录锁。文件副本使用 Node.js `fs.copyFile`（请求支持时的 copy-on-write；不支持时退回普通复制），不使用硬链接，https://nodejs.org/api/fs.html#fscopyfilesrc-dest-mode-callback 。

## 0.6.0 RTX 纯桌面版

- NVIDIA TensorRT for RTX 1.7.1.116：NVIDIA 专有许可，原始 LICENSE 与组件元数据随独立运行环境保留；不是开源运行库。使用 NVIDIA 官方 Python API 及 CUDA Python Driver API。https://docs.nvidia.com/deeplearning/tensorrt-rtx/latest/
- CUDA Python bindings 12.9.10：随 wheel 保留原许可。https://github.com/NVIDIA/cuda-python
- 使用 PyTorch/Transformers 在开发电脑导出 Chinese-CLIP 和 DINOv2 的 FP32 RTX 引擎；此版发行包不包含 PyTorch、Transformers、ONNX 导出器和开发 CUDA Toolkit。模型的原始许可证仍随转换后模型包保留。
- Git 文件夹同步由用户的 Git 客户端完成，程序本身不包含或启动 HTTP 服务。

## 0.6.2 发行体积精简

- 媒体工具改用 Gyan FFmpeg 8.1.2 full shared，与先前版本相同。FFmpeg 与 FFprobe 共用随附 DLL，未改成 essentials 或自制裁剪编解码器版本。原 LICENSE 和 README.txt 保留；发行归档 SHA256 为 cba748035c21ce1431d0823c7a3a711f38616f89f87a265dceddf9b7f6749d2d。来源：https://www.gyan.dev/ffmpeg/builds/packages/ffmpeg-8.1.2-full_build-shared.7z 。
- 推理运行环境固定为原有 TensorRT for RTX、LanceDB 0.25.0、PyArrow 和 tokenizer 版本。按本程序使用范围分发原库的子集，未修改第三方源码；不分发 pylance、Arrow Flight/Substrait、开发头文件及测试样例。pylance 仅用于本程序未开放的 to_lance/目录命名空间功能，当前使用本地 LanceDB 表和 Arrow IPC。裁剪记录见运行环境 runtime-manifest.json，许可证和组件元数据保留。
