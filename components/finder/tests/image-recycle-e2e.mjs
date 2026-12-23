import { _electron as electron, expect } from "@playwright/test";
import { createRequire } from "node:module";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import assert from "node:assert/strict";

const require = createRequire(import.meta.url);
const runtimeRoot = path.resolve(process.env.QUICK_TEST_RUNTIME_ROOT || ".");
const resourcesRoot = path.resolve(
  process.env.QUICK_TEST_RESOURCES ||
    ".local/extension-build-0.7.0/win-unpacked/resources",
);
const root = await fs.mkdtemp(path.join(os.tmpdir(), "qif-image-recycle-"));
const project = path.join(root, "project");
await fs.mkdir(project);
const env = { ...process.env, QUICK_UI_USER_DATA: path.join(root, "profile") };
delete env.ELECTRON_RUN_AS_NODE;
const harness = path.join(root, "harness.cjs");
await fs.writeFile(
  harness,
  `const {app,protocol}=require('electron');const {createFinderRuntime,registerFinderScheme}=require(${JSON.stringify(path.join(runtimeRoot, "desktop/main.cjs"))});app.setPath('userData',${JSON.stringify(path.join(root, "profile"))});registerFinderScheme(protocol);app.whenReady().then(async()=>{global.runtime=createFinderRuntime({root:${JSON.stringify(runtimeRoot)},resourcesRoot:${JSON.stringify(resourcesRoot)},profileRoot:${JSON.stringify(path.join(root, "profile"))},hosted:true});await runtime.start();});`,
);
async function launch() {
  return electron.launch({
    executablePath: require("electron"),
    args: [harness],
    env,
    timeout: 120000,
  });
}
let app = await launch();
const errors = [];
let result;
try {
  let page = await app.firstWindow();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.waitForFunction(() => !!window.quickUI);
  await app.evaluate(({ dialog }, project) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [project] });
  }, project);
  await page.evaluate(() => window.quickUI.createLibrary({ name: "回收站隔离验证" }));
  for (const folder of [
    { id: "a", name: "源文件夹" },
    { id: "b", name: "目标文件夹" },
  ])
    await page.evaluate(
      (payload) => window.quickUI.catalogSave({ payload: { kind: "folder", ...payload }, parents: [] }),
      folder,
    );
  await page.reload();
  await page.locator(".dossier-view").waitFor();

  const png1 = [
    ...(await require("sharp")({
      create: { width: 60, height: 40, channels: 3, background: "#108080" },
    })
      .png()
      .toBuffer()),
  ];
  const png2 = [
    ...(await require("sharp")({
      create: { width: 72, height: 48, channels: 3, background: "#b04020" },
    })
      .png()
      .toBuffer()),
  ];
  const png3 = [
    ...(await require("sharp")({
      create: { width: 84, height: 56, channels: 3, background: "#2040b0" },
    })
      .png()
      .toBuffer()),
  ];
  const png4 = [
    ...(await require("sharp")({
      create: { width: 96, height: 64, channels: 3, background: "#208040" },
    })
      .png()
      .toBuffer()),
  ];
  const importImage = (name, folderId, bytes) =>
    page.evaluate(
      ({ name, folderId, bytes }) =>
        window.quickUI.importBytes({
          name,
          folderId,
          base64: btoa(String.fromCharCode(...bytes)),
        }),
      { name, folderId, bytes },
    );
  await importImage("图一.png", "a", png1);
  await importImage("图二.png", "b", png1);
  await importImage("图三.png", "a", png2);
  await page.reload();
  await page.locator(".dossier-view").waitFor();

  const records = async () => (await page.evaluate(() => window.quickUI.catalogList())).records;
  const trashList = () => page.evaluate(() => window.quickUI.catalogImageTrash());
  const rowA = () => page.locator('tr[data-folder-id="a"]');
  const rowB = () => page.locator('tr[data-folder-id="b"]');
  const dialog = () => page.getByRole("dialog", { name: "已删除图片", exact: true });
  const item = (name) => dialog().locator(".folder-trash-item").filter({ hasText: name });
  const deleteImage = async (name, row = rowA()) => {
    await row.getByRole("button", { name: "打开画册：" + name, exact: true }).click({ button: "right" });
    const confirm = page.getByRole("dialog", { name: "删除图片", exact: true });
    await expect(confirm).toContainText(name);
    await confirm.getByRole("button", { name: "确认删除图片", exact: true }).click();
    await expect(confirm).toBeHidden({ timeout: 60000 });
  };
  const mediaExists = (file) => fs.stat(path.join(project, "media", file)).then(() => true, () => false);
  const mediaReadable = (relative) => fs.stat(path.join(project, "素材", relative)).then(() => true, () => false);
  const restoreFromTrash = async (name, recordId) => {
    const startedAt = Date.now();
    const itemLoc = item(name);
    await itemLoc.getByRole("button", { name: "恢复图片", exact: true }).click();
    let backendAt = 0;
    try {
      await expect
        .poll(
          async () => {
            const record = (await records()).find((entry) => entry.recordId === recordId);
            const restored = record?.payload.deleted === false;
            if (restored && !backendAt) backendAt = Date.now();
            return restored;
          },
          { timeout: 30000 },
        )
        .toBe(true);
    } catch (error) {
      const diagnostic = await page.evaluate((wanted) => {
        const dialog = document.querySelector('dialog[aria-label="已删除图片"]');
        return {
          dialogText: dialog?.textContent || "",
          items: [...(dialog?.querySelectorAll(".folder-trash-item") || [])]
            .filter((entry) => entry.textContent.includes(wanted))
            .map((entry) => entry.textContent),
          alert: dialog?.querySelector('[role="alert"]')?.textContent || "",
          buttons: [...(dialog?.querySelectorAll("button") || [])].map((button) => ({
            text: button.textContent,
            disabled: button.disabled,
          })),
        };
      }, name).catch((failure) => ({ diagnosticError: failure.message }));
      const disk = await records().catch(() => []);
      const record = disk.find((entry) => entry.recordId === recordId);
      await page.screenshot({ path: `artifacts/image-recycle/flake-${Date.now()}-backend.png` }).catch(() => {});
      throw new Error(
        "restore backend did not complete: " +
          JSON.stringify({ name, recordId, record: record?.payload, diagnostic }, null, 2),
        { cause: error },
      );
    }
    let uiAt = 0;
    try {
      await expect(itemLoc).toHaveCount(0, { timeout: 15000 });
      uiAt = Date.now();
    } catch (error) {
      const diagnostic = await page.evaluate((wanted) => {
        const dialog = document.querySelector('dialog[aria-label="已删除图片"]');
        return {
          dialogText: dialog?.textContent || "",
          items: [...(dialog?.querySelectorAll(".folder-trash-item") || [])]
            .filter((entry) => entry.textContent.includes(wanted))
            .map((entry) => entry.textContent),
          alert: dialog?.querySelector('[role="alert"]')?.textContent || "",
        };
      }, name).catch((failure) => ({ diagnosticError: failure.message }));
      await page.screenshot({ path: `artifacts/image-recycle/flake-${Date.now()}-ui-stale.png` }).catch(() => {});
      throw new Error(
        "restore backend succeeded but trash item stayed in UI: " +
          JSON.stringify({ name, recordId, diagnostic }, null, 2),
        { cause: error },
      );
    }
    let trashAt = 0;
    try {
      await expect
        .poll(
          async () => {
            const listed = await trashList();
            const cleared = !listed.items.some((entry) => entry.recordId === recordId);
            if (cleared && !trashAt) trashAt = Date.now();
            return cleared;
          },
          { timeout: 30000 },
        )
        .toBe(true);
    } catch (error) {
      const listed = await trashList().catch((failure) => ({ error: failure.message }));
      await page.screenshot({ path: `artifacts/image-recycle/flake-${Date.now()}-trash.png` }).catch(() => {});
      throw new Error(
        "restore backend succeeded but imageTrash still lists the record: " +
          JSON.stringify({ name, recordId, listed }, null, 2),
        { cause: error },
      );
    }
    console.log(
      `[image-recycle-e2e] ${name} restored backend=${backendAt - startedAt}ms ui=${uiAt - startedAt}ms trash=${trashAt - startedAt}ms`,
    );
  };

  // 1. Unshared deletion physically leaves the workspace and the recycle copy renders.
  const original = (await records()).find((record) => record.payload.name === "图三.png");
  assert.ok(original?.payload.file);
  await deleteImage("图三.png");
  await expect(rowA().locator(".dossier-attachment-thumb")).toHaveCount(1);
  await expect.poll(() => mediaReadable("源文件夹/图三.png")).toBe(false);
  await expect.poll(() => mediaExists(original.payload.file)).toBe(false);
  let deleted = await trashList();
  let target = deleted.items.find((entry) => entry.recordId === original.recordId);
  assert.equal(target.status, "ready");
  assert.ok(target.thumbnailURL?.startsWith("library://recycle/"));
  assert.ok((await fs.readFile(target.recyclePath)).length > 0);

  await app.evaluate(({ shell }) => {
    globalThis.__qifOpenedPaths = [];
    shell.openPath = async (folder) => {
      globalThis.__qifOpenedPaths.push(folder);
      return "";
    };
  });
  await page.getByRole("button", { name: "已删除图片", exact: true }).click();
  await expect(dialog()).toBeVisible();
  await expect(item("图三.png").getByRole("img", { name: "图三.png" })).toBeVisible();
  await expect
    .poll(() =>
      item("图三.png")
        .getByRole("img", { name: "图三.png" })
        .evaluate((image) => image.complete && image.naturalWidth > 0),
    )
    .toBe(true);
  await dialog().getByRole("button", { name: "打开图片回收站文件夹", exact: true }).click();
  await expect.poll(() => app.evaluate(() => globalThis.__qifOpenedPaths.length)).toBe(1);
  const opened = await app.evaluate(() => globalThis.__qifOpenedPaths[0]);
  assert.equal(path.resolve(opened), path.resolve(deleted.rootPath));
  await fs.mkdir("artifacts/image-recycle", { recursive: true });
  await page.screenshot({ path: "artifacts/image-recycle/trash-dialog.png" });
  await restoreFromTrash("图三.png", original.recordId);
  await expect.poll(() => mediaExists(original.payload.file)).toBe(true);
  await expect.poll(() => mediaReadable("源文件夹/图三.png")).toBe(true);
  await dialog().getByRole("button", { name: "关闭已删除图片", exact: true }).click();

  // 2. Shared hash keeps the original, the recycle copy is independent, and manual edits move to a new hash.
  const sharedOriginal = (await records()).find((record) => record.payload.name === "图一.png");
  const sharedOther = (await records()).find((record) => record.payload.name === "图二.png");
  assert.equal(sharedOriginal.payload.file, sharedOther.payload.file);
  await deleteImage("图一.png");
  await expect(rowB().locator(".dossier-attachment-thumb")).toHaveCount(1);
  await expect.poll(() => mediaExists(sharedOriginal.payload.file)).toBe(true);
  deleted = await trashList();
  target = deleted.items.find((entry) => entry.recordId === sharedOriginal.recordId);
  assert.ok(target, JSON.stringify(deleted, null, 2));
  assert.equal(target.status, "ready");
  assert.notEqual(path.resolve(target.recyclePath), path.resolve(path.join(project, "media", sharedOriginal.payload.file)));
  await fs.writeFile(target.recyclePath, Buffer.from(png2));
  deleted = await trashList();
  target = deleted.items.find((entry) => entry.recordId === sharedOriginal.recordId);
  assert.equal(target.status, "modified");
  assert.equal(target.actualHash, require("node:crypto").createHash("sha256").update(Buffer.from(png2)).digest("hex"));
  await page.getByRole("button", { name: "已删除图片", exact: true }).click();
  await expect(item("图一.png")).toContainText("外部修改");
  await restoreFromTrash("图一.png", sharedOriginal.recordId);
  await dialog().getByRole("button", { name: "关闭已删除图片", exact: true }).click();
  const restoredShared = (await records()).find((record) => record.recordId === sharedOriginal.recordId);
  assert.notEqual(restoredShared.payload.file, sharedOriginal.payload.file);
  assert.equal(restoredShared.payload.deleted, false);
  assert.equal((await records()).find((record) => record.recordId === sharedOther.recordId).payload.file, sharedOther.payload.file);
  assert.ok(await mediaExists(restoredShared.payload.file));

  // 3. External move is visible as a missing state and restore does not fake success.
  await deleteImage("图三.png");
  deleted = await trashList();
  target = deleted.items.find((entry) => entry.recordId === original.recordId);
  const externalMove = path.join(root, "external-moved.png");
  await fs.rename(target.recyclePath, externalMove);
  deleted = await trashList();
  target = deleted.items.find((entry) => entry.recordId === original.recordId);
  assert.equal(target.status, "missing");
  await page.getByRole("button", { name: "已删除图片", exact: true }).click();
  await expect(item("图三.png")).toContainText("外部移动或删除");
  await item("图三.png").getByRole("button", { name: "恢复图片", exact: true }).click();
  await expect(dialog().getByRole("alert")).toContainText("外部移动或删除");
  assert.equal((await records()).find((record) => record.recordId === original.recordId).payload.deleted, true);
  await fs.rename(externalMove, target.recyclePath);
  await dialog().getByRole("button", { name: "关闭已删除图片", exact: true }).click();

  assert.deepEqual(await page.evaluate(() => [
    typeof window.quickUI.catalogHistory,
    typeof window.quickUI.catalogVersion,
  ]), ["undefined", "undefined"]);

  // 5. A real restart retains metadata and a usable recycle copy.
  await importImage("图四.png", "b", png3);
  await page.reload();
  await page.locator(".dossier-view").waitFor();
  const restartAsset = (await records()).find((record) => record.payload.name === "图四.png");
  await deleteImage("图四.png", rowB());
  await expect.poll(() => mediaExists(restartAsset.payload.file)).toBe(false);
  await expect.poll(() => mediaReadable("目标文件夹/图四.png")).toBe(false);
  await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  await app.close().catch(() => {});
  app = await launch();
  page = await app.firstWindow();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.waitForFunction(() => !!window.quickUI);
  await page.reload();
  await page.locator(".dossier-view").waitFor();
  await page.getByRole("button", { name: "已删除图片", exact: true }).click();
  await expect(dialog()).toBeVisible();
  await expect(item("图四.png")).toContainText("可恢复");
  await expect
    .poll(() =>
      item("图四.png")
        .getByRole("img", { name: "图四.png" })
        .evaluate((image) => image.complete && image.naturalWidth > 0),
    )
    .toBe(true);
  await restoreFromTrash("图四.png", restartAsset.recordId);
  await expect.poll(() => mediaExists(restartAsset.payload.file)).toBe(true);
  await expect.poll(() => mediaReadable("目标文件夹/图四.png")).toBe(true);
  await dialog().getByRole("button", { name: "关闭已删除图片", exact: true }).click();

  assert.deepEqual(errors, []);
  await fs.mkdir("artifacts/image-recycle", { recursive: true });
  await page.screenshot({ path: "artifacts/image-recycle/result.png" });
  result = {
    workspaceRemoved: true,
    recyclePreview: true,
    openRecycleFolder: true,
    restore: true,
    sharedHashIndependent: true,
    manualEditUpdatedHash: true,
    missingRecycleReported: true,
    historicalRestore: true,
    restartPersisted: true,
    errors,
  };
  await fs.writeFile("artifacts/image-recycle/result.json", JSON.stringify(result, null, 2));
  console.log("PASS image recycle: workspace move, preview, open folder, restore, shared hash, edit, missing, restart");
} finally {
  const child = app.process();
  await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  await app.close().catch(() => {});
  if (child && child.exitCode === null) {
    child.kill();
    await new Promise((resolve) => {
      if (child.exitCode !== null) return resolve();
      child.once("exit", resolve);
      setTimeout(resolve, 2000);
    });
  }
  await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {});
}
