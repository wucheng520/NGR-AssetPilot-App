const fs = require("node:fs/promises"),
  path = require("node:path"),
  { promisify } = require("node:util"),
  { execFile } = require("node:child_process"),
  run = promisify(execFile),
  { createApp } = require("../server/app.cjs"),
  { seal } = require("../desktop/library.cjs");
(async () => {
  const dir = path.resolve(".local/team-scale-" + Date.now()),
    app = await createApp({ dataDir: dir, setupToken: "test" });
  try {
    const u = await app.services.store.createUser({
        username: "scale",
        name: "合成规模验收",
        password: "scale-test-123",
        admin: true,
      }),
      project = await app.services.projects.create(
        "合成压力数据 · 非准确率样本",
        u,
      ),
      root = path.join(dir, "projects", project.id);
    console.log("生成 50000 张独立合成图片及随机向量");
    await run(
      "python",
      ["scripts/generate_team_scale.py", root, path.join(dir, "ai-cache")],
      { windowsHide: true, timeout: 600000, maxBuffer: 1024 * 1024 },
    );
    const images = JSON.parse(
      await fs.readFile(path.join(root, "synthetic-images.json"), "utf8"),
    );
    await fs.mkdir(path.join(root, "catalog/revisions"), { recursive: true });
    const tasks = [];
    for (let i = 0; i < 5000; i++) {
      const id = "scale-system-" + String(i).padStart(4, "0"),
        payload = {
          id,
          name: "合成系统 " + String(i).padStart(4, "0"),
          aliases: [],
          category: "合成数据",
          tags: ["规模测试"],
          description: "此数据仅验证性能，不作为准确率证据",
          gm: [],
          screens: [
            {
              id: "screen-" + i,
              name: "合成界面 " + i,
              engines: ["UI_Scale_" + i],
              uiFigma: "",
              stitchFigma: "",
              images: images.slice(i * 10, i * 10 + 10),
              coverId: images[i * 10].id,
              gm: [],
            },
          ],
          deleted: false,
        },
        r = seal({
          format: 1,
          id: "system-revision-" + i,
          recordId: id,
          parents: [],
          editor: "合成数据生成器",
          device: "synthetic",
          createdAt: "2026-10-18T00:00:00.000Z",
          payload,
        });
      tasks.push([
        path.join(root, "revisions", r.id + ".json"),
        JSON.stringify(r),
      ]);
    }
    for (const [i, im] of images.entries()) {
      const id = "sys_" + im.id,
        payload = {
          id,
          kind: "asset",
          name: im.name,
          tags: ["合成", "分组" + (i % 20)],
          rating: i % 6,
          status: "未标记",
        },
        r = seal({
          format: 1,
          id: "catalog-revision-" + i,
          recordId: id,
          parents: [],
          editor: "合成数据生成器",
          device: "synthetic",
          createdAt: "2026-10-18T00:00:00.000Z",
          payload,
        });
      tasks.push([
        path.join(root, "catalog/revisions", r.id + ".json"),
        JSON.stringify(r),
      ]);
    }
    for (let i = 0; i < tasks.length; i += 64)
      await Promise.all(
        tasks.slice(i, i + 64).map(([p, b]) => fs.writeFile(p, b)),
      );
    console.log("55000 条修订写入完成");
    const start = Date.now(),
      p = await app.services.projects.snapshot(project.id),
      coldOpenMs = Date.now() - start;
    console.log("冷读毫秒", coldOpenMs);
    const text = [];
    for (let i = 0; i < 5; i++) {
      const result = await app.services.projects.search(project.id, {
        text: "UI_Scale_" + (4990 + i),
      });
      text.push(result.ms);
      if (
        result.results[0]?.payload.screens[0].engines[0] !==
        "UI_Scale_" + (4990 + i)
      )
        throw Error("文字搜索错配");
    }
    console.log("载入真实模型（向量为随机合成数据）");
    await app.services.projects.loadModels();
    clearTimeout(app.services.projects.indexTimer);
    const query = await fs.readFile(
        path.join(root, "assets", images[0].hash + ".png"),
      ),
      image = [];
    for (let i = 0; i < 6; i++) {
      const r = await app.services.projects.search(project.id, {
        image: query.toString("base64"),
      });
      if (r.error) throw Error(r.error);
      image.push(r.ms);
      console.log("50k 图搜耗时", r.ms);
    }
    const report = {
      synthetic: true,
      notAccuracyEvidence: true,
      systems: p.library.snapshot.records.length,
      pictures: images.length,
      catalogRows: p.catalog.snapshot.records.length,
      coldOpenMs,
      textSearchMs: text,
      imageSearchMs: image,
      imageP95: image
        .slice(1)
        .sort((a, b) => a - b)
        .at(-1),
      rssMB: Math.round(process.memoryUsage().rss / 1048576),
      source: dir,
    };
    await fs.mkdir("artifacts/0.4.0", { recursive: true });
    await fs.writeFile(
      "artifacts/0.4.0/team-scale.json",
      JSON.stringify(report, null, 2),
    );
    console.log(JSON.stringify(report));
  } finally {
    await app.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
