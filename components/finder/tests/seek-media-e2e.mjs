import { _electron as electron, expect } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
const dir = await fs.mkdtemp(path.join(os.tmpdir(), "seek-media-")),
  lib = path.join(dir, "library");
await fs.cp("demo/library", lib, { recursive: true });
const video = path.join(dir, "演示视频.webm"),
  audio = path.join(dir, "演示音频.wav");
execFileSync(
  "ffmpeg",
  [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc=size=320x180:rate=15",
    "-t",
    "1",
    "-c:v",
    "libvpx-vp9",
    video,
  ],
  { windowsHide: true },
);
execFileSync(
  "ffmpeg",
  ["-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=1", audio],
  { windowsHide: true },
);
const env = {
  ...process.env,
  QUICK_UI_USER_DATA: path.join(dir, "app"),
  QUICK_UI_LIBRARY_PATH: lib,
  QUICK_UI_MODEL_PATH: path.resolve("models"),
};
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  ...(process.env.QUICK_TEST_EXE
    ? { executablePath: process.env.QUICK_TEST_EXE, args: [] }
    : { args: [path.resolve(".")] }),
  env,
  timeout: 120000,
});
const report = { success: false, checks: [], errors: [] };
try {
  const w = await app.firstWindow();
  await app.evaluate(({shell})=>{shell.showItemInFolder=()=>{}});
  w.on("pageerror", (e) => report.errors.push(e.message));
  await w.waitForSelector(".seek-shell");
  await app.evaluate(
    ({ dialog }, files) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: files,
      });
    },
    [video, audio, path.resolve("demo/queries/00-gameplay.jpg")],
  );
  await w.getByTitle("导入图片、视频、音频或附件").click();
  await expect
    .poll(
      async () =>
        await w.evaluate(async () => {
          const r = await window.quickUI.catalogList();
          return r.records.filter((r) => r.payload.file && r.payload.metadata)
            .length;
        }),
      { timeout: 120000 },
    )
    .toBe(3);
  await w.locator("#seek-search").fill("演示视频");
  await w.locator(".seek-card").filter({ hasText: "演示视频.webm" }).click();
  await expect
    .poll(() => w.locator("video").evaluate((v) => v.readyState))
    .toBeGreaterThan(0);
  await expect(w.locator(".seek-details")).toContainText("320 × 180");
  report.checks.push(
    "Video import, FFprobe metadata, thumbnail and native playback",
  );
  await w.locator("#seek-search").fill("演示音频");
  await w.locator(".seek-card").filter({ hasText: "演示音频.wav" }).click();
  await expect
    .poll(() => w.locator("audio").evaluate((v) => v.readyState))
    .toBeGreaterThan(0);
  report.checks.push("Audio import and native playback");
  await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]})},audio);
  const current = () => w.evaluate(async () => (await window.quickUI.catalogList()).records.find(r => r.payload.name === "演示音频.wav" && !r.payload.deleted).revisionId);
  const before = await current();
  await w.getByTitle("替换文件", { exact: true }).click();
  await expect.poll(current).not.toBe(before);
  expect(await w.evaluate(() => typeof window.quickUI.catalogHistory)).toBe("undefined");
  report.checks.push("File replacement without a directory history feature");

  await app.evaluate(({ dialog }, dest) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [dest],
    });
  }, dir);
  await w.getByRole("button", { name: "分享", exact: true }).click();
  await expect
    .poll(
      async () =>
        (await fs.readdir(dir)).filter((n) => n.startsWith("离线素材包"))
          .length,
    )
    .toBe(1);
  const pack = (await fs.readdir(dir)).find((n) => n.startsWith("离线素材包"));
  await fs.access(path.join(dir, pack, "index.html"));
  const exported = JSON.parse(
    await fs.readFile(path.join(dir, pack, "资料.json"), "utf8"),
  );
  await fs.access(path.join(dir, pack, "files", exported[0].file));
  report.checks.push(
    "Offline export contains HTML viewer, metadata and original",
  );
  await expect
    .poll(
      async () =>
        await w.evaluate(async () => {
          const r = await window.quickUI.list();
          return r.ai.ready && r.ai.phase === "索引完成" && r.ai.done >= 62;
        }),
      { timeout: 300000, intervals: [1000, 2000] },
    )
    .toBe(true);
  await app.evaluate(
    async ({ clipboard, nativeImage, ClipboardItem }, file) => {
      globalThis.__oldClipboard = await clipboard.read();
      await clipboard.write([
        new ClipboardItem({
          "image/png": new Blob([nativeImage.createFromPath(file).toPNG()], {
            type: "image/png",
          }),
        }),
      ]);
    },
    path.resolve("demo/queries/00-gameplay.jpg"),
  );
  await w.locator("#seek-search").focus();
  await w.keyboard.press("Control+V");
  await expect(w.locator(".seek-query img")).toBeVisible();
  await expect
    .poll(
      () =>
        w.locator(".seek-card").filter({ hasText: "00-gameplay.jpg" }).count(),
      { timeout: 60000 },
    )
    .toBe(1);
  await w.screenshot({ path: "artifacts/0.4.0/image-search.png" });
  report.checks.push(
    "Real OS clipboard screenshot searches imported image with both local models",
  );
  if (report.errors.length) throw Error(report.errors.join(";"));
  report.success = true;
} catch (e) {
  report.error = String(e);
  report.media = await (
    await app.firstWindow()
  ).evaluate(() =>
    [...document.querySelectorAll("video,audio")].map((v) => ({
      src: v.currentSrc,
      error: v.error?.message,
      network: v.networkState,
      ready: v.readyState,
    })),
  );
  throw e;
} finally {
  try {
    await app.evaluate(async ({ clipboard }) => {
      if (globalThis.__oldClipboard)
        await clipboard.write(globalThis.__oldClipboard);
    });
  } catch {}
  await fs.writeFile(
    "artifacts/0.4.0/seek-media-e2e.json",
    JSON.stringify(report, null, 2),
  );
  await app.close();
}
