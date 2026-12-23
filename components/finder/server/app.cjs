const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { pipeline } = require("node:stream/promises");
const { createWriteStream } = require("node:fs");
const { z } = require("zod");
const { Store, passwordHash, passwordCheck } = require("./store.cjs");
const { Projects } = require("./projects.cjs");
const { MediaQueue, classify } = require("./media.cjs");
const { system } = require("../desktop/library.cjs");
const fail = (code, message) => {
  throw Object.assign(Error(message), { statusCode: code });
};
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,160}$/),
  short = z.string().max(1000),
  bool = z.boolean();
const commentShape = {
  name: z.string().min(1).max(20000),
  assetId: id,
  internal: bool.default(false),
  resolved: bool.default(false),
  parentId: id.optional(),
  version: id.optional(),
  time: z.number().min(0).max(864000).optional(),
  marks: z
    .array(
      z.object({
        tool: z.enum(["pen", "pin", "rect"]),
        color: z.string().regex(/^#[a-fA-F0-9]{6}$/),
        points: z
          .array(z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]))
          .min(1)
          .max(3000),
      }),
    )
    .max(30)
    .default([]),
  attachments: z.array(id).max(20).default([]),
};
const commentSchema = z
  .object({
    id,
    kind: z.literal("comment"),
    ...commentShape,
    deleted: bool.optional(),
    author: id.optional(),
  })
  .strict();
const shareSchema = z
  .object({
    name: z.string().min(1).max(200),
    ids: z.array(id).min(1).max(5000),
    password: z.string().max(200).optional(),
    expires: z.string().datetime().nullable().default(null),
    download: bool.default(false),
    comments: bool.default(true),
    metadata: bool.default(false),
    fields: z
      .array(
        z.enum(["name", "tags", "rating", "status", "description", "game"]),
      )
      .default(["name", "tags", "status", "description"]),
    editFields: z
      .array(z.enum(["tags", "rating", "status", "description"]))
      .default([]),
    watermark: z.string().max(120).default(""),
    layout: z.enum(["grid", "list"]).default("grid"),
    sort: z.enum(["name", "createdAt", "rating"]).default("name"),
    brand: z.string().max(100).default(""),
    revoked: bool.optional(),
  })
  .strict();
async function createApp(options = {}) {
  const root = options.root || path.resolve(__dirname, ".."),
    dir = path.resolve(options.dataDir || path.join(root, "server-data"));
  const store = new Store(dir),
    projects = new Projects(store, root),
    media = new MediaQueue(store, projects, root);
  const modelDownload = new (require('./model-download.cjs').ModelDownload)({
    root: path.join(root, 'models', 'downloaded'),
    ...options.modelDownload,
    installed: async target => {
      if (projects.modelPath() !== target) projects.ai.close();
      store.db.prepare('INSERT OR REPLACE INTO config VALUES(?,?)').run('modelPath',target);
    },
  });
  const secretFile = path.join(dir, "session-secret");
  let secret;
  try {
    secret = await fs.readFile(secretFile, "utf8");
  } catch {
    secret = crypto.randomBytes(48).toString("hex");
    await fs.writeFile(secretFile, secret, { mode: 0o600, flag: "wx" });
  }
  const setupFile = path.join(dir, "首次设置密钥.txt");
  let setupToken = options.setupToken;
  if (!setupToken && !store.db.prepare("SELECT id FROM users LIMIT 1").get()) {
    try {
      setupToken = (await fs.readFile(setupFile, "utf8")).trim();
    } catch {
      setupToken = crypto.randomBytes(24).toString("hex");
      await fs.writeFile(setupFile, setupToken, { mode: 0o600, flag: "wx" });
    }
  }
  const app = require("fastify")({
    logger: options.logger || false,
    bodyLimit: 45 * 1024 * 1024,
    trustProxy: false,
  });
  await app.register(require("@fastify/compress"), {
    threshold: 2048,
    encodings: ["gzip", "deflate"],
  });
  await app.register(require("@fastify/cookie"));
  await app.register(require("@fastify/session"), {
    secret,
    store: store.sessionStore,
    saveUninitialized: false,
    cookieName: "quick.sid",
    cookie: {
      secure: "auto",
      httpOnly: true,
      sameSite: "lax",
      maxAge: 12 * 3600 * 1000,
      path: "/",
    },
  });
  await app.register(require("@fastify/csrf-protection"), {
    sessionPlugin: "@fastify/session",
    getToken: (req) => req.headers["x-csrf-token"],
  });
  await app.register(require("@fastify/helmet"), {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        imgSrc: ["'self'", "data:", "blob:"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        fontSrc: ["'self'", "blob:"],
        mediaSrc: ["'self'", "blob:"],
        workerSrc: ["'self'", "blob:"],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        upgradeInsecureRequests: null,
      },
    },
    crossOriginEmbedderPolicy: false,
  });
  await app.register(require("@fastify/rate-limit"), {
    global: true,
    max: 600,
    timeWindow: "1 minute",
  });
  await app.register(require("@fastify/multipart"), {
    limits: {
      files: 100,
      fields: 5,
      parts: 105,
      fileSize: 20 * 1024 * 1024 * 1024,
    },
  });
  await app.register(require("@fastify/static"), {
    root: path.join(root, "dist"),
    serve: false,
  });
  app.addHook("onRequest", async (req, reply) => {
    if (req.url.startsWith("/api/")) reply.header("Cache-Control", "no-store");
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      if (req.headers["sec-fetch-site"] === "cross-site")
        fail(403, "禁止跨站写入");
      if (req.headers.origin) {
        let host;
        try {
          host = new URL(req.headers.origin).host;
        } catch {
          fail(403, "来源无效");
        }
        if (host !== req.headers.host) fail(403, "来源与服务器不一致");
      }
      return app.csrfProtection(req, reply, () => {});
    }
  });
  app.setErrorHandler((e, req, reply) => {
    const code =
      e.statusCode ||
      (e instanceof z.ZodError
        ? 400
        : e.code?.startsWith("SQLITE_CONSTRAINT")
          ? 409
          : 500);
    reply.code(code).send({
      error:
        code >= 500
          ? "操作未完成：" +
            String(e.message).replaceAll(dir, "[资料目录]").slice(0, 500)
          : e.message,
    });
  });
  function user(req) {
    if (req.session.localOnly && !local(req)) fail(401, "请登录");
    const u = req.session.userId && store.user(req.session.userId);
    if (!u || u.disabled || u.epoch !== req.session.epoch) fail(401, "请登录");
    return u;
  }
  function admin(req) {
    const u = user(req);
    if (!u.admin) fail(403, "需要管理员权限");
    return u;
  }
  function access(req, level = "viewer") {
    const u = user(req),
      project = store.db
        .prepare("SELECT * FROM projects WHERE id=? AND deleted=0")
        .get(req.params.project);
    if (!project) fail(404, "项目不存在");
    const member = store.db
        .prepare("SELECT role FROM members WHERE project=? AND user=?")
        .get(project.id, u.id),
      role = u.admin
        ? "admin"
        : member?.role || (project.public ? "viewer" : null);
    if (
      !role ||
      ({ viewer: 1, editor: 2, admin: 3 }[role] || 0) <
        { viewer: 1, editor: 2, admin: 3 }[level]
    )
      fail(403, "没有此项目的访问权限");
    return { u, project, role };
  }
  const local = (req) => {
    if(!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.ip))return false;
    try{return ['localhost','127.0.0.1','[::1]'].includes(new URL('http://'+req.headers.host).hostname);}catch{return false;}
  };
  app.addHook('preHandler',async req=>{
    const pid=req.params?.project||req.query?.project;
    if(!pid)return;
    const row=store.db.prepare('SELECT * FROM projects WHERE id=?').get(pid);
    if(!row)return;
    if(row.storage==='shared-folder'){
      if(!local(req))fail(403,'共享文件夹项目仅允许本机客户端访问，请在自己的电脑打开同一项目目录');
      if(/\/(members|shares)(\/|\?|$)/.test(req.url))fail(400,'共享项目使用 Windows / NAS 权限，不提供服务器账号授权和公开分享');
    }
    const p=await projects.open(pid);
    const write=!['GET','HEAD','OPTIONS'].includes(req.method)&&!['search','history'].includes(req.params?.method);
    if(write&&p.migrating)fail(409,'项目正在复制，请等待完成后再修改');
    if(write&&p.shared&&!['load','pause','index','cancel-download'].includes(req.params?.action))await p.shared.guard();
  });
  require('./storage-routes.cjs').register(app,{projects,store,local,admin,user,access,fail,revealDirectory:options.revealDirectory});
  require('./update-routes.cjs')({app,store,local,admin,fail});
  const event = (project, u, kind, body) =>
    store.event(project, u.id, kind, body);
  const currentRows = (p) => p.catalog.snapshot.records;
  async function asset(req, aid) {
    const p = await projects.snapshot(req.params.project),
      a = projects.assets(p).find((a) => a.id === aid && !a.deleted);
    if (!a) fail(404, "素材不存在");
    return { p, a };
  }
  function share(req, allowLocked = false) {
    const s = store.db
      .prepare("SELECT * FROM shares WHERE id=?")
      .get(req.params.share);
    if (!s || s.revoked) fail(404, "分享已关闭或不存在");
    if(store.db.prepare('SELECT storage FROM projects WHERE id=?').get(s.project)?.storage==='shared-folder')fail(403,'共享文件夹项目不提供公开分享');
    s.options = JSON.parse(s.body);
    if (s.options.expires && Date.parse(s.options.expires) < Date.now())
      fail(410, "分享已到期");
    if (
      !store.db
        .prepare("SELECT id FROM projects WHERE id=? AND deleted=0")
        .get(s.project)
    )
      fail(404, "项目已删除");
    if (s.password && !allowLocked && req.session.shares?.[s.id] !== s.revision)
      fail(401, "请输入分享密码");
    return s;
  }
  function selected(p, opts) {
    const rows = currentRows(p),
      assets = projects.assets(p).filter((a) => !a.deleted && a.current),
      folders = new Set(opts.ids);
    let changed = true;
    while (changed) {
      changed = false;
      for (const r of rows)
        if (
          r.payload.kind === "folder" &&
          !r.payload.deleted &&
          folders.has(r.payload.folderId) &&
          !folders.has(r.recordId)
        ) {
          folders.add(r.recordId);
          changed = true;
        }
    }
    const collections = rows
      .filter(
        (r) =>
          opts.ids.includes(r.recordId) &&
          r.payload.kind === "collection" &&
          !r.payload.deleted,
      )
      .map((r) => r.payload.filter || {});
    return assets.filter(
      (a) =>
        opts.ids.includes(a.id) ||
        folders.has(a.folderId) ||
        collections.some((f) =>
          require("../shared/filters.mjs").matchesFilter(
            a,
            f,
            rows
              .filter((r) => r.payload.kind === "comment" && !r.payload.deleted)
              .map((r) => r.payload),
          ),
        ),
    );
  }
  function publicAsset(a, s) {
    const o = s.options,
      out = {
        id: a.id,
        type: a.type,
        previewFormat: a.document ? "pdf" : path.extname(a.file || "").slice(1),
        url: `/api/shares/${s.id}/assets/${a.id}/file`,
        canDownload: o.download,
      };
    for (const field of o.fields) {
      if (field === "game")
        Object.assign(out, {
          systemName: a.systemName,
          screenName: a.screenName,
          engines: a.engines,
          uiFigma: a.uiFigma,
          stitchFigma: a.stitchFigma,
          gm: a.gm,
        });
      else out[field] = a[field];
    }
    if (o.metadata) out.metadata = a.metadata;
    return out;
  }
  async function sendFile(reply, file, name, download = false) {
    await fs.access(file).catch(() => fail(404, "文件未就绪，请查看处理任务"));
    const ext = path.extname(file).slice(1).toLowerCase(),
      mime =
        {
          png: "image/png",
          jpg: "image/jpeg",
          jpeg: "image/jpeg",
          webp: "image/webp",
          gif: "image/gif",
          avif: "image/avif",
          mp4: "video/mp4",
          webm: "video/webm",
          mp3: "audio/mpeg",
          wav: "audio/wav",
          ogg: "audio/ogg",
          flac: "audio/flac",
          pdf: "application/pdf",
        }[ext] || "application/octet-stream";
    reply
      .type(mime)
      .header("Cache-Control", "no-store")
      .header(
        "Content-Disposition",
        `${download || mime === "application/octet-stream" ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent((name || path.basename(file)).replace(/[\r\n]/g, ""))}`,
      );
    return reply.sendFile(path.basename(file), path.dirname(file));
  }
  const guestAttachments = require("./share-attachments.cjs")({
    app,
    store,
    projects,
    share,
    selected,
    sendFile,
    fail,
  });
  require("./branding.cjs")({
    app,
    store,
    projects,
    access,
    share,
    sendFile,
    fail,
  });
  const quickEnabled = () =>
    options.localQuickStart &&
    store.db
      .prepare("SELECT value FROM config WHERE key='localQuickStartDisabled'")
      .get()?.value !== "true";
  let quickBootstrap;
  async function quickUser() {
    if (!quickBootstrap)
      quickBootstrap = (async () => {
        const id = store.db
          .prepare("SELECT value FROM config WHERE key='localQuickStartUser'")
          .get()?.value;
        let u = id && store.user(id);
        if (!u) {
          // Never automatically take over an existing team administrator.
          if (store.db.prepare("SELECT id FROM users LIMIT 1").get())
            return null;
          u = await store.createUser({
            username: "local-" + crypto.randomBytes(4).toString("hex"),
            name: "本机工作空间",
            password: crypto.randomBytes(48).toString("hex"),
            admin: true,
          });
          store.db
            .prepare(
              "INSERT OR REPLACE INTO config(key,value) VALUES('localQuickStartUser',?)",
            )
            .run(u.id);
        }
        if (u.disabled) return null;
        if (!store.db.prepare("SELECT id FROM projects LIMIT 1").get())
          await projects.create("我的资料库", u, false);
        await fs.unlink(setupFile).catch(() => {});
        return u.id;
      })().catch((e) => {
        quickBootstrap = null;
        throw e;
      });
    const id = await quickBootstrap;
    return id ? store.user(id) : null;
  }
  app.get("/api/session", async (req, reply) => {
    let u = null;
    try {
      u = user(req);
    } catch {}
    if (!u && local(req) && quickEnabled()) {
      u = await quickUser();
      if (u && !u.disabled) {
        await req.session.regenerate();
        req.session.userId = u.id;
        req.session.epoch = u.epoch;
        req.session.localOnly = true;
      } else u = null;
    }
    return {
      user: u,
      quickStart: !!(u && req.session.localOnly && quickEnabled()),
      setup: !store.db.prepare("SELECT id FROM users LIMIT 1").get(),
      local: local(req),
      ...(u?.admin&&local(req)?{localDataPath:store.dir}:{}),
      csrf: reply.generateCsrf(),
      version: require('../package.json').version,
    };
  });
  app.post("/api/local-account", async (req, reply) => {
    const u = admin(req);
    if (!local(req) || !req.session.localOnly || !quickEnabled())
      fail(403, "仅本机快速进入模式可用");
    const b = z
      .object({
        username: z.string().regex(/^[a-zA-Z0-9_.-]{2,80}$/),
        password: z.string().min(10).max(200),
      })
      .parse(req.body);
    const hash = await passwordHash(b.password);
    store.db
      .prepare(
        "UPDATE users SET username=?,password=?,epoch=epoch+1 WHERE id=?",
      )
      .run(b.username, hash, u.id);
    store.db
      .prepare(
        "INSERT OR REPLACE INTO config(key,value) VALUES('localQuickStartDisabled','true')",
      )
      .run();
    await req.session.regenerate();
    req.session.userId = u.id;
    req.session.epoch = u.epoch + 1;
    return { ok: true, csrf: reply.generateCsrf() };
  });
  app.post(
    "/api/setup",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req, reply) => {
      if (!local(req)) fail(403, "请在服务器电脑使用 localhost 完成首次设置");
      if (store.db.prepare("SELECT id FROM users LIMIT 1").get())
        fail(409, "服务器已初始化");
      const body = z
        .object({
          token: z.string(),
          username: short,
          name: short,
          password: z.string(),
          demo: bool.default(true),
        })
        .parse(req.body);
      if (body.token !== setupToken) fail(403, "首次设置密钥不正确");
      const u = await store.createUser({ ...body, admin: true });
      await req.session.regenerate();
      req.session.userId = u.id;
      req.session.epoch = u.epoch;
      if (body.demo) await projects.create("游戏界面 · 演示项目", u, true);
      await fs.unlink(setupFile).catch(() => {});
      return { user: u, csrf: reply.generateCsrf() };
    },
  );
  app.post(
    "/api/login",
    { config: { rateLimit: { max: 15, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const b = z
          .object({ username: short, password: z.string().max(200) })
          .parse(req.body),
        u = store.db
          .prepare("SELECT * FROM users WHERE username=?")
          .get(b.username);
      if (!u || u.disabled || !(await passwordCheck(b.password, u.password)))
        fail(401, "账号或密码不正确");
      await req.session.regenerate();
      req.session.userId = u.id;
      req.session.epoch = u.epoch;
      return { user: store.user(u.id), csrf: reply.generateCsrf() };
    },
  );
  app.post("/api/logout", async (req) => {
    await req.session.destroy();
    return { ok: true };
  });
  app.post("/api/password", async (req) => {
    const u = user(req),
      b = z
        .object({ oldPassword: z.string(), password: z.string() })
        .parse(req.body),
      row = store.db.prepare("SELECT password FROM users WHERE id=?").get(u.id);
    if (!(await passwordCheck(b.oldPassword, row.password)))
      fail(403, "当前密码不正确");
    store.db
      .prepare("UPDATE users SET password=?,epoch=epoch+1 WHERE id=?")
      .run(await passwordHash(b.password), u.id);
    req.session.epoch = u.epoch + 1;
    return { ok: true };
  });
  app.get("/api/users", async (req) => {
    admin(req);
    return store.db
      .prepare(
        "SELECT id,username,name,admin,disabled FROM users ORDER BY name",
      )
      .all();
  });
  app.post("/api/users", async (req) => {
    admin(req);
    return store.createUser(
      z
        .object({
          username: short,
          name: short,
          password: z.string(),
          admin: bool.default(false),
        })
        .parse(req.body),
    );
  });
  app.patch("/api/users/:id", async (req) => {
    const actor = admin(req),
      u = store.user(req.params.id);
    if (!u) fail(404, "账号不存在");
    const b = z
      .object({
        disabled: bool.optional(),
        admin: bool.optional(),
        name: z.string().min(1).max(100).optional(),
        password: z.string().optional(),
      })
      .strict()
      .parse(req.body);
    if (u.id === actor.id && (b.disabled || b.admin === false))
      fail(400, "不能停用或降级当前管理员");
    if (
      u.admin &&
      (b.disabled || b.admin === false) &&
      store.db
        .prepare("SELECT count(*) AS n FROM users WHERE admin=1 AND disabled=0")
        .get().n <= 1
    )
      fail(400, "至少保留一名管理员");
    const row = store.db.prepare("SELECT * FROM users WHERE id=?").get(u.id);
    store.db
      .prepare(
        "UPDATE users SET name=?,disabled=?,admin=?,password=?,epoch=epoch+1 WHERE id=?",
      )
      .run(
        b.name || u.name,
        b.disabled === undefined ? u.disabled : +b.disabled,
        b.admin === undefined ? u.admin : +b.admin,
        b.password ? await passwordHash(b.password) : row.password,
        u.id,
      );
    return { ok: true };
  });
  app.get("/api/projects", async (req) => {
    const u = user(req);
    return store.db
      .prepare(
        "SELECT p.*,m.role FROM projects p LEFT JOIN members m ON p.id=m.project AND m.user=? WHERE p.deleted=0 AND (?=1 OR p.public=1 OR m.user IS NOT NULL)",
      )
      .all(u.id, u.admin)
      .filter(p=>local(req)||p.storage!=='shared-folder')
      .map((p) => ({
        ...p,
        role: u.admin ? "admin" : p.role || "viewer",
        settings: JSON.parse(p.settings),
        recent: local(req)&&store.db.prepare("SELECT value FROM config WHERE key='lastProject'").get()?.value===p.id,
      }));
  });
  app.post("/api/projects", async (req) => {
    const u = admin(req),
      b = z.object({ name: short, demo: bool.default(false) }).parse(req.body);
    return projects.create(b.name, u, b.demo);
  });
  app.patch("/api/projects/:project", async (req) => {
    const { u, project } = access(req, "admin"),
      b = z
        .object({
          name: z.string().min(1).max(100).optional(),
          public: bool.optional(),
          settings: z
            .object({
              brand: z.string().max(100),
              watermark: z.string().max(120),
              statuses: z.array(z.string().min(1).max(40)).max(50),
              tags: z.array(z.string().max(80)).max(500),
            })
            .optional(),
          deleted: bool.optional(),
        })
        .strict()
        .parse(req.body);
    if(project.storage==='shared-folder'){
      const p=await projects.snapshot(project.id),current=p.catalog.snapshot.records.find(r=>r.payload.kind==='project-settings');
      if(b.public||b.deleted)fail(400,'共享项目权限由文件系统管理；请使用项目切换保留原始目录');
      const expected=req.headers['x-project-revision']||'';
      if(expected!==JSON.stringify(current?.heads||[]))fail(409,'项目设置已更新，请重新打开设置再保存；当前输入仍保留');
      await p.catalog.save({id:'project-settings',kind:'project-settings',name:b.name||project.name,settings:{...JSON.parse(project.settings),...b.settings}},current?.heads||[],u.name);
    }
    store.db
      .prepare(
        "UPDATE projects SET name=?,public=?,settings=?,deleted=? WHERE id=?",
      )
      .run(
        b.name || project.name,
        b.public === undefined ? project.public : +b.public,
        b.settings
          ? JSON.stringify({ ...JSON.parse(project.settings), ...b.settings })
          : project.settings,
        b.deleted === undefined ? project.deleted : +b.deleted,
        project.id,
      );
    event(project.id, u, "project-updated", b);
    return { ok: true };
  });
  app.get("/api/projects/:project/members", async (req) => {
    access(req, "admin");
    return store.db
      .prepare(
        "SELECT u.id,u.username,u.name,u.disabled,m.role FROM users u LEFT JOIN members m ON m.user=u.id AND m.project=? ORDER BY u.name",
      )
      .all(req.params.project);
  });
  app.put("/api/projects/:project/members/:id", async (req) => {
    const { u, project } = access(req, "admin"),
      b = z
        .object({ role: z.enum(["viewer", "editor", "admin"]).nullable() })
        .parse(req.body);
    if (!store.user(req.params.id)) fail(404, "账号不存在");
    if (req.params.id === u.id && !u.admin)
      fail(400, "不能修改自己的项目管理权限");
    if (b.role)
      store.db
        .prepare("INSERT OR REPLACE INTO members VALUES(?,?,?)")
        .run(project.id, req.params.id, b.role);
    else
      store.db
        .prepare("DELETE FROM members WHERE project=? AND user=?")
        .run(project.id, req.params.id);
    event(project.id, u, "member-updated", { id: req.params.id, role: b.role });
    return { ok: true };
  });
  app.get("/api/projects/:project/boot", async (req) => {
    const { u, role, project } = access(req),
      p = await projects.snapshot(project.id);
    if(local(req))await projects.activate(project.id);
    return {
      settings: { editor: u.name, shortcut: "", modelPath: "服务器本地模型" },
      library: {
        ...p.library.snapshot,
        manifest: { ...p.library.manifest, name: project.name },
        root: p.shared?p.shared.root:"团队项目",
        missing: 0,
        ai: p.shared?p.shared.features.ai.state:projects.ai.state,
        storage: p.shared?.status(),
      },
      role,
      project: { ...project, settings: JSON.parse(project.settings) },
      storage:p.shared?.status(),
      settingsHeads:p.catalog.snapshot.records.find(r=>r.payload.kind==='project-settings')?.heads||[],
    };
  });
  app.get("/api/projects/:project/catalog", async (req) => {
    access(req);
    return (await projects.snapshot(req.params.project)).catalog.snapshot;
  });
  app.post("/api/projects/:project/eagle/preview", async (req) => {
    const { u, project } = access(req, "editor"),
      part = await req.file();
    if (!part) fail(400, "请选择 EaglePack");
    const token = crypto.randomUUID(),
      file = path.join(dir, "imports", token + ".zip");
    await fs.mkdir(path.dirname(file), { recursive: true });
    try {
      await pipeline(part.file, createWriteStream(file));
      if (part.file.truncated) fail(413, "素材包过大");
      const pack = await require("./eagle.cjs").openPack(file);
      const summary = {
        token,
        count: pack.items.length,
        bytes: pack.total,
        folders: pack.headers
          .flatMap((h) => h.folders || [])
          .map((f) => f.name),
        warnings: pack.warnings.slice(0, 100),
        examples: pack.items.slice(0, 20).map((i) => ({
          name: i.meta.name,
          tags: i.meta.tags,
          rating: i.meta.star,
        })),
      };
      pack.zip.close();
      store.db
        .prepare("INSERT INTO imports VALUES(?,?,?,?,?)")
        .run(token, project.id, u.id, file, new Date().toISOString());
      return summary;
    } catch (e) {
      await fs.unlink(file).catch(() => {});
      throw e;
    }
  });
  app.post("/api/projects/:project/eagle/:token", async (req) => {
    const { u, project } = access(req, "editor"),
      item = store.db
        .prepare("SELECT * FROM imports WHERE id=? AND project=? AND actor=?")
        .get(req.params.token, project.id, u.id);
    if (!item) fail(404, "导入预览已失效");
    try {
      if (req.body?.action === "cancel") return { cancelled: true };
      if (req.body?.action !== "import") fail(400, "未知操作");
      return await projects.lock(project.id, async () => {
        const p = await projects.snapshot(project.id),
          result = await require("./eagle.cjs").importPack(
            item.file,
            p,
            u.name,
          );
        for (const aid of result.ids) media.enqueue(project.id, aid, u.name);
        event(project.id, u, "eagle-imported", { count: result.count });
        return result;
      });
    } finally {
      await fs.unlink(item.file).catch(() => {});
      store.db.prepare("DELETE FROM imports WHERE id=?").run(item.id);
    }
  });
  app.post("/api/projects/:project/rpc/:method", async (req) => {
    const method = req.params.method,
      read = ["search", "history"],
      { u, project } = access(req, read.includes(method) ? "viewer" : "editor"),
      b = req.body || {};
    return projects.lock(project.id, async () => {
      const p = await projects.snapshot(project.id);
      let result;
      if (method === "search")
        return projects.search(
          project.id,
          z
            .object({
              text: z.string().max(1000).optional(),
              image: z.string().max(42000000).optional(),
              semantic: bool.optional(),
              category: short.optional(),
              tag: short.optional(),
            })
            .parse(b),
        );
      if (method === "history") return p.library.history(id.parse(b.recordId));
      if (method === "save") {
        const payload = system.parse(b.payload);
        for (const sc of payload.screens)
          for (const im of sc.images)
            await fs
              .access(p.library.assetPath(im))
              .catch(() => fail(400, "图片尚未上传到此项目"));
        result = await p.library.save(
          payload,
          z.array(id).parse(b.parents),
          u.name,
          u.id,
          { merge: !!b.merge },
        );
      } else if (method === "restore") {
        const r = p.library
            .history(id.parse(b.recordId))
            .find((r) => r.id === b.revisionId),
          current = p.library.snapshot.records.find(
            (r) => r.recordId === b.recordId,
          );
        if (!r || !current) fail(404, "历史不存在");
        result = await p.library.save(
          { ...r.payload, deleted: false },
          current.heads,
          u.name,
          u.id,
        );
      } else if (method === "addImage") {
        const data = z
            .object({
              base64: z.string().max(42000000),
              name: z.string().max(1000),
            })
            .parse(b),
          buffer = Buffer.from(data.base64, "base64");
        const png = await require("sharp")(buffer, {
          limitInputPixels: 180000000,
        })
          .png()
          .toBuffer();
        result = await p.library.addImage(png, data.name);
        store.db
          .prepare("INSERT OR IGNORE INTO uploaded_images VALUES(?,?)")
          .run(project.id, result.hash + "." + result.ext);
      } else if (method === "catalogSave") {
        let payload = structuredClone(b.payload);
        const old = currentRows(p).find((r) => r.recordId === payload?.id);
        if (payload.kind === "comment") {
          payload = commentSchema.parse(payload);
          if (
            !projects
              .assets(p)
              .some((a) => a.id === payload.assetId && !a.deleted)
          )
            fail(400, "评论素材不存在");
          if (
            old &&
            old.payload.author &&
            old.payload.author !== u.id &&
            access(req).role !== "admin"
          )
            fail(403, "只能修改自己发布的评论");
          if (
            payload.parentId &&
            !currentRows(p).some(
              (r) =>
                r.recordId === payload.parentId &&
                r.payload.assetId === payload.assetId,
            )
          )
            fail(400, "回复目标不存在");
          for (const aid of payload.attachments)
            if (!projects.assets(p).some((a) => a.id === aid && !a.deleted))
              fail(400, "附件不存在");
          payload.author = old?.payload.author || u.id;
        } else {
          if(payload.kind==='project-settings')fail(400,'请通过项目设置保存');
          p.catalog.validate(payload);
          const allowed = new Set([
            "id",
            "kind",
            "name",
            "folderId",
            "file",
            "type",
            "size",
            "createdAt",
            "tags",
            "rating",
            "status",
            "description",
            "deleted",
            "filter",
            "metadata",
            "previewHash",
            "previewExt",
            "proxy",
            "frames",
            "waveform",
            "mediaWarning",
            "color",
            "custom",
            "document",
            "lut",
          ]);
          if(payload.kind==='folder')for(const key of ['engines','uiFigma','stitchFigma','gm'])allowed.add(key);
          for (const key of Object.keys(payload))
            if (!allowed.has(key)) delete payload[key];
          if (payload.kind === "asset") {
            if (payload.file) {
              const source = old?.payload.file === payload.file
                ? old : !old ? currentRows(p).find(
                  row => row.payload.kind === "asset" && !row.payload.deleted && row.payload.file === payload.file,
                ) : undefined;
              if (!source) fail(400, "请通过上传接口添加或替换文件");
              for (const key of [
                "type",
                "size",
                "metadata",
                "previewHash",
                "previewExt",
                "proxy",
                "frames",
                "waveform",
                "document",
                "lut",
                  ])
                if (
                  JSON.stringify(payload[key]) !==
                  JSON.stringify(old?.payload[key])
                ) {
                  payload[key] = source.payload[key];
                }
            } else if (
              !projects
                .assets(p)
                .some((a) => a.id === payload.id && a.source === "assets")
            )
              fail(400, "系统图片不存在");
          }
        }
        result = await p.catalog.save(
          payload,
          z.array(id).parse(b.parents),
          u.name,
        );
      } else if (method === "catalogPreview") {
        id.parse(b.id);
        return { job: media.enqueue(project.id, b.id, u.name) };
      } else fail(404, "未知操作");
      event(project.id, u, method, { id: result?.recordId || result?.id });
      projects.scheduleIndex();
      return result;
    });
  });
  app.post("/api/projects/:project/upload", async (req) => {
    const { u, project } = access(req, "editor"),
      folder = id.optional().parse(req.query.folder || undefined),
      replace = id.optional().parse(req.query.replace || undefined),
      relative = String(req.query.relative || "");
    if (
      relative.split(/[\\/]/).some((s) => s === ".." || s === ".") ||
      relative.length > 2000
    )
      fail(400, "目录路径无效");
    const tempDir = path.join(dir, "temp", crypto.randomUUID());
    await fs.mkdir(tempDir, { recursive: true });
    const imported = [];
    try {
      for await (const part of req.parts()) {
        if (part.type !== "file") continue;
        const name = path
          .basename(part.filename.replace(/\\/g, "/"))
          .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_");
        if (!name || name.length > 240) fail(400, "文件名无效");
        const temp = path.join(tempDir, name);
        await pipeline(part.file, createWriteStream(temp));
        if (part.file.truncated) fail(413, "文件超出 20 GB 限制");
        const a = await projects.lock(project.id, async () => {
          const p = await projects.snapshot(project.id);
          let destination = folder || "";
          if (relative) {
            for (const segment of relative
              .replace(/\\/g, "/")
              .split("/")
              .filter(Boolean)
              .slice(0, -1)) {
              let f = currentRows(p).find(
                (r) =>
                  r.payload.kind === "folder" &&
                  !r.payload.deleted &&
                  r.payload.name === segment &&
                  (r.payload.folderId || "") === destination,
              );
              if (!f) {
                await p.catalog.save(
                  {
                    id: crypto.randomUUID(),
                    kind: "folder",
                    name: segment,
                    folderId: destination,
                  },
                  [],
                  u.name,
                );
                f = currentRows(p).find(
                  (r) =>
                    r.payload.name === segment &&
                    (r.payload.folderId || "") === destination,
                );
              }
              destination = f.recordId;
            }
          }
          const old =
            replace &&
            currentRows(p).find(
              (r) =>
                r.recordId === replace &&
                r.payload.kind === "asset" &&
                !r.payload.deleted,
            );
          if (replace && !old) fail(404, "被替换素材不存在");
          const item = await p.catalog.importFile(
            temp,
            destination,
            u.name,
            false,
          );
          item.type = classify(name);
          if (old)
            Object.assign(item, {
              id: old.recordId,
              folderId: old.payload.folderId,
              tags: old.payload.tags,
              rating: old.payload.rating,
              status: old.payload.status,
              description: old.payload.description,
            });
          await p.catalog.save(item, old?.heads || [], u.name);
          return item;
        });
        imported.push(a);
        media.enqueue(project.id, a.id, u.name);
        event(project.id, u, replace ? "version-uploaded" : "asset-uploaded", {
          id: a.id,
          name: a.name,
        });
        if (replace) break;
      }
      return { assets: imported };
    } finally {
      await require("./paths.cjs").removeInside(
        path.join(dir, "temp"),
        tempDir,
      );
    }
  });
  app.get("/api/projects/:project/files/:group/:file", async (req, reply) => {
    access(req);
    const p = await projects.snapshot(req.params.project),
      { group, file } = req.params;
    if (
      !/^[a-f0-9]{64}\.[a-z0-9]{1,16}$/.test(file) ||
      !["assets", "media", "preview"].includes(group)
    )
      fail(400, "文件地址无效");
    let valid = false;
    if (group === "assets")
      valid =
        p.library.revisions.some((r) =>
          r.payload.screens.some((sc) =>
            sc.images.some((i) => i.hash + "." + i.ext === file),
          ),
        ) ||
        !!store.db
          .prepare(
            "SELECT file FROM uploaded_images WHERE project=? AND file=?",
          )
          .get(req.params.project, file);
    if (group === "media")
      valid = [...p.catalog.revisions.values()].some(
        (r) => r.payload.file === file,
      );
    if (group === "preview")
      valid = [...p.catalog.revisions.values()].some(
        (r) =>
          r.payload.proxy === file ||
          r.payload.document === file ||
          r.payload.previewHash + "." + (r.payload.previewExt || "jpg") ===
            file ||
          (r.payload.frames || []).some((f) => f.hash + ".jpg" === file),
      );
    if (!valid) fail(404, "文件不属于此项目");
    return sendFile(
      reply,
      await projects.file(p,group,file),
      file,
      req.query.download === "1",
    );
  });
  app.get("/api/projects/:project/assets/:id/file", async (req, reply) => {
    access(req);
    const { p, a } = await asset(req, req.params.id);
    if (req.query.version) fail(404, "版本不存在");
    const variant = req.query.variant || "original";
    if (!["original", "proxy", "preview"].includes(variant))
      fail(400, "预览类型无效");
    const file =
      variant === "proxy"
        ? a.proxy
        : variant === "preview"
          ? a.previewHash + "." + (a.previewExt || "jpg")
          : a.file;
    return sendFile(
      reply,
      await projects.file(p,variant === "original" ? a.source : "preview",file || "missing"),
      a.name,
      req.query.download === "1",
    );
  });
  app.get("/api/projects/:project/events", async (req) => {
    access(req);
    const after = Math.max(0, Number(req.query.after) || 0);
    return store.db
      .prepare(
        "SELECT e.id,e.kind,e.body,e.created,u.name AS actor FROM events e LEFT JOIN users u ON e.actor=u.id WHERE e.project=? AND e.id>? ORDER BY e.id DESC LIMIT 100",
      )
      .all(req.params.project, after)
      .reverse();
  });
  require('./tasks.cjs')({app,access,projects,store});
  app.get("/api/projects/:project/jobs", async (req) => {
    access(req);
    return store.db
      .prepare(
        "SELECT id,kind,state,progress,error,body,created FROM jobs WHERE project=? ORDER BY created DESC LIMIT 200",
      )
      .all(req.params.project);
  });
  app.post("/api/projects/:project/jobs/:id", async (req) => {
    const { u } = access(req, "editor"),
      job = store.db
        .prepare("SELECT * FROM jobs WHERE id=? AND project=?")
        .get(req.params.id, req.params.project);
    if (!job) fail(404, "任务不存在");
    const p=await projects.snapshot(job.project);
    if(p.shared)await p.shared.guard();
    if (req.body?.action === "retry") {
      if(job.state!=='failed')fail(409,'只有失败的任务可以重试');
      store.db.prepare("UPDATE jobs SET state='queued',progress=0,error=NULL WHERE id=?").run(job.id);
      media.queue.push(job.id);void media.pump();return {id:job.id};
    }
    if (req.body?.action === "cancel") {
      if(!['queued','running'].includes(job.state))fail(409,'任务已结束');
      store.db.prepare("UPDATE jobs SET state='cancelled' WHERE id=?").run(job.id);
      return { ok: true };
    }
    fail(400, "未知操作");
  });
  app.get("/api/models", async (req) => {
    const u = user(req);
    if(req.query.project){const p=await projects.open(req.query.project);if(p.shared)return p.shared.features.status();}
    return {
      ...projects.ai.state,
      ...(u.admin ? { path: projects.modelPath(), download: modelDownload.snapshot() } : {}),
    };
  });
  app.post("/api/model-path", async (req) => {
    admin(req);
    if(req.query.project){const p=await projects.open(req.query.project);if(p.shared){if(!local(req))fail(403,'只允许本机配置');return p.shared.features.install(require('./shared-storage.cjs').absolute(req.body?.path));}}
    if (modelDownload.active) fail(409, '请先等待模型下载完成或取消下载');
    const b = z.object({ path: z.string().min(1).max(2000) }).parse(req.body);
    if (!path.isAbsolute(b.path)) fail(400, "请输入模型包的完整路径");
    await fs
      .access(path.join(b.path, "manifest.json"))
      .catch(() => fail(400, "此目录没有 manifest.json"));
    store.db
      .prepare("INSERT OR REPLACE INTO config VALUES(?,?)")
      .run("modelPath", path.resolve(b.path));
    return { path: projects.modelPath() };
  });
  app.post("/api/models/:action", async (req) => {
    admin(req);
    if(req.query.project){const p=await projects.open(req.query.project);if(p.shared){
      const f=p.shared.features;
      if(req.params.action==='download')return f.download.start(req.body?.source||'mirror');
      if(req.params.action==='cancel-download')return f.download.cancel();
      if(req.params.action==='load')return f.load();
      if(req.params.action==='index'){f.paused=false;if(!f.ai.state.ready)return f.load();void f.tick();return f.status();}
      if(req.params.action==='pause'){f.paused=true;return f.status();}
      fail(400,'未知操作');
    }}
    if (req.params.action === 'download') {
      const b = z.object({source:z.enum(['official','mirror']).default('mirror')}).parse(req.body || {});
      return modelDownload.start(b.source);
    }
    if (req.params.action === 'cancel-download') return modelDownload.cancel();
    if (modelDownload.active) fail(409, '请先等待模型下载完成或取消下载');
    if (req.params.action === "load") return projects.loadModels();
    if (req.params.action === "index") return projects.index();
    if (req.params.action === "pause") return projects.ai.call("pause");
    fail(400, "未知操作");
  });
  app.get("/api/projects/:project/shares", async (req) => {
    access(req, "editor");
    return store.db
      .prepare(
        "SELECT id,name,body,revision,revoked,created,password FROM shares WHERE project=?",
      )
      .all(req.params.project)
      .map((s) => ({
        ...s,
        password: !!s.password,
        options: JSON.parse(s.body),
        body: undefined,
        url: "/share/" + s.id,
      }));
  });
  app.post("/api/projects/:project/shares", async (req) => {
    const { u, project } = access(req, "editor"),
      opts = shareSchema.parse(req.body),
      p = await projects.snapshot(project.id);
    if (!selected(p, opts).length) fail(400, "请至少选择一个可用素材");
    const sid = crypto.randomBytes(24).toString("base64url"),
      password = opts.password ? await passwordHash(opts.password) : null;
    delete opts.password;
    store.db
      .prepare(
        "INSERT INTO shares(id,project,name,body,password,created,creator) VALUES(?,?,?,?,?,?,?)",
      )
      .run(
        sid,
        project.id,
        opts.name,
        JSON.stringify(opts),
        password,
        new Date().toISOString(),
        u.id,
      );
    event(project.id, u, "share-created", { id: sid });
    return { id: sid, url: "/share/" + sid };
  });
  app.patch("/api/projects/:project/shares/:id", async (req) => {
    const { u, project } = access(req, "editor"),
      s = store.db
        .prepare("SELECT * FROM shares WHERE id=? AND project=?")
        .get(req.params.id, project.id);
    if (!s) fail(404, "分享不存在");
    if (s.creator !== u.id && access(req).role !== "admin")
      fail(403, "仅创建者或管理员可修改分享");
    const opts = shareSchema.parse(req.body),
      password =
        opts.password === undefined
          ? s.password
          : opts.password
            ? await passwordHash(opts.password)
            : null;
    delete opts.password;
    store.db
      .prepare(
        "UPDATE shares SET name=?,body=?,password=?,revision=revision+1,revoked=? WHERE id=?",
      )
      .run(
        opts.name,
        JSON.stringify(opts),
        password,
        opts.revoked ? 1 : 0,
        s.id,
      );
    event(project.id, u, "share-updated", { id: s.id });
    return { ok: true };
  });
  app.get("/api/shares/:share/info", async (req, reply) => {
    const s = share(req, true);
    return {
      name: s.name,
      brand: s.options.brand,
      locked: !!s.password && req.session.shares?.[s.id] !== s.revision,
      csrf: reply.generateCsrf(),
    };
  });
  app.post(
    "/api/shares/:share/unlock",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req) => {
      const s = share(req, true);
      if (s.password && !(await passwordCheck(req.body?.password, s.password)))
        fail(403, "分享密码不正确");
      req.session.shares = { ...req.session.shares, [s.id]: s.revision };
      return { ok: true };
    },
  );
  app.get("/api/shares/:share", async (req) => {
    const s = share(req),
      p = await projects.snapshot(s.project),
      items = selected(p, s.options);
    return {
      name: s.name,
      options: s.options,
      logo: JSON.parse(
        store.db
          .prepare("SELECT settings FROM projects WHERE id=?")
          .get(s.project).settings,
      ).logo
        ? `/api/shares/${s.id}/logo`
        : null,
      assets: items.map((a) => publicAsset(a, s)),
      attachments: guestAttachments.list(p, s),
      comments: currentRows(p)
        .filter(
          (r) =>
            r.payload.kind === "comment" &&
            !r.payload.deleted &&
            !r.payload.internal &&
            items.some((a) => a.id === r.payload.assetId),
        )
        .map((r) => ({
          id: r.recordId,
          ...r.payload,
          canEdit:
            r.payload.author === "guest_" + s.id + "_" + req.session.guestId,
          author: undefined,
          editor: r.editor,
          updatedAt: r.updatedAt,
        })),
    };
  });
  app.get("/api/shares/:share/assets/:id/file", async (req, reply) => {
    const s = share(req),
      p = await projects.snapshot(s.project);
    const a = selected(p, s.options).find((a) => a.id === req.params.id);
    if (!a) fail(404, "素材未分享");
    if (req.query.version) fail(404, "版本不存在");
    if (req.query.download === "1" && !s.options.download)
      fail(403, "此分享不允许下载");
    if (!s.options.download || s.options.watermark) {
      const file = await media.watermarked(
        p,
        a,
        s.options.watermark,
        s.revision,
      );
      share(req);
      return sendFile(reply, file, a.name, req.query.download === "1");
    }
    return sendFile(
      reply,
      req.query.download !== "1" && (a.document || a.proxy)
        ? path.join(p.cache, "preview", a.document || a.proxy)
        : path.join(p.dir, a.source, a.file),
      a.name,
      req.query.download === "1",
    );
  });
  app.post("/api/shares/:share/comments", async (req) => {
    const s = share(req);
    if (!s.options.comments) fail(403, "未开放评论");
    const b = z
      .object({ ...commentShape, displayName: z.string().min(1).max(100) })
      .parse(req.body);
    if (b.internal) fail(400, "访客评论不能设为内部可见");
    guestAttachments.validate(req, s, b.attachments);
    if (!req.session.guestId) req.session.guestId = crypto.randomUUID();
    return projects.lock(s.project, async () => {
      const p = await projects.snapshot(s.project),
        a = selected(p, s.options).find((a) => a.id === b.assetId);
      if (!a) fail(404, "素材未分享");
      if (
        b.parentId &&
        !currentRows(p).some(
          (r) =>
            r.recordId === b.parentId &&
            r.payload.assetId === a.id &&
            !r.payload.internal,
        )
      )
        fail(400, "回复目标不可用");
      const { displayName, version, ...payload } = b;
      if (version) fail(404, "版本不存在");
      const r = await p.catalog.save(
        {
          ...payload,
          id: crypto.randomUUID(),
          kind: "comment",
          internal: false,
          author: "guest_" + s.id + "_" + req.session.guestId,
        },
        [],
        "访客 · " + displayName,
      );
      store.event(s.project, "", "share-comment", { assetId: a.id });
      return { id: r.recordId };
    });
  });
  app.patch("/api/shares/:share/comments/:id", async (req) => {
    const s = share(req);
    if (!s.options.comments) fail(403, "未开放评论");
    const patch = z
      .object({
        name: z.string().min(1).max(20000).optional(),
        resolved: bool.optional(),
        deleted: bool.optional(),
      })
      .strict()
      .parse(req.body);
    return projects.lock(s.project, async () => {
      const p = await projects.snapshot(s.project),
        row = currentRows(p).find(
          (r) =>
            r.recordId === req.params.id &&
            r.payload.kind === "comment" &&
            !r.payload.deleted &&
            !r.payload.internal,
        );
      if (
        !row ||
        !selected(p, s.options).some((a) => a.id === row.payload.assetId)
      )
        fail(404, "评论不存在");
      if (
        !req.session.guestId ||
        row.payload.author !== "guest_" + s.id + "_" + req.session.guestId
      )
        fail(403, "只能修改此浏览器发布的评论");
      await p.catalog.save({ ...row.payload, ...patch }, row.heads, row.editor);
      store.event(s.project, "", "share-comment-updated", { id: row.recordId });
      return { ok: true };
    });
  });
  app.patch("/api/shares/:share/assets/:id", async (req) => {
    const s = share(req),
      b = z
        .object({
          tags: z.array(z.string().max(80)).max(100).optional(),
          rating: z.number().int().min(0).max(5).optional(),
          status: z.string().max(40).optional(),
          description: z.string().max(10000).optional(),
        })
        .strict()
        .parse(req.body);
    for (const field of Object.keys(b))
      if (!s.options.editFields.includes(field)) fail(403, "未开放此字段编辑");
    return projects.lock(s.project, async () => {
      const p = await projects.snapshot(s.project),
        a = selected(p, s.options).find((a) => a.id === req.params.id);
      if (!a) fail(404, "素材未分享");
      const old = currentRows(p).find((r) => r.recordId === a.id),
        base = old?.payload || { id: a.id, kind: "asset", name: a.name };
      await p.catalog.save({ ...base, ...b }, old?.heads || [], "分享访客");
      return { ok: true };
    });
  });
  app.get("/health", async () => ({
    ok: true,
    application: "quick-interface-team",
    version: require('../package.json').version,
  }));
  app.get("/api/projects/:project/comments-export", async (req, reply) => {
    access(req);
    const p = await projects.snapshot(req.params.project),
      ids = String(req.query.ids || "").split(","),
      assets = projects.assets(p).filter((a) => ids.includes(a.id)),
      format = String(req.query.format || "xlsx");
    if (!assets.length) fail(400, "请选择素材");
    const result = await require("./exports.cjs").commentsExport(
      p,
      assets,
      format,
    );
    reply
      .type(result.mime)
      .header(
        "Content-Disposition",
        `attachment; filename="comments.${format}"`,
      );
    return result.data;
  });
  app.get("/api/projects/:project/export", async (req, reply) => {
    access(req);
    const p = await projects.snapshot(req.params.project),
      ids = String(req.query.ids || "").split(","),
      assets = selected(p, { ids });
    if (!assets.length) fail(400, "请选择素材");
    reply
      .type("application/zip")
      .header("Content-Disposition", 'attachment; filename="materials.zip"');
    return require("./exports.cjs").offlineExport(p, assets);
  });
  app.get("/api/projects/:project/shares/:id/qr", async (req, reply) => {
    access(req, "editor");
    const share = store.db
      .prepare("SELECT id FROM shares WHERE id=? AND project=?")
      .get(req.params.id, req.params.project);
    if (!share) fail(404, "分享不存在");
    const host = req.headers.host;
    if (!/^[a-zA-Z0-9.:[\]-]+$/.test(host)) fail(400, "服务器地址无效");
    return reply
      .type("image/png")
      .send(
        await require("qrcode").toBuffer(
          `${req.protocol}://${host}/share/${share.id}`,
          { width: 400, margin: 2 },
        ),
      );
  });
  app.get("/theme-init.js", async (req, reply) =>
    reply.header("Cache-Control", "no-cache").sendFile("theme-init.js"),
  );
  app.get("/assets/*", async (req, reply) => {
    const file = req.params["*"];
    if (file.includes("..") || file.includes("\\")) fail(400, "无效地址");
    return reply.sendFile("assets/" + file);
  });
  for (const url of ["/", "/share/:share"])
    app.get(url, async (req, reply) =>
      reply
        .header("Cache-Control", "no-store")
        .type("text/html")
        .send(
          (
            await fs.readFile(path.join(root, "dist", "web.html"), "utf8")
          ).replaceAll("./assets/", "/assets/").replace("./theme-init.js", "/theme-init.js"),
        ),
    );
  app.addHook("onClose", async () => {
    await modelDownload.close();
    await media.close();
    await projects.close();
    store.close();
  });
  app.services = { store, projects, media, selected, modelDownload };
  return app;
}
module.exports = { createApp };
