// Guest uploads remain private until attached to a visible comment. Every read
// rechecks the share, so password changes, expiry and revocation apply to files.
const fs = require("node:fs/promises"),
  path = require("node:path"),
  crypto = require("node:crypto");
const { pipeline } = require("node:stream/promises"),
  { Transform } = require("node:stream"),
  { createWriteStream } = require("node:fs");
module.exports = function register({
  app,
  store,
  projects,
  share,
  selected,
  sendFile,
  fail,
}) {
  store.db.exec(
    "CREATE TABLE IF NOT EXISTS guest_uploads(id TEXT PRIMARY KEY,share TEXT,guest TEXT,created TEXT)",
  );
  function visible(p, s) {
    const ids = new Set(selected(p, s.options).map((a) => a.id));
    return p.catalog.snapshot.records
      .filter(
        (r) =>
          r.payload.kind === "comment" &&
          !r.payload.deleted &&
          !r.payload.internal &&
          ids.has(r.payload.assetId),
      )
      .flatMap((r) => r.payload.attachments || []);
  }
  function list(p, s) {
    const ids = new Set(visible(p, s));
    return projects
      .assets(p)
      .filter((a) => ids.has(a.id) && !a.deleted)
      .map((a) => ({
        id: a.id,
        name: a.name,
        type: a.type,
        url: `/api/shares/${s.id}/attachments/${a.id}`,
      }));
  }
  function validate(req, s, ids) {
    for (const id of ids)
      if (
        !store.db
          .prepare(
            "SELECT id FROM guest_uploads WHERE id=? AND share=? AND guest=?",
          )
          .get(id, s.id, req.session.guestId || '')
      )
        fail(403, "附件不属于当前访客和分享");
  }
  app.post(
    "/api/shares/:share/attachments",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (req) => {
      const s = share(req);
      if (!s.options.comments) fail(403, "未开放评论");
      if (!req.session.guestId) req.session.guestId = crypto.randomUUID();
      const part = await req.file({
        limits: { files: 1, fileSize: 20 * 1024 * 1024 },
      });
      if (!part) fail(400, "请选择附件");
      const ext = path.extname(part.filename).slice(1).toLowerCase(),
        stage = path.join(
          store.dir,
          "temp",
          crypto.randomUUID() +
            "." +
            (/^[a-z0-9]{1,16}$/.test(ext) ? ext : "bin"),
        );
      await fs.mkdir(path.dirname(stage), { recursive: true });
      let bytes = 0;
      try {
        await pipeline(
          part.file,
          new Transform({
            transform(chunk, _enc, cb) {
              bytes += chunk.length;
              cb(
                bytes > 20 * 1024 * 1024
                  ? Object.assign(Error("评论附件不能超过 20 MB"), {
                      statusCode: 413,
                    })
                  : null,
                chunk,
              );
            },
          }),
          createWriteStream(stage),
        );
        if (part.file.truncated) fail(413, "评论附件不能超过 20 MB");
        share(req);
        return await projects.lock(s.project, async () => {
          const p = await projects.snapshot(s.project),
            a = await p.catalog.importFile(stage, "", "分享访客", false);
          a.name = path.basename(part.filename).slice(0, 500);
          await p.catalog.save(a, [], "分享访客");
          store.db
            .prepare("INSERT INTO guest_uploads VALUES(?,?,?,?)")
            .run(a.id, s.id, req.session.guestId, new Date().toISOString());
          return { id: a.id, name: a.name, type: a.type };
        });
      } finally {
        await fs.unlink(stage).catch(() => {});
      }
    },
  );
  app.get("/api/shares/:share/attachments/:id", async (req, reply) => {
    const s = share(req),
      p = await projects.snapshot(s.project),
      owned = store.db
        .prepare(
          "SELECT id FROM guest_uploads WHERE id=? AND share=? AND guest=?",
        )
        .get(req.params.id, s.id, req.session.guestId || "");
    if (!owned && !visible(p, s).includes(req.params.id))
      fail(404, "附件未分享");
    const a = projects
      .assets(p)
      .find((a) => a.id === req.params.id && !a.deleted);
    if (!a) fail(404, "附件不存在");
    return sendFile(reply, path.join(p.dir, a.source, a.file), a.name, true);
  });
  return { list, validate };
};
