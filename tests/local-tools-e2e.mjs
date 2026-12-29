import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { _electron, chromium } from "playwright-core";
import sharp from "sharp";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const [packagedExe, browserExe = process.env.NGR_TEST_BROWSER_EXE] = process.argv.slice(2);
const scratch = await fs.mkdtemp(path.join(os.tmpdir(), "ngr-local-tools-e2e-"));
const input = path.join(scratch, "images");
const output = path.join(scratch, "copies");
const finderLibrary = path.join(scratch, "finder-library");
await fs.mkdir(input);
await fs.mkdir(output);
await fs.mkdir(finderLibrary);
await sharp({ create: { width: 64, height: 64, channels: 3, background: "#057d87" } })
  .png().toFile(path.join(input, "icon_button.png"));
await sharp({ create: { width: 63, height: 63, channels: 3, background: "#c12a60" } })
  .jpeg().toFile(path.join(input, "fake.jpg"));
const original = await fs.readFile(path.join(input, "icon_button.png"));
const launchOptions = {
  executablePath: path.resolve(packagedExe || "node_modules/electron/dist/electron.exe"),
  args: packagedExe ? [] : [".", "--ngr-edition=test"],
  env: { ...process.env, NGR_E2E_USER_DATA: path.join(scratch, "profile") },
};
const instance = await _electron.launch(launchOptions);
let restarted;
let browser;
let client;
try {
  const desktop = await instance.firstWindow();
  await instance.evaluate(({ dialog, shell, clipboard }, locations) => {
    globalThis.ngrTestApprove = false;
    globalThis.ngrTestOpenLink = "";
    globalThis.ngrTestClipboard = "";
    shell.openExternal = async url => { globalThis.ngrTestOpenLink = url; };
    clipboard.writeText = value => { globalThis.ngrTestClipboard = value; };
    dialog.showOpenDialog = async (_window, options) => ({
      canceled: false,
      filePaths: [/导出/.test(options.title) ? locations.output : /新资料库/.test(options.title) ? locations.finderLibrary : locations.input],
    });
    dialog.showMessageBox = async (windowOrOptions, options = windowOrOptions) => {
      const cancel = options.cancelId ?? 0;
      const approve = options.buttons.findIndex((_button, index) => index !== cancel);
      return { response: globalThis.ngrTestApprove && approve >= 0 ? approve : cancel };
    };
  }, { input, output, finderLibrary });
  const action = (name, details = {}) => desktop.evaluate(
    ([action, extra]) => window.ngrDesktop.localTools.action({ action, ...extra }), [name, details]);
  await desktop.getByRole("button", { name: "MCP 使用说明" }).click();
  await desktop.getByRole("dialog", { name: "本机工具" }).waitFor();
  const initial = await action("status");
  assert.equal(initial.mcpEnabled, true, "MCP must be ready at application startup");
  assert.equal(initial.webEnabled, false);
  assert.equal(await desktop.getByRole("checkbox", { name: "启用本机网页" }).count(), 0);
  assert.equal(await desktop.getByRole("region", { name: "图片授权" }).count(), 0);
  assert.equal((await fetch(initial.webUrl)).status, 404);
  await desktop.getByRole("button", { name: "复制令牌" }).click();
  const token = await instance.evaluate(() => globalThis.ngrTestClipboard);
  const { mcpUrl } = await action("status");
  assert.ok(token);
  const encrypted = await fs.readFile(path.join(scratch, "profile", "mcp-connection.v2.json"), "utf8");
  assert.equal(JSON.parse(encrypted).protection, "electron-safe-storage");
  assert.ok(!encrypted.includes(token));

  client = new Client({ name: "ngr-local-e2e", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(mcpUrl), {
    requestInit: { headers: { Authorization: "Bearer " + token } },
  }));
  const names = (await client.listTools()).tools.map(tool => tool.name);
  for (const name of ["finder_search", "finder_create", "grant_sources", "start_naming", "start_slice_check", "export_named_copies"]) {
    assert.ok(names.includes(name), "missing tool: " + name);
  }
  const call = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    assert.equal(result.isError, undefined, JSON.stringify(result.content));
    return result.structuredContent;
  };
  await desktop.getByRole("button", { name: "复制连接配置" }).click();
  await desktop.getByRole("status").filter({ hasText: "连接配置已复制" }).waitFor();
  const config = await instance.evaluate(() => JSON.parse(globalThis.ngrTestClipboard).mcpServers["ngr-assetpilot"]);
  assert.equal(config.url, mcpUrl);
  assert.equal(config.type, "http");
  assert.equal(config.headers.Authorization, "Bearer <令牌>");
  await desktop.getByText("接入说明", { exact: true }).click();
  await desktop.getByRole("button", { name: "复制调用说明" }).click();
  await desktop.getByRole("status").filter({ hasText: "调用说明已复制" }).waitFor();
  const guide = await instance.evaluate(() => globalThis.ngrTestClipboard);
  assert.ok(guide.includes(mcpUrl));
  assert.ok(!guide.includes(token));
  for (const name of names) assert.ok(guide.includes(name), "guide omitted " + name);

  const rejectedGrant = await client.callTool({ name: "grant_sources", arguments: { kind: "directory", path: input } });
  assert.equal(rejectedGrant.isError, true);
  await instance.evaluate(({ dialog }) => {
    globalThis.ngrTestPicker = dialog.showOpenDialog;
    dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
  });
  assert.deepEqual(await call("grant_sources", { kind: "files" }), { canceled: true, sources: [] });
  assert.deepEqual(await call("list_sources"), { sources: [] });
  await instance.evaluate(({ dialog }) => { dialog.showOpenDialog = globalThis.ngrTestPicker; });
  const { sources: [mcpSource] } = await call("grant_sources", { kind: "directory" });
  assert.ok(mcpSource.sourceId);
  const refused = await client.callTool({ name: "finder_create", arguments: { kind: "group", name: "拒绝写入样本" } });
  const refusedSearch = await call("finder_search", { query: "拒绝写入样本" });
  assert.equal(refused.structuredContent?.status, "cancelled");
  assert.equal(refusedSearch.total, 0);
  await instance.evaluate(() => { globalThis.ngrTestApprove = true; });

  const openBrowser = desktop.getByRole("button", { name: "在浏览器打开本机网页" });
  await openBrowser.click();
  await desktop.waitForFunction(() => !document.getElementById("localToolsBrowser").disabled);
  const link = await instance.evaluate(() => globalThis.ngrTestOpenLink);
  const pairedUrl = new URL(link);
  assert.equal(pairedUrl.origin, new URL(initial.webUrl).origin);
  assert.match(pairedUrl.hash, /^#ticket=/);
  browser = await chromium.launch({ executablePath: browserExe, headless: true,
    args: ["--disable-background-networking"] });
  const page = await browser.newPage();
  page.on("pageerror", error => console.error(error.message));
  page.on("console", message => { if (message.type() === "error") console.error(message.text()); });
  await page.goto(link);
  await page.locator("#workEntry").waitFor();
  assert.equal(await page.locator("#workEntry").innerText(), await desktop.locator("#workEntry").innerText());
  assert.equal(await page.request.get(new URL("/API%E9%85%8D%E7%BD%AE%E6%96%87%E4%BB%B6/local-config.js", pairedUrl).href).then(response => response.status()), 404);
  await page.waitForFunction(() => !location.hash.startsWith("#ticket") && document.getElementById("browserConnection").hidden);
  await page.locator("#finderExtensionEntry").click();
  await page.waitForURL("**/#finder");
  const finder = page.frameLocator("#browserFinderFrame");
  await finder.getByRole("button", { name: "创建工作区" }).click();
  await finder.getByRole("button", { name: "布局" }).waitFor();
  await call("finder_create", { kind: "group", name: "浏览器验收组" });
  await finder.getByRole("button", { name: "布局" }).click();
  await finder.getByRole("button", { name: "资料表", exact: true }).click();
  await finder.getByText("浏览器验收组", { exact: true }).first().waitFor();
  const rowId = await finder.getByRole("row").filter({ hasText: "浏览器验收组" }).getAttribute("data-folder-id");
  assert.match(rowId, /^[a-z0-9_-]+$/i);
  const entry = finder.locator(`tr[data-folder-id="${rowId}"]`);
  await entry.locator('td[data-column="name"] .dossier-cell-value').click();
  await entry.getByRole("textbox", { name: "编辑名称", exact: true }).fill("网页保存后的组");
  await entry.getByRole("button", { name: "保存", exact: true }).click();
  await finder.getByText("网页保存后的组", { exact: true }).first().waitFor();
  assert.match(JSON.stringify(await call("finder_search", { query: "网页保存后的组" })), /网页保存后的组/);

  await page.locator("#backButton").click();
  await page.locator("#detectEntry").click();
  await page.locator("#detectionFolderInput").click();
  await page.locator("#detectionList").getByText(/icon_button\.png$/).first().waitFor();
  const sources = await call("list_sources");
  assert.equal(sources.sources.length, 2);
  const sourceId = mcpSource.sourceId;
  const outside = await client.callTool({
    name: "start_slice_check", arguments: { sourceId, relativePaths: ["../private.png"] },
  });
  assert.equal(outside.isError, true);
  let sliceJob = await call("start_slice_check", { sourceId });
  const waitJob = async job => {
    for (let step = 0; step < 90; step++) {
      const result = await call("get_asset_job", { jobId: job.jobId });
      if (["completed", "failed", "cancelled"].includes(result.status)) {
        assert.equal(result.status, "completed", JSON.stringify(result));
        return result;
      }
      await delay(350);
    }
    assert.fail("local asset job timed out");
  };
  sliceJob = await waitJob(sliceJob);
  assert.equal(sliceJob.results.find(file => file.relativePath === "icon_button.png").format, "PNG");
  assert.ok(sliceJob.results.find(file => file.relativePath === "fake.jpg").issues.length);
  await page.locator("#detectionProblemFilter").click();
  await page.locator("#detectionList").getByText(/fake\.jpg$/).first().waitFor();

  await page.goto(new URL("/#naming", pairedUrl).href);
  await page.locator("#workView").waitFor();
  await page.locator("label").filter({ has: page.locator("#folderInput") }).click();
  await page.waitForFunction(() => assets.length === 2 && assets.every(asset => asset.browserSource));
  await page.locator("#namingModeMenu summary").click();
  await page.locator("#namingModeSelect").selectOption("local");
  await page.locator("#runSelectedNaming").click();
  await page.waitForFunction(() => assets.some(asset => asset.finalBaseName), { timeout: 30000 });
  await page.reload();
  await page.waitForFunction(() => assets.some(asset => asset.finalBaseName));
  await page.evaluate(() => {
    // Export the valid PNG and check the filename passed through the desktop dialog.
    assets = assets.filter(asset => asset.file.name.endsWith(".png"));
    assets[0].customProjectName = "BrowserProject";
    els.exportModeSelect.value = "folder";
    renderAssetList();
  });
  await page.locator("#openBatchRename").click();
  assert.equal(await page.locator(".rename-layout").evaluate(node => getComputedStyle(node).display), "grid");
  await page.locator('#renameRules [data-mode="list"]').click();
  await page.locator('#renameRules [name="names"]').fill("BrowserVerified");
  await page.locator("#renameApply").click();
  assert.equal(await page.evaluate(() => assets[0].finalBaseName), "BrowserVerified");
  await page.locator("#exportMenu summary").click();
  await page.locator("#exportFiles").click();
  await page.getByRole("status").filter({ hasText: /已导出/ }).waitFor();
  const copyDirs = await fs.readdir(output);
  assert.ok(copyDirs.length);
  const copied = (await fs.readdir(output, { recursive: true })).find(file => /BrowserVerified\.png$/i.test(file));
  assert.ok(copied);
  assert.match(copied.replaceAll(String.fromCharCode(92), "/"), /BrowserProject\//i);
  assert.deepEqual(await fs.readFile(path.join(output, copied)), original);
  assert.deepEqual(await fs.readFile(path.join(input, "icon_button.png")), original);

  await action("set", { feature: "web", enabled: false });
  assert.equal((await fetch(new URL("api/session", initial.webUrl))).status, 404);
  await action("rotateToken");
  await assert.rejects(client.listTools());
  await desktop.getByRole("button", { name: "复制令牌" }).click();
  await desktop.getByRole("status").filter({ hasText: "令牌已复制" }).waitFor();
  const rotatedToken = await instance.evaluate(() => globalThis.ngrTestClipboard);
  assert.notEqual(rotatedToken, token);
  await client.close();
  await instance.close();

  restarted = await _electron.launch(launchOptions);
  const reopened = await restarted.firstWindow();
  const restored = await reopened.evaluate(() => window.ngrDesktop.localTools.action({ action: "status" }));
  assert.equal(restored.mcpUrl, mcpUrl);
  assert.equal(restored.mcpEnabled, true);
  assert.equal(restored.webEnabled, false);
  client = new Client({ name: "ngr-local-restart-test", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(restored.mcpUrl), {
    requestInit: { headers: { Authorization: "Bearer " + rotatedToken } },
  }));
  assert.ok((await client.listTools()).tools.length);
  console.log(JSON.stringify({ packaged: Boolean(packagedExe), browser: true, mcpUrl, mcpTools: names,
    mcpConfigurationRestored: true, finderEditing: true, pngDetection: true, namingExport: true, sourcePreserved: true }));
} finally {
  await client?.close().catch(() => {});
  await browser?.close().catch(() => {});
  await restarted?.close().catch(() => {});
  await instance.close().catch(() => {});
}
