import assert from "node:assert/strict";
import { mkdir, mkdtemp } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import ExcelJS from "exceljs";
import { _electron as electron } from "playwright";

test("Figma 提示词可添加、复制、导入、导出和下载模板，并保留编号与时间", { timeout: 45000 }, async () => {
  const root = path.resolve(import.meta.dirname, "..");
  const temp = path.join(root, ".local", "tmp");
  await mkdir(temp, { recursive: true });
  const scratch = await mkdtemp(path.join(temp, "figma-prompt-library-"));
  const template = path.join(scratch, "template.xlsx");
  const exported = path.join(scratch, "exported.xlsx");
  const app = await electron.launch({
    args: [path.join(root, "desktop/main/index.mjs")],
    cwd: root,
    env: { ...process.env, NGR_E2E_USER_DATA: path.join(scratch, "profile") },
  });
  try {
    const page = await app.firstWindow();
    await page.waitForFunction(() => typeof namingWorkspacePersistenceReady !== "undefined" && namingWorkspacePersistenceReady);
    await app.evaluate(({ dialog, clipboard }, { template, exported }) => {
      dialog.showSaveDialog = async (_window, options) => ({
        canceled: false,
        filePath: options.defaultPath.includes("模板") ? template : exported,
      });
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [template] });
      clipboard.writeText = (text) => { globalThis.testPromptClipboard = text; };
    }, { template, exported });
    const entry = page.locator("#figmaAiSkillEntry");
    assert.match(await entry.innerText(), /利用FigmaAI大幅度提升拼接效率和拼接正确率/);
    assert.match(await entry.innerText(), /自动化拼接,自动化命名SKILL大全/);
    await entry.click();
    const prompts = page.locator("#figmaPromptList button");
    assert.equal(await prompts.count(), 3);
    assert.match(await prompts.nth(2).innerText(), /如果有.png后缀也需要去掉$/);
    await page.getByRole("button", { name: "图文和视频教程" }).click();
    await page.locator("#figmaPromptTutorialView.active").getByText("暂无", { exact: true }).waitFor();
    await page.locator("#backButton").click();
    await page.locator("#figmaAiSkillView.active").waitFor();

    await page.getByRole("button", { name: "添加提示词", exact: true }).click();
    const customText = "自定义测试提示词\n保留换行";
    await page.getByLabel("自定义提示词").fill(customText);
    await page.getByRole("button", { name: "保存提示词" }).click();
    const custom = prompts.filter({ hasText: "自定义测试提示词" });
    await custom.waitFor();
    const customId = await custom.getAttribute("data-copy-prompt");
    assert.ok(customId);
    assert.match(await custom.getAttribute("title"), /编号.*\n修改人.+\n添加时间.+\n修改时间/);
    await custom.click();
    await page.getByText("提示词已复制", { exact: true }).waitFor();
    assert.equal(await app.evaluate(() => globalThis.testPromptClipboard), customText);

    await page.getByRole("button", { name: "下载模板" }).click();
    await page.getByText("已保存 template.xlsx").waitFor();
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(template);
    const sheet = workbook.worksheets[0];
    assert.deepEqual(sheet.getRow(1).values.slice(1), ["提示词", "编号", "修改人", "添加时间", "修改时间"]);
    assert.equal(sheet.rowCount, 1);
    const timestamp = "2026-09-01T01:00:00.000Z";
    sheet.addRow([customText]);
    sheet.addRow(["导入的提示词", "IMPORTED-001", "项目组成员", timestamp, timestamp]);
    await workbook.xlsx.writeFile(template);
    await page.getByRole("button", { name: "导入表格" }).click();
    await page.getByText("已导入 1 条，跳过重复 1 条").waitFor();
    assert.equal(await prompts.count(), 5);
    assert.match(await prompts.last().getAttribute("title"), /编号 IMPORTED-001\n修改人 项目组成员/);

    await page.reload();
    await page.waitForFunction(() => typeof namingWorkspacePersistenceReady !== "undefined" && namingWorkspacePersistenceReady);
    await entry.click();
    assert.equal(await custom.getAttribute("data-copy-prompt"), customId);
    await page.getByRole("button", { name: "导出表格" }).click();
    await page.getByText("已保存 exported.xlsx").waitFor();
    const exportedBook = new ExcelJS.Workbook();
    await exportedBook.xlsx.readFile(exported);
    assert.equal(exportedBook.worksheets[0].rowCount, 6);
    assert.deepEqual(exportedBook.worksheets[0].getRow(6).values.slice(1), [
      "导入的提示词", "IMPORTED-001", "项目组成员", timestamp, timestamp,
    ]);
  } finally {
    await app.close();
  }
});
