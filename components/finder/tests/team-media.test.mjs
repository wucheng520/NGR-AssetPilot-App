import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createRequire } from "node:module";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const require = createRequire(import.meta.url),
  run = promisify(execFile),
  { createApp } = require("../server/app.cjs"),
  sharp = require("sharp");
test("媒体队列生成视频代理、逐段抽帧、音频波形和文档预览；导出 PDF/XLSX/EDL/XML", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "quick-media-")),
    app = await createApp({ dataDir: dir, setupToken: "test" });
  t.after(async () => {
    await app.close();
    await require("../server/paths.cjs").removeInside(os.tmpdir(), dir);
  });
  const u = await app.services.store.createUser({
      username: "test",
      name: "验收管理员",
      password: "test-pass-123",
      admin: true,
    }),
    created = await app.services.projects.create("媒体验收", u),
    p = await app.services.projects.open(created.id);
  const video = path.join(dir, "test.webm"),
    audio = path.join(dir, "test.wav"),
    image = path.join(dir, "test.png");
  await sharp({
    create: { width: 400, height: 240, channels: 3, background: "#3b79aa" },
  })
    .png()
    .toFile(image);
  await run(
    path.resolve("media-tools/ffmpeg.exe"),
    [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=320x180:rate=24",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:sample_rate=44100",
      "-t",
      "2",
      "-c:v",
      "libvpx-vp9",
      "-c:a",
      "libopus",
      "-y",
      video,
    ],
    { windowsHide: true },
  );
  await run(
    path.resolve("media-tools/ffmpeg.exe"),
    [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=660:sample_rate=44100",
      "-t",
      "2",
      "-y",
      audio,
    ],
    { windowsHide: true },
  );
  const assets = [];
  for (const file of [video, audio, image]) {
    const a = await p.catalog.importFile(file, "", u.name);
    assets.push(a);
    app.services.media.enqueue(p.id, a.id, u.name);
  }
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline && app.services.media.running)
    await new Promise((r) => setTimeout(r, 100));
  const jobs = app.services.store.db
    .prepare("SELECT state,error FROM jobs")
    .all();
  assert.ok(
    jobs.every((j) => j.state === "complete"),
    JSON.stringify(jobs),
  );
  await p.catalog.scan();
  const all = app.services.projects.assets(p),
    v = all.find((a) => a.id === assets[0].id),
    a = all.find((a) => a.id === assets[1].id);
  assert.ok(v.proxy && v.frames.length >= 1 && v.waveform.length > 0);
  assert.ok(a.proxy && a.waveform.length > 0);
  await fs.access(path.join(p.cache, "preview", v.proxy));
  const wm = await app.services.media.watermarked(p, v, "媒体验收水印", 1);
  assert.ok((await fs.stat(wm)).size > 1000);
  const img = all.find((a) => a.id === assets[2].id);
  await p.catalog.save(
    {
      id: "review-note",
      kind: "comment",
      assetId: img.id,
      name: "检查主按钮对比度",
      marks: [
        {
          tool: "rect",
          color: "#ff5555",
          points: [
            [0.2, 0.2],
            [0.8, 0.8],
          ],
        },
      ],
      internal: true,
      resolved: false,
    },
    [],
    u.name,
  );
  const { commentsExport, offlineExport } = require("../server/exports.cjs");
  const xlsx = await commentsExport(p, [img], "xlsx");
  const wb = new (require("exceljs").Workbook)();
  await wb.xlsx.load(xlsx.data);
  assert.equal(wb.worksheets[0].getCell("H2").value, "检查主按钮对比度");
  const pdf = await commentsExport(p, [img], "pdf");
  assert.equal(pdf.data.subarray(0, 5).toString(), "%PDF-");
  assert.ok(
    (await require("pdf-lib").PDFDocument.load(pdf.data)).getPageCount() > 0,
  );
  for (const format of ["edl", "xml", "csv"])
    assert.ok(
      (await commentsExport(p, [img], format)).data
        .toString()
        .includes("检查主按钮对比度"),
    );
  const archive = [];
  for await (const chunk of offlineExport(p, [img])) archive.push(chunk);
  assert.equal(Buffer.concat(archive).subarray(0, 2).toString(), "PK");
  const book = new (require("exceljs").Workbook)();
  book.addWorksheet("测试").addRow(["任务系统", "GM OpenQuest"]);
  const file = path.join(dir, "表格.xlsx");
  await book.xlsx.writeFile(file);
  const doc = await p.catalog.importFile(file, "", u.name);
  app.services.media.enqueue(p.id, doc.id, u.name);
  const until = Date.now() + 60000;
  while (Date.now() < until && app.services.media.running)
    await new Promise((r) => setTimeout(r, 100));
  await p.catalog.scan();
  const result = app.services.projects.assets(p).find((a) => a.id === doc.id);
  assert.ok(
    result.document,
    JSON.stringify(
      app.services.store.db.prepare("SELECT state,error FROM jobs").all(),
    ),
  );
});
test("EaglePack 识别目录和字段，并拒绝目录穿越", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "quick-eagle-"));
  t.after(() => require("../server/paths.cjs").removeInside(os.tmpdir(), dir));
  const { openPack } = require("../server/eagle.cjs"),
    { ZipArchive } = require("archiver");
  const stream = new ZipArchive(),
    chunks = [];
  stream.on("data", (b) => chunks.push(b));
  stream.append(
    JSON.stringify({
      folders: [{ id: "F1", name: "图标", children: [] }],
      images: [
        {
          id: "I1",
          name: "设计",
          ext: "png",
          folders: ["F1"],
          tags: ["UI"],
          star: 4,
        },
      ],
    }),
    { name: "pack.json" },
  );
  stream.append(Buffer.from([1, 2, 3]), { name: "I1.info/设计.png" });
  await stream.finalize();
  const file = path.join(dir, "valid.eaglepack");
  await fs.writeFile(file, Buffer.concat(chunks));
  const pack = await openPack(file);
  assert.equal(pack.items.length, 1);
  assert.equal(pack.items[0].meta.star, 4);
  assert.equal(pack.headers[0].folders[0].name, "图标");
  pack.zip.close();
  // Construct unsafe entry names in a ZIP central directory without relying on archiver's path sanitization.
  const bytes = Buffer.concat(chunks),
    unsafe = Buffer.from(bytes);
  const from = Buffer.from("I1.info/设计.png"),
    to = Buffer.from("../evil/设计.png");
  assert.equal(from.length, to.length);
  let offset = 0;
  while ((offset = unsafe.indexOf(from, offset)) >= 0) {
    to.copy(unsafe, offset);
    offset += to.length;
  }
  const bad = path.join(dir, "bad.eaglepack");
  await fs.writeFile(bad, unsafe);
  await assert.rejects(openPack(bad), /invalid relative path|不安全/);
});
