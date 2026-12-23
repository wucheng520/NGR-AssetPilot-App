import { _electron as electron, expect } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { createLibrary, Library } = require("../desktop/library.cjs");
const { Catalog } = require("../desktop/catalog.cjs");
const { FolderWorkspace } = require("../desktop/folder-workspace.cjs");
const temp = await fs.mkdtemp(path.join(os.tmpdir(), "qif-folder-ui-"));
const source = path.join(temp, "source"),
  remote = path.join(temp, "remote");
await createLibrary(source, "同步界面验证");
await new Catalog(source).save({
  id: "folder-ui",
  kind: "folder",
  name: "界面目录",
  folderId: "",
});
const sample = (await fs.readdir(path.resolve("demo/library/assets"))).find(
  (name) => name.endsWith(".png"),
);
const imageFile = path.join(temp, "素材图片.png");
await fs.copyFile(path.resolve("demo/library/assets", sample), imageFile);
await new Catalog(source).importFile(imageFile, "folder-ui", "测试");
const sourceLibrary = await new Library(
  source,
  path.join(temp, "source-cache"),
).open();
try {
  const image = await sourceLibrary.addImage(
    await fs.readFile(imageFile),
    "系统图片.png",
  );
  await sourceLibrary.save(
    {
      id: "image-system",
      name: "图片系统",
      aliases: [],
      category: "",
      tags: [],
      description: "",
      gm: [],
      deleted: false,
      screens: [
        {
          id: "image-screen",
          name: "主界面",
          engines: [],
          uiFigma: "",
          stitchFigma: "",
          gm: [],
          coverId: image.id,
          images: [image],
        },
      ],
    },
    [],
    "测试",
    "image-test",
  );
} finally {
  sourceLibrary.close();
}
await FolderWorkspace.migrate(source, remote, path.join(temp, "migration"));
const entry = path.join(temp, "start.cjs");
await fs.writeFile(
  entry,
  [
    "const {app,protocol}=require('electron');",
    "const {createFinderRuntime,registerFinderScheme}=require(" +
      JSON.stringify(path.resolve("desktop/main.cjs")) +
      ");",
    'app.setPath("userData",' +
      JSON.stringify(path.join(temp, "profile")) +
      ");",
    "registerFinderScheme(protocol);",
    "app.whenReady().then(async()=>{global.__testRuntime=createFinderRuntime({profileRoot:" +
      JSON.stringify(path.join(temp, "profile")) +
      "});await global.__testRuntime.show();}).catch(e=>{console.error(e);app.exit(1)});",
  ].join(String.fromCharCode(10)),
);
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.QUICK_UI_LIBRARY_PATH;
delete env.QUICK_UI_DEV_URL;
env.QUICK_UI_USER_DATA = path.join(temp, "profile");
let app;
try {
  app = await electron.launch({
    executablePath: process.env.QUICK_TEST_EXE || require("electron"),
    args: process.env.QUICK_TEST_EXE ? [] : [entry],
    env,
    timeout: 60000,
  });
  const page = await app.firstWindow();
  page.on("console", (message) => {
    if (message.type() === "error") console.error("RENDERER", message.text());
  });
  page.on("response", async (response) => {
    if (response.status() >= 400 && response.url().startsWith("library:"))
      console.error(
        "MEDIA",
        response.url(),
        response.status(),
        await response.text().catch(() => ""),
      );
  });
  page.on("requestfailed", (request) =>
    console.error("REQUEST", request.url(), request.failure()?.errorText),
  );
  await expect(
    page.getByRole("dialog", { name: "选择项目同步目录" }),
  ).toBeVisible({ timeout: 60000 });
  await app.evaluate(({ dialog }, root) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [root],
    });
  }, remote);
  await page
    .getByRole("button", { name: "选择 ArtHub 同步目录", exact: true })
    .click();
  await expect(page.getByText(remote, { exact: false })).toBeVisible({
    timeout: 60000,
  });
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "关闭", exact: true })
    .click();
  const localStatus = await page.evaluate(() => window.quickUI.syncStatus());
  const localState = JSON.parse(
    await fs.readFile(path.join(localStatus.dataRoot, "state.json"), "utf8"),
  );
  const localRoot = path.join(
    localStatus.dataRoot,
    "generations",
    localState.generation,
  );
  const localAsset = (await fs.readdir(path.join(localRoot, "assets")))[0];
  if (process.platform === "win32")
    assert.ok(
      path.join(localRoot, "assets", localAsset).length > 260,
      "覆盖 Windows 长路径",
    );
  await expect
    .poll(
      () =>
        page
          .locator(".dossier-attachment-thumb img")
          .evaluateAll(
            (images) =>
              images.filter((image) => image.complete && image.naturalWidth > 0)
                .length,
          ),
      { timeout: 15000, message: "迁移后的系统原图和素材原图都应显示" },
    )
    .toBe(2);
  await page.screenshot({ path: path.join(temp, "images-loaded.png") });
  await page.evaluate(async () => {
    const state = await window.quickUI.catalogList();
    const row = state.records.find((r) => r.recordId === "folder-ui");
    await window.quickUI.catalogSave({
      payload: { ...row.payload, name: "本机修改后的目录" },
      parents: row.heads,
    });
  });
  const logsBefore = await fs.readdir(path.join(remote, "commits"));
  assert.equal(logsBefore.length, 1);
  await page.getByRole("button", { name: /^提交更新/ }).click();
  await expect(
    page.getByText("本机修改后的目录", { exact: true }).last(),
  ).toBeVisible();
  await page.getByRole("button", { name: "全选待提交文件夹" }).click();
  await page.getByPlaceholder("这次修改了哪些内容").fill("UI 提交验证");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "提交更新", exact: true })
    .click();
  await expect(
    page.getByText("已发布到同步目录，ArtHub 将继续同步。", { exact: true }),
  ).toBeVisible({ timeout: 60000 });
  assert.equal((await fs.readdir(path.join(remote, "commits"))).length, 2);
  const receiver = await FolderWorkspace.open({
    syncRoot: remote,
    dataRoot: path.join(temp, "receiver"),
  });
  try {
    assert.equal(
      (await new Catalog(receiver.root).scan()).records.find(
        (r) => r.recordId === "folder-ui",
      ).payload.name,
      "本机修改后的目录",
    );
  } finally {
    await receiver.close();
  }
  await page.screenshot({ path: path.join(temp, "submitted.png") });
  console.log(
    JSON.stringify({
      firstRun: true,
      localDraft: true,
      manualSubmit: true,
      receiverVerified: true,
      imagesVisible: true,
      artifacts: temp,
    }),
  );
} finally {
  if (app) {
    await app
      .evaluate(async ({ app }) => {
        if (globalThis.__testRuntime) await globalThis.__testRuntime.dispose();
        app.quit();
      })
      .catch(() => {});
    await app.close().catch(() => {});
  }
}
