# 快速找界面

AI 资源领航内置组件。当前源码从 Finder 0.7.8 的 `0e9bca848249d6ca88f08d7e7774027d67e9c84e` 迁入，与 AI 资源领航 3.0.39 发布使用的组件来源一致。

在主仓根目录使用 Node.js 24：

```powershell
npm ci --prefix components/finder
node scripts/prepare-builtin-finder.mjs
npm start
```

主仓 CI 构建 Finder 并运行宿主集成相关测试。需要单独调试 Finder 界面时，可在本目录执行 `npm run dev`。第三方许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 和 [licenses](licenses)。
