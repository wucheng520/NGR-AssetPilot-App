import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url),
  { createApp } = require("../server/app.cjs");
test("团队服务器：鉴权、CSRF、项目隔离、成员撤权、分享与历史权限", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "quick-team-")),
    app = await createApp({ dataDir: dir, setupToken: "test-setup-key" });
  t.after(async () => {
    await app.close();
    await require("../server/paths.cjs").removeInside(os.tmpdir(), dir);
  });
  function client() {
    let cookie = "",
      csrf = "";
    return async (method, url, body, headers = {}) => {
      const res = await app.inject({
        method,
        url,
        payload: body,
        headers: { cookie, "x-csrf-token": csrf, ...headers },
      });
      for (const c of res.cookies)
        if (c.name === "quick.sid")
          cookie = c.name + "=" + encodeURIComponent(c.value);
      let data;
      try {
        data = res.json();
      } catch {
        data = res.body;
      }
      if (data.csrf) csrf = data.csrf;
      return {
        status: res.statusCode,
        data,
        headers: res.headers,
        raw: res.rawPayload,
      };
    };
  }
  const owner = client(),
    viewer = client(),
    outsider = client(),
    guest = client();
  await owner("GET", "/api/session");
  assert.equal(
    (
      await owner("POST", "/api/setup", {
        token: "test-setup-key",
        username: "admin",
        name: "管理员",
        password: "test-password-123",
        demo: false,
      })
    ).status,
    200,
  );
  const p = (await owner("POST", "/api/projects", { name: "项目 A" })).data,
    privateP = (await owner("POST", "/api/projects", { name: "项目 B" })).data;
  const v = (
    await owner("POST", "/api/users", {
      username: "viewer",
      name: "观察者",
      password: "test-password-123",
    })
  ).data;
  await owner("POST", "/api/users", {
    username: "outside",
    name: "外部成员",
    password: "test-password-123",
  });
  await owner("PUT", `/api/projects/${p.id}/members/${v.id}`, {
    role: "viewer",
  });
  await viewer("GET", "/api/session");
  assert.equal(
    (
      await viewer("POST", "/api/login", {
        username: "viewer",
        password: "test-password-123",
      })
    ).status,
    200,
  );
  await outsider("GET", "/api/session");
  await outsider("POST", "/api/login", {
    username: "outside",
    password: "test-password-123",
  });
  assert.equal((await viewer("GET", `/api/projects/${p.id}/boot`)).status, 200);
  assert.equal(
    (await viewer("GET", `/api/projects/${privateP.id}/boot`)).status,
    403,
  );
  assert.equal(
    (await outsider("GET", `/api/projects/${p.id}/catalog`)).status,
    403,
  );
  const folder = { id: "folder1", kind: "folder", name: "美术", folderId: "" };
  assert.equal(
    (
      await viewer("POST", `/api/projects/${p.id}/rpc/catalogSave`, {
        payload: folder,
        parents: [],
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await owner(
        "POST",
        `/api/projects/${p.id}/rpc/catalogSave`,
        { payload: folder, parents: [] },
        { "x-csrf-token": "" },
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await owner(
        "POST",
        `/api/projects/${p.id}/rpc/catalogSave`,
        { payload: folder, parents: [] },
        { origin: "http://evil.example" },
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await owner("POST", `/api/projects/${p.id}/rpc/catalogSave`, {
        payload: folder,
        parents: [],
      })
    ).status,
    200,
  );
  const png = await require("sharp")({
    create: { width: 80, height: 60, channels: 3, background: "#4477cc" },
  })
    .png()
    .toBuffer();
  const project = await app.services.projects.open(p.id),
    source = path.join(dir, "sample.png");
  await fs.writeFile(source, png);
  const asset = await project.catalog.importFile(source, "folder1", "管理员");
  const comment = {
    id: "comment1",
    kind: "comment",
    name: "内部评审，不对外",
    assetId: asset.id,
    internal: true,
  };
  assert.equal(
    (
      await owner("POST", `/api/projects/${p.id}/rpc/catalogSave`, {
        payload: comment,
        parents: [],
      })
    ).status,
    200,
  );
  const opts = {
    name: "评审",
    ids: [asset.id],
    password: "share-pass-123",
    download: false,
    comments: true,
    versions: false,
    metadata: false,
    watermark: "测试水印",
  };
  const created = await owner("POST", `/api/projects/${p.id}/shares`, opts);
  assert.equal(created.status, 200, JSON.stringify(created.data));
  const sid = created.data.id;
  await guest("GET", `/api/shares/${sid}/info`);
  assert.equal((await guest("GET", `/api/shares/${sid}`)).status, 401);
  assert.equal(
    (await guest("POST", `/api/shares/${sid}/unlock`, { password: "wrong" }))
      .status,
    403,
  );
  assert.equal(
    (
      await guest("POST", `/api/shares/${sid}/unlock`, {
        password: "share-pass-123",
      })
    ).status,
    200,
  );
  const boundary = "quick-upload-boundary";
  const multipart = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="reference.png"\r\nContent-Type: image/png\r\n\r\n`,
    ),
    png,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  assert.equal((await viewer('POST',`/api/projects/${p.id}/logo`,multipart,{'content-type':`multipart/form-data; boundary=${boundary}`})).status,403);
  assert.equal((await owner('POST',`/api/projects/${p.id}/logo`,multipart,{'content-type':`multipart/form-data; boundary=${boundary}`})).status,200);
  assert.equal((await owner('GET',`/api/projects/${p.id}/logo`)).status,200);
  assert.equal((await outsider('GET',`/api/projects/${p.id}/logo`)).status,403);
  const upload = await guest(
    "POST",
    `/api/shares/${sid}/attachments`,
    multipart,
    { "content-type": `multipart/form-data; boundary=${boundary}` },
  );
  assert.equal(upload.status, 200, JSON.stringify(upload.data));
  const stranger = client();
  await stranger("GET", `/api/shares/${sid}/info`);
  await stranger("POST", `/api/shares/${sid}/unlock`, {
    password: "share-pass-123",
  });
  assert.equal(
    (await stranger("GET", `/api/shares/${sid}/attachments/${upload.data.id}`))
      .status,
    404,
  );
  assert.equal(
    (
      await stranger("POST", `/api/shares/${sid}/comments`, {
        assetId: asset.id,
        name: "盗用附件",
        displayName: "他人",
        attachments: [upload.data.id],
      })
    ).status,
    403,
  );
  const shared = await guest("GET", `/api/shares/${sid}`);
  assert.equal((await guest('GET',`/api/shares/${sid}/logo`)).status,200);
  assert.equal(shared.status, 200);
  assert.equal(shared.data.comments.length, 0);
  assert.equal(shared.data.assets[0].file, undefined);
  assert.equal(shared.data.assets[0].metadata, undefined);
  assert.equal(
    (
      await guest("POST", `/api/shares/${sid}/comments`, {
        assetId: asset.id,
        name: "请参考附件",
        displayName: "客户",
        attachments: [upload.data.id],
      })
    ).status,
    200,
  );
  assert.equal(
    (await stranger("GET", `/api/shares/${sid}/attachments/${upload.data.id}`))
      .status,
    200,
  );
  assert.equal(
    (await guest("GET", `/api/shares/${sid}`)).data.attachments.length,
    1,
  );

  assert.equal(
    (
      await guest(
        "GET",
        `/api/shares/${sid}/assets/${asset.id}/file?download=1`,
      )
    ).status,
    403,
  );
  const preview = await guest(
    "GET",
    `/api/shares/${sid}/assets/${asset.id}/file`,
  );
  assert.equal(preview.status, 200, preview.data);
  assert.notDeepEqual(preview.raw, png);
  assert.equal(
    (await guest("GET", `/api/shares/${sid}/assets/${asset.id}/versions`))
      .status,
    404,
  );
  assert.equal(
    (await guest("GET", `/api/projects/${p.id}/files/media/${asset.file}`))
      .status,
    401,
  );
  assert.equal(
    (
      await viewer(
        "GET",
        `/api/projects/${p.id}/files/media/${asset.file}`,
        undefined,
        { range: "bytes=0-15" },
      )
    ).status,
    206,
  );
  assert.equal(
    (
      await guest("POST", `/api/shares/${sid}/comments`, {
        assetId: asset.id,
        name: "请调整颜色",
        displayName: "客户",
        marks: [],
        time: 1,
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await guest("PATCH", `/api/shares/${sid}/assets/${asset.id}`, {
        rating: 5,
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await owner("PATCH", `/api/projects/${p.id}/shares/${sid}`, {
        ...opts,
        revoked: true,
      })
    ).status,
    200,
  );
  assert.equal(
    (await guest("GET", `/api/shares/${sid}/assets/${asset.id}/file`)).status,
    404,
  );
  await owner("PUT", `/api/projects/${p.id}/members/${v.id}`, { role: null });
  assert.equal(
    (await viewer("GET", `/api/projects/${p.id}/files/media/${asset.file}`))
      .status,
    403,
  );
  await owner('PATCH','/api/users/'+v.id,{password:'new-password-456'});
  assert.equal((await viewer('GET','/api/projects')).status,401);
  const oldRevision = project.catalog.snapshot.records.find(row => row.recordId === asset.id);
  const replacementFile=path.join(dir,'replacement.png');await fs.writeFile(replacementFile,await require('sharp')({create:{width:90,height:60,channels:3,background:'#33cc66'}}).png().toBuffer());const replacement=await project.catalog.importFile(replacementFile,'folder1','管理员',false);
  await project.catalog.save({...asset,file:replacement.file},project.catalog.snapshot.records.find(r=>r.recordId===asset.id).heads,'管理员');
  assert.notEqual((await owner("POST", `/api/projects/${p.id}/rpc/catalogVersion`, {
    id: asset.id, revisionId: oldRevision.revisionId, action: "restore",
  })).status, 200);
  assert.equal(project.catalog.snapshot.records.find(r => r.recordId === asset.id).payload.file, replacement.file);
  const first = await owner("POST", `/api/projects/${p.id}/rpc/catalogSave`, {
    payload: { ...folder, name: "修改 A" },
    parents: project.catalog.snapshot.records.find(
      (r) => r.recordId === "folder1",
    ).heads,
  });
  assert.equal(first.status, 200);
  assert.notEqual(
    (
      await owner("POST", `/api/projects/${p.id}/rpc/catalogSave`, {
        payload: { ...folder, name: "覆盖" },
        parents: [],
      })
    ).status,
    200,
  );
});
