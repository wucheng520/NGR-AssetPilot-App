# 快速找界面 · 灵兔衍生 Logo

设计为蓝青渐变跃兔与放大镜组合，呼应灵兔主品牌和截图搜索功能。
参考了本机灵兔门户的 `public/brand/lingtu-logo.png`。保留软件名称“快速找界面”。

- `lingtu-search-master.png`：内置 imagegen 生成的原始透明 PNG，1254 × 1254；保留生成时的透明通道。
- `lingtu-search-512.png`：512 × 512 透明 PNG，适合扩展包及展示。
- `generation-prompt.txt`：实际使用的完整生成提示词。工具为内置 imagegen，未调用 API/CLI。
- 软件使用 `src/assets/lingtu-search.png`（256 px，约 44 KB）；标签图标为 64 px。
- 桌面窗口和托盘图标的源码引用 `desktop/assets/lingtu-search-256.png`。

这些文件为 PNG 位图，不是可编辑 SVG 矢量稿。尺寸导出复用项目中的 sharp，
执行 `node scripts/export-brand-assets.mjs` 可重建运行时图片。
相关工具文档：https://sharp.pixelplumbing.com/api-resize/

## 本次接入与验证

统一替换工作区左上角、首次进入侧栏、登录页、分享页的产品标识，保留用户自行设置的项目图标。
桌面入口与网页入口都声明了浏览器标签图标。当前 localhost:5678 网页已应用此次更新；
左上角与标签图标加载成功，浅色和深色分别完成截图检查，无浏览器错误。
TypeScript / Vite 构建通过，187 个现有资料与识别缓存文件的哈希保持不变。
截图和校验结果见 `artifacts/lingtu-logo/`。

本次未重新发布便携安装包；桌面窗口和托盘图标的源码改动会在后续打包时带入。
已有 0.5.2 交付压缩包保留原样。
