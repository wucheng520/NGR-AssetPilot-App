import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { _electron as electron } from "playwright-core";
import sharp from "sharp";

test("批量改名支持导入、选区预览、重名拦截、撤销与持久化", { timeout: 90000 }, async () => {
  const root = path.resolve(import.meta.dirname, "..");
  fs.mkdirSync(path.join(root, ".local/tmp"), { recursive: true });
  const dir = fs.mkdtempSync(path.join(root, ".local/tmp/batch-rename-"));
  const app = await electron.launch({
    executablePath: path.join(root, "node_modules/electron/dist/electron.exe"), args: [root], cwd: root,
    env: { ...process.env, NGR_E2E_USER_DATA: path.join(dir, "profile"), ELECTRON_ENABLE_LOGGING: "0" },
  });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.waitForFunction(() => typeof namingSessions !== "undefined" && namingSessions?.length);
    await page.setViewportSize({ width: 1366, height: 820 });
    await page.locator("#workEntry").click();
    await page.evaluate(() => { translationSettings.provider = "local"; });
    await page.locator("#workProjectName").fill("Activity");
    const open = page.locator("#openBatchRename");
    const apply = page.locator("#renameApply");
    const rows = page.locator("#renameRows tr");
    const field = name => page.locator('#renameRules [name="' + name + '"]');
    const mode = name => page.locator('#renameRules [data-mode="' + name + '"]').click();
    const names = () => page.evaluate(() => getVisibleAssets().map(asset => asset.finalBaseName));
    await page.locator("#workView .work-toolbar").screenshot({ path: path.join(root, ".local/artifacts/batch-rename-entry.png") });
    await open.click();
    assert.ok(await page.locator("#renameEmpty").isVisible());
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.locator("#renameFiles").click()]);
    const files = await Promise.all(["Button_10", "Button_02", "Button_01"].map(async (name, index) => ({
      name: name + ".png", mimeType: "image/png",
      buffer: await sharp({ create: { width: 64, height: 64, channels: 3,
        background: ["#efa743", "#32b3ab", "#588ddc"][index] } }).png().toBuffer(),
    })));
    await chooser.setFiles(files);
    await rows.nth(2).waitFor();
    assert.ok(await apply.isDisabled());
    await field("search").fill("button");
    await field("replacement").fill("Icon");
    assert.match(await rows.first().innerText(), /Activity_Icon_01\.png/);
    assert.deepEqual(await names(), ["", "", ""]);
    await field("matchCase").check();
    assert.ok(await apply.isDisabled());
    await field("matchCase").uncheck();
    await page.screenshot({ path: path.join(root, ".local/artifacts/batch-rename-preview.png") });
    await apply.click();
    assert.deepEqual(await names(), ["Icon_01", "Icon_02", "Icon_10"]);
    await page.locator("#toastAction").click();
    assert.deepEqual(await names(), ["", "", ""]);
    await open.click();
    await mode("name");
    await field("base").fill("Badge");
    await field("numbered").uncheck();
    assert.equal(await page.locator('#renameRows [data-state="error"]').count(), 3);
    assert.ok(await apply.isDisabled());
    await field("numbered").check();
    await field("start").fill("8");
    await field("digits").selectOption("3");
    await apply.click();
    assert.deepEqual(await names(), ["Badge_008", "Badge_009", "Badge_010"]);
    await page.locator('#assetList .asset-item > input[type="checkbox"]').first().check();
    await open.click();
    assert.equal(await page.locator("#renameRows input:checked").count(), 1);
    await mode("list");
    await field("names").fill("Badge_009");
    assert.ok(await apply.isDisabled());
    assert.match(await rows.first().innerText(), /重名/);
    await field("names").fill("Invalid/name");
    assert.ok(await apply.isDisabled());
    await mode("affix");
    await field("prefix").fill("Shop");
    await field("suffix").fill("Hover");
    assert.match(await rows.first().innerText(), /Shop_Badge_008_Hover/);
    await page.locator("#backButton").click();
    assert.ok(await open.isVisible());
    assert.deepEqual(await names(), ["Badge_008", "Badge_009", "Badge_010"]);
    await open.click();
    await page.locator("#renameAll").click();
    await mode("list");
    await field("names").fill("Only_one");
    assert.ok(await apply.isDisabled());
    await field("names").fill("Badge_009.png\nBadge_008\nConfirm_BG\n");
    await apply.click();
    assert.deepEqual(await names(), ["Badge_009", "Badge_008", "Confirm_BG"]);
    await open.click();
    await field("field").selectOption("customProjectName");
    await field("search").fill("Activity");
    await field("replacement").fill("Event");
    await apply.click();
    await page.evaluate(() => saveNamingWorkspaceNow());
    await page.reload();
    await page.waitForFunction(() => typeof assets !== "undefined" && assets?.length === 3);
    assert.deepEqual(await names(), ["Badge_009", "Badge_008", "Confirm_BG"]);
    assert.deepEqual(await page.evaluate(() => getVisibleAssets().map(buildAssetProjectName)), ["Event", "Activity", "Activity"]);
    assert.deepEqual(await page.evaluate(() => assets.map(asset => asset.file.name)), files.map(file => file.name));
    await page.locator("#workEntry").click();
    await page.evaluate(() => {
      translationSettings.provider = "local";
      const sample = assets[0];
      listSortMode = "upload";
      assets = Array.from({ length: 82 }, (_, index) => ({
        ...sample, checked: false, id: "page-" + index, customProjectName: "Page",
        originalBase: "Item_" + index, finalBaseName: "File_" + index, dimensionIssue: index === 0,
      }));
    });
    await open.click();
    await mode("name");
    await field("base").fill("Preview");
    await page.locator("#renameNext").click();
    assert.match(await rows.first().innerText(), /Preview_81/);
    await rows.first().locator("input").uncheck();
    assert.match(await rows.last().innerText(), /Preview_81/);
    await page.locator("#renameReset").click();
    assert.ok(await apply.isDisabled());
    assert.ok(await field("search").isVisible());
    await page.locator("#renameCancel").click();
    await page.evaluate(() => { showProblemOnly = true; });
    await open.click();
    assert.equal(await rows.count(), 1);
    await mode("list");
    await field("names").fill("File_81");
    assert.match(await rows.first().innerText(), /同工程重名/);
    assert.ok(await apply.isDisabled());
    await field("names").fill("File_New");
    await apply.click();
    assert.deepEqual(await page.evaluate(() => assets.slice(0, 2).map(asset => asset.finalBaseName)), ["File_New", "File_1"]);
    assert.deepEqual(errors, []);
  } finally {
    await app.close();
  }
});
