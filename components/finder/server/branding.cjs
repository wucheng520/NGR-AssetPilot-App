const path = require("node:path");
module.exports = function register({
  app,
  store,
  projects,
  access,
  share,
  sendFile,
  fail,
}) {
  async function logo(project, reply) {
    const p = await projects.snapshot(project);
    const row = store.db
        .prepare("SELECT settings FROM projects WHERE id=? AND deleted=0")
        .get(project),
      file = row && JSON.parse(row.settings).logo;
    if (!file || !/^[a-f0-9]{64}\.png$/.test(file)) fail(404, "未设置项目图标");
    return sendFile(reply, await projects.file(p,'assets',file), "项目图标.png");
  }
  async function sharedSettings(project,u,update){
    const p=await projects.snapshot(project.id);if(!p.shared)return;
    const current=p.catalog.snapshot.records.find(r=>r.payload.kind==='project-settings');
    const payload={id:'project-settings',kind:'project-settings',name:project.name,...current?.payload,settings:{...(current?.payload.settings||JSON.parse(project.settings))}};
    update(payload.settings);await p.catalog.save(payload,current?.heads||[],u.name);
  }
  app.post("/api/projects/:project/logo", async (req) => {
    const { u, project } = access(req, "admin"),
      part = await req.file({
        limits: { files: 1, fileSize: 8 * 1024 * 1024 },
      });
    if (!part) fail(400, "请选择图片");
    const bytes = await part.toBuffer();
    if (part.file.truncated) fail(413, "图标不能超过 8 MB");
    const png = await require("sharp")(bytes, { limitInputPixels: 40000000 })
        .rotate()
        .resize(512, 512, { fit: "inside", withoutEnlargement: true })
        .png()
        .toBuffer(),
      p = await projects.open(project.id),
      a = await p.library.addImage(png, "项目图标.png"),
      file = a.hash + ".png";
    await sharedSettings(project,u,s=>{s.logo=file;});
    store.db
      .prepare("INSERT OR IGNORE INTO uploaded_images VALUES(?,?)")
      .run(project.id, file);
    store.db
      .prepare("UPDATE projects SET settings=? WHERE id=?")
      .run(
        JSON.stringify({ ...JSON.parse(project.settings), logo: file }),
        project.id,
      );
    store.event(project.id, u.id, "project-logo-updated");
    return { logo: file };
  });
  app.delete("/api/projects/:project/logo", async (req) => {
    const { u, project } = access(req, "admin"),
      settings = JSON.parse(project.settings);
    delete settings.logo;
    await sharedSettings(project,u,s=>{delete s.logo;});
    store.db
      .prepare("UPDATE projects SET settings=? WHERE id=?")
      .run(JSON.stringify(settings), project.id);
    store.event(project.id, u.id, "project-logo-removed");
    return { ok: true };
  });
  app.get("/api/projects/:project/logo", async (req, reply) => {
    access(req);
    return logo(req.params.project, reply);
  });
  app.get("/api/shares/:share/logo", async (req, reply) => {
    const s = share(req);
    return logo(s.project, reply);
  });
};
