const { createApp } = require("../server/app.cjs");
const path = require("node:path");
const fs = require("node:fs/promises");
const assert = require("node:assert/strict");
(async () => {
  const dir = path.resolve(".local/team-ai-" + Date.now()),
    app = await createApp({ dataDir: dir, setupToken: "test" });
  try {
    const u = await app.services.store.createUser({
      username: "tester",
      name: "AI 验收",
      password: "test-pass-123",
      admin: true,
    });
    const p = await app.services.projects.create("AI 演示", u, true);
    const t = Date.now();
    console.log("加载本地模型");
    await app.services.projects.loadModels();
    const loadMs = Date.now() - t;
    console.log("冷加载毫秒", loadMs);
    const indexStart = Date.now();
    await app.services.projects.index();
    const until = Date.now() + 180000;
    while (
      Date.now() < until &&
      !["索引完成", "部分图片待重试"].includes(
        app.services.projects.ai.state.phase,
      )
    )
      await new Promise((r) => setTimeout(r, 500));
    assert.equal(app.services.projects.ai.state.errors, 0);
    const indexMs = Date.now() - indexStart;
    console.log("索引完成", indexMs);
    const manifest = JSON.parse(await fs.readFile("demo/queries.json", "utf8")),
      queries = manifest.filter((q) => q.split === "acceptance"),
      reports = [];
    assert.ok(queries.length > 50);
    for (const query of queries) {
      const bytes = await fs.readFile(path.join("demo/queries", query.path));
      const result = await app.services.projects.search(p.id, {
        image: bytes.toString("base64"),
      });
      assert.equal(result.error, "");
      reports.push({
        query: query.path,
        expected: query.expectedSystem,
        ms: result.ms,
        top5: result.results.slice(0, 5).map((r) => r.recordId),
        hit: result.results
          .slice(0, 5)
          .some((r) => r.recordId === query.expectedSystem),
      });
      if (reports.length % 12 === 0) console.log("已验证", reports.length);
    }
    const positive = reports.filter((r) => r.expected),
      latency = reports.map((r) => r.ms).sort((a, b) => a - b),
      report = {
        loadMs,
        indexMs,
        device: app.services.projects.ai.state.device,
        positive: positive.length,
        top5: positive.filter((r) => r.hit).length,
        rate: positive.filter((r) => r.hit).length / positive.length,
        p95: latency[Math.floor(latency.length * 0.95)],
        reports,
      };
    console.log(JSON.stringify({ ...report, reports: undefined }));
    await fs.mkdir("artifacts/0.4.0", { recursive: true });
    await fs.writeFile(
      "artifacts/0.4.0/team-ai.json",
      JSON.stringify(report, null, 2),
    );
  } finally {
    await app.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
