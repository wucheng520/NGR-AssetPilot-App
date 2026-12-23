const fs = require("node:fs/promises");
const path = require("node:path");
const { PassThrough } = require("node:stream");
const ExcelJS = require("exceljs");
const { PDFDocument, rgb } = require("pdf-lib");
const escapeXML = (value) =>
  String(value || "").replace(
    /[<>&"']/g,
    (c) =>
      ({
        "<": "&lt;",
        ">": "&gt;",
        "&": "&amp;",
        '"': "&quot;",
        "'": "&apos;",
      })[c],
  );
const safeName = (name) =>
  String(name)
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
    .slice(0, 200) || "附件";
const csv = (value) =>
  '"' +
  String(value ?? "")
    .replace(/^[=+@-]/, "'$&")
    .replaceAll('"', '""') +
  '"';
function timecode(seconds, fps = 30) {
  let n = Math.max(0, Math.round(seconds * fps));
  const f = n % fps;
  n = Math.floor(n / fps);
  const s = n % 60;
  n = Math.floor(n / 60);
  const m = n % 60,
    h = Math.floor(n / 60);
  return [h, m, s, f].map((n) => String(n).padStart(2, "0")).join(":");
}
async function commentsExport(p, assets, format) {
  const selected = new Map(assets.map((a) => [a.id, a])),
    comments = p.catalog.snapshot.records.filter(
      (r) =>
        r.payload.kind === "comment" &&
        !r.payload.deleted &&
        selected.has(r.payload.assetId),
    );
  const rows = comments.map((r) => {
    const c = r.payload,
      a = selected.get(c.assetId);
    return [
      a.name,
      r.editor,
      r.createdAt || r.updatedAt,
      c.time ?? "",
      c.version || "",
      c.internal ? "内部" : "公开",
      c.resolved ? "已解决" : "待解决",
      c.name,
      (c.marks || []).length,
      c.parentId || "",
    ];
  });
  const columns = [
    "素材",
    "评论者",
    "时间",
    "位置（秒）",
    "版本",
    "可见范围",
    "处理状态",
    "评论内容",
    "标注数量",
    "回复目标",
  ];
  if (format === "csv")
    return {
      data: Buffer.from(
        "\ufeff" +
          [columns, ...rows].map((row) => row.map(csv).join(",")).join("\r\n"),
      ),
      mime: "text/csv; charset=utf-8",
    };
  if (format === "xlsx") {
    const book = new ExcelJS.Workbook();
    book.creator = "快速找界面";
    const sheet = book.addWorksheet("审阅评论");
    sheet.columns = columns.map((header, i) => ({
      header,
      key: String(i),
      width: i === 7 ? 70 : i === 0 ? 30 : 22,
    }));
    sheet.addRows(rows);
    sheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
    sheet.getRow(1).fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF25354A" },
    };
    sheet.eachRow((row) => {
      row.alignment = { vertical: "top", wrapText: true };
    });
    sheet.autoFilter = { from: "A1", to: "J1" };
    return {
      data: Buffer.from(await book.xlsx.writeBuffer()),
      mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    };
  }
  if (format === "pdf") {
    const doc = await PDFDocument.create();
    doc.registerFontkit(require("@pdf-lib/fontkit"));
    const font = await doc.embedFont(
      await fs.readFile("C:/Windows/Fonts/simhei.ttf"),
      { subset: true },
    );
    let page = doc.addPage([595, 842]),
      y = 800;
    const line = (value, size = 11) => {
      const chars = [...String(value || "")];
      let text = "";
      for (const ch of chars) {
        if (ch === "\n" || font.widthOfTextAtSize(text + ch, size) > 510) {
          if (y < 45) {
            page = doc.addPage([595, 842]);
            y = 800;
          }
          page.drawText(text, {
            x: 42,
            y,
            size,
            font,
            color: rgb(0.15, 0.18, 0.23),
          });
          y -= size + 7;
          text = ch === "\n" ? "" : ch;
        } else text += ch;
      }
      if (text) {
        if (y < 45) {
          page = doc.addPage([595, 842]);
          y = 800;
        }
        page.drawText(text, { x: 42, y, size, font });
        y -= size + 7;
      }
    };
    line("素材审阅报告", 20);
    line("导出时间：" + new Date().toLocaleString("zh-CN"));
    line("共 " + rows.length + " 条评论");
    y -= 15;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i],
        c = comments[i].payload,
        a = selected.get(c.assetId);
      line(i + 1 + ". " + r[0], 14);
      line(r[1] + " · " + r[2] + " · " + r[5] + " · " + r[6]);
      if (c.time !== undefined)
        line("时间位置：" + Number(c.time).toFixed(3) + " 秒");
      line(c.name);
      if (c.marks?.length) line("画面标注：" + c.marks.length + " 处");
      if (a.type === "image") {
        try {
          const sharp = require("sharp"),
            { imagePreview } = require("./media.cjs");
          let b = await imagePreview(
              path.join(p.dir, a.source, a.file),
              path.extname(a.file).slice(1),
            ),
            meta = await sharp(b).metadata();
          if (c.marks?.length) {
            const w = meta.width,
              h = meta.height;
            const shapes = c.marks
              .map((m) => {
                const points = m.points.map(([x, y]) => [x * w, y * h]);
                return m.tool === "pin"
                  ? `<circle cx="${points[0][0]}" cy="${points[0][1]}" r="12" fill="${m.color}"/>`
                  : m.tool === "rect"
                    ? `<rect x="${Math.min(points[0][0], points.at(-1)[0])}" y="${Math.min(points[0][1], points.at(-1)[1])}" width="${Math.abs(points[0][0] - points.at(-1)[0])}" height="${Math.abs(points[0][1] - points.at(-1)[1])}" fill="none" stroke="${m.color}" stroke-width="4"/>`
                    : `<polyline points="${points.map((p) => p.join(",")).join(" ")}" fill="none" stroke="${m.color}" stroke-width="4"/>`;
              })
              .join("");
            b = await sharp(b)
              .composite([
                {
                  input: Buffer.from(
                    `<svg width="${w}" height="${h}">${shapes}</svg>`,
                  ),
                },
              ])
              .png()
              .toBuffer();
          }
          const im = await doc.embedPng(b),
            height = Math.min(250, (510 * im.height) / im.width),
            width = (height * im.width) / im.height;
          if (y - height < 50) {
            page = doc.addPage([595, 842]);
            y = 800;
          }
          page.drawImage(im, { x: 42, y: y - height, width, height });
          y -= height + 15;
        } catch {
          line("此素材预览未能嵌入报告。");
        }
      }
      y -= 20;
    }
    return { data: Buffer.from(await doc.save()), mime: "application/pdf" };
  }
  const fps = 30;
  if (format === "edl") {
    let data = "TITLE: QUICK INTERFACE REVIEW\r\nFCM: NON-DROP FRAME\r\n\r\n";
    comments.forEach((r, i) => {
      const c = r.payload,
        t = Number(c.time || 0),
        tc = timecode(t, fps),
        out = timecode(t + 1 / fps, fps);
      data += `${String(i + 1).padStart(3, "0")}  AX       V     C        ${tc} ${out} ${tc} ${out}\r\n* FROM CLIP NAME: ${safeName(selected.get(c.assetId).name)}\r\n* COMMENT: ${c.name.replace(/[\r\n]/g, " ")}\r\n\r\n`;
    });
    return { data: Buffer.from(data), mime: "text/plain; charset=utf-8" };
  }
  if (format === "xml") {
    const markers = comments
      .map((r) => {
        const c = r.payload;
        return `<marker><name>${escapeXML(selected.get(c.assetId).name)}</name><comment>${escapeXML(c.name)}</comment><in>${Math.round(Number(c.time || 0) * fps)}</in><out>-1</out></marker>`;
      })
      .join("");
    return {
      data: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE xmeml><xmeml version="5"><sequence><name>素材审阅标记</name><rate><timebase>${fps}</timebase><ntsc>FALSE</ntsc></rate>${markers}</sequence></xmeml>`,
      ),
      mime: "application/xml; charset=utf-8",
    };
  }
  throw Object.assign(Error("不支持的导出格式"), { statusCode: 400 });
}
function offlineExport(p, assets) {
  const { ZipArchive } = require("archiver"),
    archive = new ZipArchive({ zlib: { level: 1 } }),
    stream = new PassThrough();
  archive.on("error", (e) => stream.destroy(e));
  archive.pipe(stream);
  const items = assets.map((a) => {
    const file = "files/" + a.id + "/" + safeName(a.name);
    archive.file(path.join(p.dir, a.source, a.file), { name: file });
    return { ...a, file, url: file, heads: undefined, source: undefined };
  });
  const comments = p.catalog.snapshot.records.filter(
    (r) =>
      r.payload.kind === "comment" &&
      !r.payload.deleted &&
      assets.some((a) => a.id === r.payload.assetId),
  );
  archive.append(
    JSON.stringify({ format: 1, assets: items, comments }, null, 2),
    { name: "资料.json" },
  );
  const data = JSON.stringify(items).replaceAll("<", "\\u003c");
  archive.append(
    `<!doctype html><meta charset="utf-8"><title>素材资料包</title><style>body{background:#202326;color:#d7dfe8;font:14px "Microsoft YaHei",sans-serif;padding:30px}main{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:20px}article{background:#2c333b;padding:16px;border-radius:6px}img,video{width:100%;height:180px;object-fit:contain}a{color:#8cbcfb}p{white-space:pre-wrap}</style><h1>素材资料包</h1><p>离线副本。在线权限和后续撤销不会影响已导出的文件。</p><main></main><script>const data=${data};for(const a of data){const card=document.createElement('article'),title=document.createElement('h3');title.textContent=a.name;card.append(title);if(['image','video','audio'].includes(a.type)){const m=document.createElement(a.type==='image'?'img':a.type);m.src=a.file;if(a.type!=='image')m.controls=true;card.append(m)}const p=document.createElement('p');p.textContent=a.description||'';card.append(p);const link=document.createElement('a');link.href=a.file;link.textContent='打开原文件';card.append(link);document.querySelector('main').append(card)}</script>`,
    { name: "index.html" },
  );
  void archive.finalize();
  return stream;
}
module.exports = { commentsExport, offlineExport };
