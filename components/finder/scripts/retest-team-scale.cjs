const fs = require("node:fs/promises"),
  path = require("node:path"),
  { createApp } = require("../server/app.cjs");
(async () => {
  const prior = JSON.parse(
      await fs.readFile("artifacts/0.4.0/team-scale.json"),
    ),
    app = await createApp({ dataDir: prior.source });
  try {
    const project = app.services.store.db
        .prepare("SELECT id FROM projects LIMIT 1")
        .get(),
      start = Date.now(),
      p = await app.services.projects.snapshot(project.id),
      coldOpenMs = Date.now() - start,
      text = [];
    for (let i = 0; i < 5; i++) {
      const r = await app.services.projects.search(project.id, {
        text: "UI_Scale_" + (4990 + i),
      });
      if (
        r.results[0]?.payload.screens[0].engines[0] !==
        "UI_Scale_" + (4990 + i)
      )
        throw Error("文字搜索错配");
      text.push(r.ms);
    }
    console.log("字段查询", text);
    await app.services.projects.loadModels();
    clearTimeout(app.services.projects.indexTimer);
    const im = p.library.snapshot.records[0].payload.screens[0].images[0],
      image = await fs.readFile(path.join(p.dir, "assets", im.hash + ".png")),
      times = [];
    for (let i = 0; i < 6; i++) {
      const r = await app.services.projects.search(project.id, {
        image: image.toString("base64"),
      });
      if (r.error) throw Error(r.error);
      times.push(r.ms);
      console.log("图搜", r.ms);
    }
    await fs.writeFile(
      "artifacts/0.4.0/team-scale.json",
      JSON.stringify(
        {
          ...prior,
          baseline: {
            coldOpenMs: prior.coldOpenMs,
            imageP95: prior.imageP95,
            textSearchMs: prior.textSearchMs,
          },
          coldOpenMs,
          textSearchMs: text,
          imageSearchMs: times,
          imageP95: Math.max(...times.slice(1)),
          rssMB: Math.round(process.memoryUsage().rss / 1048576),
        },
        null,
        2,
      ),
    );
  } finally {
    await app.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
