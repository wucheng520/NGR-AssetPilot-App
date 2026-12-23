const path = require("node:path"),
  os = require("node:os"),
  fs = require("node:fs/promises");
const { createApp } = require("./app.cjs");
(async () => {
  const dir = path.resolve(
      process.env.QUICK_TEAM_DATA || path.join(__dirname, "../server-data"),
    ),
    lock = path.join(dir, "server.lock");
  await fs.mkdir(dir, { recursive: true });
  try {
    const previous = JSON.parse(await fs.readFile(lock, "utf8"));
    try {
      process.kill(previous.pid, 0);
      throw Error("此资料目录已有服务器进程，请使用停止服务器入口后重试");
    } catch (e) {
      if (e.code !== "ESRCH") throw e;
    }
    await fs.unlink(lock);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  await fs.writeFile(
    lock,
    JSON.stringify({
      pid: process.pid,
      script: __filename,
      started: new Date().toISOString(),
    }),
    { flag: "wx" },
  );
  let app,
    timer,
    closing = false;
  const close = async () => {
    if (closing) return;
    closing = true;
    clearInterval(timer);
    try {
      if (app) await app.close();
    } finally {
      await fs.unlink(lock).catch(() => {});
      await fs.unlink(path.join(dir, "stop.request")).catch(() => {});
    }
    process.exit(0);
  };
  try {
    app = await createApp({
      dataDir: dir,
      localQuickStart: process.env.QUICK_TEAM_LOCAL_QUICK_START !== "0",
    });
    const port = Number(process.env.QUICK_TEAM_PORT || 5678),
      host = process.env.QUICK_TEAM_HOST || "0.0.0.0";
    await app.listen({ port, host });
    // Restore an explicitly configured team model in the background. Shared
    // folder projects manage their own model lifecycle when opened.
    const configuredModel = require('../desktop/model-paths.cjs').available(app.services.projects.modelPath());
    if (configuredModel) {
      void app.services.projects.loadModels().catch((error) => {
        app.services.projects.ai.state = {
          ...app.services.projects.ai.state,
          ready: false,
          phase: "自动加载模型失败：" + error.message,
        };
        console.error("自动加载模型失败：" + error.message);
      });
    }
    console.log("快速找界面 · 团队服务器 " + require('../package.json').version);
    console.log("本机入口：http://localhost:" + port);
    for (const rows of Object.values(os.networkInterfaces()))
      for (const r of rows || [])
        if (r.family === "IPv4" && !r.internal)
          console.log("可用网卡地址：http://" + r.address + ":" + port);
    console.log("资料目录：" + dir);
    console.log("首次设置密钥文件：" + path.join(dir, "首次设置密钥.txt"));
    timer = setInterval(async () => {
      try {
        if (
          (await fs.readFile(path.join(dir, "stop.request"), "utf8")).trim() ===
          String(process.pid)
        )
          await close();
      } catch {}
    }, 500);
    for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, close);
  } catch (e) {
    clearInterval(timer);
    if (app) await app.close().catch(() => {});
    await fs.unlink(lock).catch(() => {});
    throw e;
  }
})().catch((e) => {
  console.error("服务器启动失败：" + e.message);
  process.exit(1);
});
