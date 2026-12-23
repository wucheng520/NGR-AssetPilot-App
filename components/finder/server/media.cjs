const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const run = promisify(execFile),
  sharp = require("sharp");
const { inspect } = require("../desktop/media.cjs");
const hash = (b) => crypto.createHash("sha256").update(b).digest("hex");
const imageExt =
  /^(png|jpg|jpeg|jpe|webp|gif|bmp|avif|tif|tiff|heic|heif|svg|psd|psb|ico|icns|crw|cr2|cr3|arw|srf|sr2|nef|nrw|raf|rw2|dng|dcr|k25|kdc|raw|pef|ptx|orf|x3f|mef|mos|3fr|fff|erf|cap|iiq|eip|gpr|rwl|srw)$/;
const videoExt =
  /^(mp4|mov|mkv|avi|webm|m4v|flv|f4v|wmv|asf|3gp|3g2|divx|xvid|mxf|mts|m2ts|mpg|mpeg|vob|hevc|h265|av1|braw)$/;
const audioExt =
  /^(mp3|m4a|aac|wav|flac|ogg|oga|wma|aiff|aif|aifc|opus|amr|ac3|dts|ape|mka|wv|tta)$/;
const classify = (name) =>
  imageExt.test(path.extname(name).slice(1).toLowerCase())
    ? "image"
    : videoExt.test(path.extname(name).slice(1).toLowerCase())
      ? "video"
      : audioExt.test(path.extname(name).slice(1).toLowerCase())
        ? "audio"
        : "attachment";
function ff(root, args, opts = {}) {
  return run(
    require("./environment.cjs").mediaTool("ffmpeg"),
    [
      "-v",
      "error",
      "-nostdin",
      "-threads",
      "2",
      "-protocol_whitelist",
      "file,pipe",
      ...args,
    ],
    {
      windowsHide: true,
      timeout: 900000,
      maxBuffer: 16 * 1024 * 1024,
      ...opts,
    },
  );
}
async function imagePreview(file, ext) {
  try {
    return await sharp(file, { limitInputPixels: 180000000 })
      .rotate()
      .resize(1600, 1600, { fit: "inside", withoutEnlargement: true })
      .png()
      .toBuffer();
  } catch (error) {
    if (!imageExt.test(ext)) throw error;
    const temp = path.join(
      require("node:os").tmpdir(),
      "quick-preview-" + crypto.randomUUID() + ".png",
    );
    try {
      await run(
        require("./environment.cjs").python(),
        ["-B", path.join(__dirname, "preview_image.py"), file, temp],
        { windowsHide: true, timeout: 120000, maxBuffer: 1024 * 1024 },
      );
      return await fs.readFile(temp);
    } finally {
      await fs.unlink(temp).catch(() => {});
    }
  }
}
class MediaQueue {
  constructor(store, projects, root) {
    this.store = store;
    this.projects = projects;
    this.root = root;
    this.queue = [];
    this.running = false;
    this.stopping = false;
    store.db
      .prepare(
        "UPDATE jobs SET state='failed',error='服务重启中断，可重试' WHERE state IN ('queued','running')",
      )
      .run();
  }
  enqueue(project, assetId, actor) {
    const id = crypto.randomUUID();
    this.store.db
      .prepare(
        "INSERT INTO jobs(id,project,kind,body,state,created) VALUES(?,?,?,?,?,?)",
      )
      .run(
        id,
        project,
        "preview",
        JSON.stringify({ assetId, actor }),
        "queued",
        new Date().toISOString(),
      );
    this.queue.push(id);
    void this.pump();
    return id;
  }
  async pump() {
    if (this.running || this.stopping) return;
    this.running = true;
    while (this.queue.length && !this.stopping) {
      const id = this.queue.shift(),
        job = this.store.db.prepare("SELECT * FROM jobs WHERE id=?").get(id);
      if (job.state === "cancelled") continue;
      this.store.db
        .prepare("UPDATE jobs SET state='running',progress=0.1 WHERE id=?")
        .run(id);
      try {
        const { assetId, actor } = JSON.parse(job.body);
        await this.process(job.project, assetId, actor, id);
        if (
          this.store.db.prepare("SELECT state FROM jobs WHERE id=?").get(id)
            .state !== "cancelled"
        )
          this.store.db
            .prepare("UPDATE jobs SET state='complete',progress=1 WHERE id=?")
            .run(id);
      } catch (e) {
        this.store.db
          .prepare("UPDATE jobs SET state='failed',error=? WHERE id=? AND state!='cancelled'")
          .run(String(e.message).slice(0, 1000), id);
      }
      this.store.event(job.project, "", "media-job", { id });
    }
    this.running = false;
  }
  async process(project, assetId, actor, jobId) {
    const p = await this.projects.snapshot(project),
      a = this.projects.assets(p).find((a) => a.id === assetId && !a.deleted);
    if (!a || a.source !== "media") throw Error("素材已删除");
    if(p.migrating)throw Error('项目正在复制，完成后可重试预览');
    await p.shared?.guard();
    const file = p.catalog.filePath(a.file),
      dir = path.join(p.cache, "preview"),
      ext = path.extname(file).slice(1),
      out = {};
    await fs.mkdir(dir, { recursive: true });
    if (a.type === "image") {
      const b = await imagePreview(file, ext),
        h = hash(b);
      await fs.writeFile(path.join(dir, h + ".png"), b);
      out.previewHash = h;
      out.previewExt = "png";
      const m = await sharp(file)
        .metadata()
        .catch(() => sharp(b).metadata());
      out.metadata = { width: m.width, height: m.height };
      const stats = await sharp(b).stats();
      out.color = [[stats.dominant.r, stats.dominant.g, stats.dominant.b]];
    } else if (["video", "audio"].includes(a.type)) {
      Object.assign(
        out,
        await inspect(file, a.type, dir, {
          ffmpeg: require("./environment.cjs").mediaTool("ffmpeg"),
          ffprobe: require("./environment.cjs").mediaTool("ffprobe"),
        }),
      );
      if (a.type === "video") {
        const proxy = hash(a.file + "proxy-v1") + ".mp4",
          target = path.join(dir, proxy);
        await ff(this.root, [
          "-i",
          file,
          "-map",
          "0:v:0",
          "-map",
          "0:a?",
          "-vf",
          "scale=1280:720:force_original_aspect_ratio=decrease:force_divisible_by=2",
          "-c:v",
          "libx264",
          "-preset",
          "veryfast",
          "-crf",
          "25",
          "-c:a",
          "aac",
          "-b:a",
          "128k",
          "-movflags",
          "+faststart",
          "-y",
          target,
        ]);
        out.proxy = proxy;
        out.frames = [];
        const duration = out.metadata?.duration || 1,
          step = Math.max(2, duration / 120);
        for (
          let time = 0;
          time < Math.max(0.01, duration - 0.1);
          time += step
        ) {
          if (
            this.store.db
              .prepare("SELECT state FROM jobs WHERE id=?")
              .get(jobId).state === "cancelled"
          )
            return;
          const temp = path.join(dir, crypto.randomUUID() + ".jpg");
          try {
            await ff(
              this.root,
              [
                "-ss",
                String(time),
                "-i",
                target,
                "-frames:v",
                "1",
                "-vf",
                "scale=640:-2",
                "-pix_fmt",
                "yuvj420p",
                "-y",
                temp,
              ],
              { timeout: 60000 },
            );
            const b = await fs.readFile(temp),
              h = hash(b);
            await fs.rename(temp, path.join(dir, h + ".jpg")).catch(() => {});
            out.frames.push({ hash: h, time });
          } finally {
            await fs.unlink(temp).catch(() => {});
          }
          this.store.db
            .prepare("UPDATE jobs SET progress=? WHERE id=?")
            .run(0.3 + (0.6 * time) / duration, jobId);
        }
      } else {
        const proxy = hash(a.file + "audio-v1") + ".mp3";
        await ff(this.root, [
          "-i",
          file,
          "-vn",
          "-c:a",
          "libmp3lame",
          "-b:a",
          "160k",
          "-y",
          path.join(dir, proxy),
        ]);
        out.proxy = proxy;
      }
      if (a.type === "video" && !out.previewHash && out.frames?.length)
        out.previewHash = out.frames[0].hash;
      if (out.metadata?.audioCodec) {
        const { stdout } = await ff(
          this.root,
          [
            "-i",
            file,
            "-vn",
            "-ac",
            "1",
            "-ar",
            "1000",
            "-f",
            "s16le",
            "pipe:1",
          ],
          { encoding: "buffer", maxBuffer: 64 * 1024 * 1024 },
        );
        const step = Math.max(1, Math.floor(stdout.length / 2 / 2000)),
          peaks = [];
        for (let i = 0; i + 1 < stdout.length; i += step * 2) {
          let peak = 0;
          for (let j = i; j < Math.min(stdout.length - 1, i + step * 2); j += 2)
            peak = Math.max(peak, Math.abs(stdout.readInt16LE(j)) / 32768);
          peaks.push(peak);
        }
        out.waveform = peaks;
      }
    } else if (
      [
        "doc",
        "docx",
        "xls",
        "xlsx",
        "ppt",
        "pptx",
        "odt",
        "ods",
        "odp",
        "rtf",
      ].includes(ext)
    ) {
      const office =
          process.env.QUICK_LIBREOFFICE ||
          "C:/Program Files/LibreOffice/program/soffice.exe",
        profile = path.join(p.cache, "office-profile"),
        user = path.join(profile, "user");
      await fs.mkdir(user, { recursive: true });
      await fs.writeFile(
        path.join(user, "registrymodifications.xcu"),
        '<?xml version="1.0"?><oor:items xmlns:oor="http://openoffice.org/2001/registry"><item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop></item><item oor:path="/org.openoffice.Office.Common/Load"><prop oor:name="UpdateMode" oor:op="fuse"><value>0</value></prop></item></oor:items>',
      );
      await run(
        office,
        [
          "-env:UserInstallation=" +
            require("node:url").pathToFileURL(profile).href,
          "--headless",
          "--nologo",
          "--nodefault",
          "--norestore",
          "--convert-to",
          "pdf",
          "--outdir",
          dir,
          file,
        ],
        { windowsHide: true, timeout: 180000, maxBuffer: 1024 * 1024 },
      );
      const pdf = path.basename(file, path.extname(file)) + ".pdf";
      await fs.access(path.join(dir, pdf));
      out.document = pdf;
    } else if (["cube", "3dl"].includes(ext)) {
      const source = path.join(dir, "lut-source.png"),
        target = path.join(dir, hash(a.file + "lut") + ".png"),
        w = 480,
        h = 240,
        bytes = Buffer.alloc(w * h * 3);
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 3;
          bytes[i] = (x / w) * 255;
          bytes[i + 1] = (y / h) * 255;
          bytes[i + 2] = (1 - x / w) * 255;
        }
      await sharp(bytes, { raw: { width: w, height: h, channels: 3 } })
        .png()
        .toFile(source);
      await ff(this.root, [
        "-i",
        source,
        "-vf",
        `lut3d=file='${file.replace(/\\/g, "/").replace(":", "\\:")}'`,
        "-frames:v",
        "1",
        "-y",
        target,
      ]);
      out.previewHash = path.basename(target, ".png");
      out.previewExt = "png";
      out.lut = true;
    } else return;
    await p.shared?.publishPreviews(out);
    await this.projects.lock(project, async () => {
      await p.catalog.scan();
      const row = p.catalog.snapshot.records.find(
        (r) => r.recordId === assetId,
      );
      if (!row || row.payload.file !== a.file || row.payload.deleted) return;
      delete out.mediaWarning;
      if(p.migrating)throw Error('项目正在复制，完成后可重试预览');
      await p.catalog.save(
        { ...row.payload, ...out, mediaWarning: "" },
        row.heads,
        actor,
      );
    });
    this.projects.scheduleIndex();
  }
  async watermarked(p, a, text, revision) {
    const file = path.join(p.dir, a.source, a.file),
      key = hash(a.file + text + revision + "wm-v1"),
      dir = path.join(p.cache, "share");
    await fs.mkdir(dir, { recursive: true });
    if (a.document || path.extname(a.file).toLowerCase() === ".pdf") {
      const target = path.join(dir, key + ".pdf");
      try {
        await fs.access(target);
        return target;
      } catch {}
      const { PDFDocument, rgb } = require("pdf-lib"),
        original = await PDFDocument.load(
          await fs.readFile(
            a.document ? path.join(p.cache, "preview", a.document) : file,
          ),
        ),
        doc = await PDFDocument.create();
      doc.registerFontkit(require("@pdf-lib/fontkit"));
      const font = await doc.embedFont(
        await fs.readFile("C:/Windows/Fonts/simhei.ttf"),
        { subset: true },
      );
      for (const page of await doc.embedPages(original.getPages())) {
        const output = doc.addPage([page.width, page.height]);
        output.drawPage(page);
        output.drawRectangle({
          x: 0,
          y: 0,
          width: page.width,
          height: 36,
          color: rgb(0.1, 0.1, 0.1),
          opacity: 0.55,
        });
        output.drawText(text || "仅供审阅", {
          x: 16,
          y: 12,
          size: 14,
          font,
          color: rgb(1, 1, 1),
        });
      }
      await fs.writeFile(target, await doc.save());
      return target;
    }
    const target = path.join(
      dir,
      key +
        (a.type === "video" ? ".mp4" : a.type === "audio" ? ".mp3" : ".png"),
    );
    try {
      await fs.access(target);
      return target;
    } catch {}
    if (a.type === "image") {
      const base = await imagePreview(file, path.extname(file).slice(1)),
        m = await sharp(base).metadata(),
        escaped = (text || "仅供审阅").replace(
          /[&<>"']/g,
          (c) =>
            ({
              "&": "&amp;",
              "<": "&lt;",
              ">": "&gt;",
              '"': "&quot;",
              "'": "&apos;",
            })[c],
        );
      const svg = Buffer.from(
        `<svg width="${m.width}" height="${m.height}"><rect y="${m.height - 56}" width="100%" height="56" fill="#000" opacity=".45"/><text x="20" y="${m.height - 20}" font-size="22" fill="white" font-family="Microsoft YaHei">${escaped}</text></svg>`,
      );
      await sharp(base)
        .composite([{ input: svg }])
        .png()
        .toFile(target);
    } else if (a.type === "video") {
      const textFile = path.join(dir, key + ".txt");
      await fs.writeFile(textFile, text || "仅供审阅");
      const escaped = textFile.replace(/\\/g, "/").replace(":", "\\:");
      await ff(this.root, [
        "-i",
        file,
        "-vf",
        `scale=960:-2,drawtext=fontfile='C\\:/Windows/Fonts/msyh.ttc':textfile='${escaped}':fontsize=22:fontcolor=white:box=1:boxcolor=black@0.4:x=20:y=h-50`,
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "26",
        "-c:a",
        "aac",
        "-movflags",
        "+faststart",
        "-y",
        target,
      ]);
    } else if (a.type === "audio") {
      await ff(this.root, [
        "-i",
        file,
        "-vn",
        "-c:a",
        "libmp3lame",
        "-b:a",
        "96k",
        "-y",
        target,
      ]);
    } else
      throw Object.assign(Error("此类型只支持允许下载的分享"), {
        statusCode: 403,
      });
    return target;
  }
  async close() {
    this.stopping = true;
    while (this.running) await new Promise((r) => setTimeout(r, 100));
  }
}
module.exports = { MediaQueue, classify, imagePreview };
