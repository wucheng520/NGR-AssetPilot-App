# 开发和验收流程

- 日常修改使用 Electron 源码开发版验证：`npm.cmd start`，或双击根目录的 `AI资源领航 开发版（打开或重启）.cmd`。已有同目录开发版会保存并重启，不需要生成或安装新包。
- 修改业务功能时保持现有功能，按改动范围运行相关测试；提交前执行必要检查。不要为了查看修改效果默认运行 `build`、`build:prod`、`build:dev` 或 `build:test`。
- 发布新版时再运行完整检查、打包与安装包验收。优先沿用 GitHub `Desktop Production Release` 工作流；手动构建与公开发布不同，创建版本 tag 或公开 Release 需要明确发布指令。
- 正式发布允许未签名的 Windows 安装包。发布验收检查安装器、自动更新、打包资源和 SHA-256。开发版与正式版资料保持隔离，不为了验证覆盖正式资料或批量结束 Electron 进程。
- 维护当前工作树；其他工作树可能有未提交功能，不能用旧目录覆盖。具体启动、重启和发布步骤见 `README.md`。

## 分支规范

- 远端只保留两个长期分支：`main` 与 `trunk`。不开长期 `codex/*`、`build/*` 分支；临时工作用完即删，或直接在 `trunk` 上以短生命周期分支提交后删除。
- 日常开发一律提交并推送到 `trunk`。`main` 是发布主干，只能通过 Pull Request 合入，禁止直接 push（包括管理员）。
- 合入前先在 `trunk` 跑完相关测试；PR 目标分支为 `main`，来源分支为 `trunk`，合并后再在 `trunk` 上继续开发。
- 版本 tag 与公开 Release 仍按上面的发布流程单独确认。

## 工作区目录

- 桌面 UI 图片、图标与教程素材统一放在 `app/assets/`。独立官网的公开资源使用 `website/public/`。
- 本地中间件、缓存、临时文件、开发日志和交付产物分别位于 `.local/build/`、`.local/cache/`、`.local/tmp/`、`.local/logs/` 和 `.local/artifacts/`。根目录 `build/` 存放受版本控制的打包配置。官网框架使用其标准输出目录。
