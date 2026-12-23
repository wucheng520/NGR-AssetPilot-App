import { _electron as electron, expect } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const runtimeRoot = path.resolve(".");
const out = path.resolve(".local/ui-density-20261117/evidence/after");
await fs.mkdir(out, { recursive: true });
const report = { checks: [], scenarios: {} };
const check = (name) => {
  report.checks.push(name);
  console.log("PASS " + name);
};

async function launchScenario(name, hosted) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), `qif-density-${name}-`));
  const profile = path.join(temp, "profile");
  await fs.mkdir(profile, { recursive: true });
  const harness = path.join(temp, "harness.cjs");
  await fs.writeFile(
    harness,
    `const {app,protocol,BrowserWindow,nativeTheme}=require('electron');
const {createFinderRuntime,registerFinderScheme}=require(${JSON.stringify(path.join(runtimeRoot, "desktop/main.cjs"))});
app.setPath('userData',${JSON.stringify(profile)});
global.__overlayCalls=[];
global.__initialThemeSource=nativeTheme.themeSource;
const originalOverlay=BrowserWindow.prototype.setTitleBarOverlay;
BrowserWindow.prototype.setTitleBarOverlay=function(options){global.__overlayCalls.push(options);return originalOverlay.call(this,options);};
registerFinderScheme(protocol);
app.whenReady().then(async()=>{global.runtime=createFinderRuntime({root:${JSON.stringify(runtimeRoot)},profileRoot:${JSON.stringify(profile)},hosted:${hosted}});await global.runtime.show();}).catch(e=>{console.error(e);app.exit(1)});`,
  );
  const env = { ...process.env, QUICK_UI_USER_DATA: profile };
  for (const key of ["ELECTRON_RUN_AS_NODE", "QUICK_UI_LIBRARY_PATH", "QUICK_UI_DEV_URL"]) delete env[key];
  const app = await electron.launch({
    executablePath: require("electron"),
    args: [harness],
    env,
    timeout: 120000,
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.waitForFunction(() => !!window.quickUI, null, { timeout: 60000 });
  await page.locator(".seek-shell").waitFor({ timeout: 60000 });
  const closeOnboarding = async () => {
    const dialog = page.getByRole("dialog");
    if (!(await dialog.count())) return;
    const close = dialog.first().getByTitle("关闭");
    if (await close.count()) await close.click().catch(() => {});
  };
  await closeOnboarding();
  await page.evaluate(async () => {
    await window.quickUI.catalogSave({
      payload: {
        kind: "folder",
        id: "density-folder",
        name: "紧凑布局验证",
        engines: ["DensityEngine_Long_Name_For_Column_Resize"],
        uiFigma: "https://www.figma.com/design/density",
      },
      parents: [],
    });
    await window.quickUI.save({
      payload: {
        id: "density-system",
        name: "布局系统",
        aliases: [],
        category: "",
        tags: [],
        description: "",
        gm: [],
        deleted: false,
        screens: [],
      },
      parents: [],
    });
  });
  await page.reload();
  await page.locator(".dossier-view").waitFor({ timeout: 60000 });
  await closeOnboarding();
  const treeRow = (text) =>
    page.locator(".seek-tree-row").filter({ hasText: text }).first();
  await treeRow("紧凑布局验证").getByRole("button").last().click();
  await page.waitForTimeout(150);
  return { app, page, errors, temp, profile };
}

async function testChromeAndDensity(page, app, name) {
  const treeRow = (text) =>
    page.locator(".seek-tree-row").filter({ hasText: text }).first();
  const titleBar = await page.locator(".desktop-titlebar").boundingBox();
  assert.ok(titleBar, "native desktop title bar strip should render");
  assert.ok(Math.abs(titleBar.height - 28) <= 0.6, `title bar height ${titleBar.height}`);

  const nativeBefore = await app.evaluate(({ BrowserWindow, nativeTheme }) => {
    const win = BrowserWindow.getAllWindows()[0];
    return {
      bounds: win.getBounds(),
      contentBounds: win.getContentBounds(),
      overlayCalls: global.__overlayCalls ?? [],
      themeSource: nativeTheme.themeSource,
      initialThemeSource: global.__initialThemeSource,
      windowCount: BrowserWindow.getAllWindows().length,
    };
  });
  assert.equal(nativeBefore.contentBounds.height, nativeBefore.bounds.height, "hidden title bar content should fill the frame");
  assert.equal(nativeBefore.contentBounds.width, nativeBefore.bounds.width, "hidden title bar content width should fill the frame");
  assert.ok(nativeBefore.overlayCalls.some((call) => call.color === "#ffffff" && call.symbolColor === "#1b2428" && call.height === 28),
    "renderer should apply the light native overlay");
  assert.equal(nativeBefore.themeSource, nativeBefore.initialThemeSource, "startup must not change nativeTheme");

  const header = page.locator('th[data-column="name"]');
  const headerBox = await header.boundingBox();
  assert.ok(headerBox.height >= 30 && headerBox.height <= 32.5, `header height ${headerBox.height}`);
  const letter = await header.locator(".dossier-column-letter").boundingBox();
  const label = await header.locator(".dossier-sort-label").boundingBox();
  assert.ok(letter && label, "letter and label should render");
  assert.ok(Math.abs(letter.y - label.y) <= 1.5, `letter/title tops differ: ${letter.y}/${label.y}`);
  assert.ok(letter.x + letter.width <= label.x + 1, "letter should share the title line, not stack above it");

  const section = page.locator(".seek-section-title");
  assert.equal(await section.getByRole("button", { name: "新建游戏系统", exact: true }).count(), 0);
  assert.equal(await section.getByRole("button", { name: "编辑文件夹", exact: true }).count(), 0);
  check(name + ": removed the two content-header buttons");

  await section.click({ button: "right" });
  const menu = page.getByRole("menu", { name: "当前目录操作" });
  await expect(menu).toBeVisible();
  await menu.getByRole("menuitem", { name: "新建游戏系统", exact: true }).click();
  const createDialog = page.getByRole("dialog", { name: "新建系统", exact: true });
  await expect(createDialog).toBeVisible();
  await createDialog.getByRole("button", { name: "关闭", exact: true }).click();
  await section.click({ button: "right" });
  await page.getByRole("menuitem", { name: "编辑当前文件夹", exact: true }).click();
  const editDialog = page.getByRole("dialog", { name: "编辑素材", exact: true });
  await expect(editDialog).toBeVisible();
  await editDialog.getByRole("button", { name: "关闭", exact: true }).click();
  check(name + ": create-system/edit-folder remain reachable from the directory context menu");

  await treeRow("布局系统").getByRole("button").last().click();
  await expect(section.getByRole("button", { name: "系统历史 / 冲突", exact: true })).toBeVisible();
  check(name + ": system history entry remains available");
  await treeRow("紧凑布局验证").getByRole("button").last().click();

  await page.getByRole("button", { name: "按工程名排序", exact: true }).click();
  await expect(page.locator('th[data-column="engines"]')).toHaveAttribute("aria-sort", "ascending");
  await page.getByRole("button", { name: "按工程名排序", exact: true }).click();
  await expect(page.locator('th[data-column="engines"]')).toHaveAttribute("aria-sort", "descending");
  await page.getByRole("button", { name: "按工程名排序", exact: true }).click();
  await expect(page.locator('th[data-column="engines"]')).toHaveAttribute("aria-sort", "none");
  check(name + ": dossier sorting still cycles ascending/descending/default");

  const engineHeader = page.locator('th[data-column="engines"]');
  const beforeWidth = (await engineHeader.boundingBox()).width;
  const grip = page.getByRole("separator", { name: "调整工程名列宽", exact: true });
  const gripBox = await grip.boundingBox();
  await page.mouse.move(gripBox.x + gripBox.width / 2, gripBox.y + gripBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(gripBox.x + gripBox.width / 2 + 70, gripBox.y + gripBox.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await engineHeader.boundingBox()).width).toBeGreaterThan(beforeWidth + 50);
  check(name + ": column resizing still works");

  const layout = await page.evaluate(() => {
    const box = (selector) => {
      const rect = document.querySelector(selector)?.getBoundingClientRect();
      return rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height, right: rect.right } : null;
    };
    return {
      top: box(".seek-top"),
      section: box(".seek-section-title"),
      controls: box(".dossier-controls"),
      scroll: box(".dossier-scroll"),
      work: box(".seek-work"),
      shell: box(".seek-shell"),
    };
  });
  assert.ok(layout.top.height <= 41, `toolbar height ${layout.top.height}`);
  assert.ok(layout.section.height <= 25, `file count row height ${layout.section.height}`);
  assert.ok(layout.controls.height <= 33, `dossier controls height ${layout.controls.height}`);
  assert.ok(layout.scroll.y <= 128, `table top ${layout.scroll.y}`);
  check(name + ": toolbar/file row/table controls are compact and table starts higher");

  const workBefore = layout.work.width;
  await page.getByTitle("收起文件夹栏", { exact: true }).click();
  await page.waitForTimeout(120);
  const collapsed = await page.evaluate(() => {
    const work = document.querySelector(".seek-work").getBoundingClientRect();
    const shell = document.querySelector(".seek-shell").getBoundingClientRect();
    return { work: { x: work.x, width: work.width, right: work.right }, shellRight: shell.right };
  });
  assert.ok(collapsed.work.width > workBefore + 150, `collapsed work width ${collapsed.work.width} vs ${workBefore}`);
  assert.ok(collapsed.work.x <= 1, `work should start at the window edge, got ${collapsed.work.x}`);
  assert.ok(collapsed.work.right >= collapsed.shellRight - 1, "collapsed work should reach the right edge");
  await expect(page.getByTitle("切换详情栏", { exact: true })).toBeVisible();
  check(name + ": collapsing folders releases the full track to content");

  await page.getByTitle("切换详情栏", { exact: true }).click();
  await page.waitForTimeout(100);
  const detailsOpen = await page.evaluate(() => {
    const work = document.querySelector(".seek-work").getBoundingClientRect();
    const details = document.querySelector(".seek-details").getBoundingClientRect();
    const shell = document.querySelector(".seek-shell").getBoundingClientRect();
    return { work: { width: work.width, right: work.right }, details: { left: details.left, right: details.right }, shellRight: shell.right };
  });
  assert.ok(detailsOpen.details.right >= detailsOpen.shellRight - 1, "details should end at the window edge");
  assert.ok(detailsOpen.work.right <= detailsOpen.details.left + 2, "work should not be overlapped by details");
  await page.getByTitle("切换详情栏", { exact: true }).click();
  await expect(page.locator(".seek-details")).toHaveCount(0);
  await page.getByTitle("展开文件夹栏", { exact: true }).click();
  await expect(page.locator(".seek-tree")).toBeVisible();
  check(name + ": folder/details open-closed combinations keep a full-width work area");

  for (const width of [1080, 1530, 1920]) {
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(size, 980), width);
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width);
    const boxes = await page.evaluate(() => {
      const selectors = [".seek-tree-expand", ".seek-breadcrumbs", ".seek-toolbar", ".seek-top-actions", ".seek-details-toggle"];
      return selectors.flatMap((selector) => {
        const el = document.querySelector(selector);
        if (!el || getComputedStyle(el).display === "none") return [];
        const rect = el.getBoundingClientRect();
        return [{ selector, left: rect.left, right: rect.right, width: rect.width }];
      });
    });
    for (let i = 1; i < boxes.length; i++) {
      assert.ok(boxes[i - 1].right <= boxes[i].left + 1, `${width}px overlap: ${JSON.stringify(boxes)}`);
    }
    const searchWidth = (await page.locator(".seek-search").boundingBox()).width;
    assert.ok(searchWidth >= 120, `${width}px search width ${searchWidth}`);
    const toggle = await page.getByTitle("切换详情栏", { exact: true }).boundingBox();
    assert.ok(toggle.x + toggle.width <= width + 1, `${width}px toggle outside viewport`);
    if (width === 1080) await page.screenshot({ path: path.join(out, `${name}-1080.png`), animations: "disabled" });
    if (width === 1920) await page.screenshot({ path: path.join(out, `${name}-1920.png`), animations: "disabled" });
  }
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1530, 980));
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1530);
  const overflow = await page.locator(".dossier-scroll").evaluate((el) => {
    el.scrollLeft = 120;
    return { scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, scrollLeft: el.scrollLeft };
  });
  assert.ok(overflow.scrollWidth > overflow.clientWidth, "dossier table should retain horizontal scrolling");
  assert.ok(overflow.scrollLeft > 0, "horizontal scrolling should work");
  check(name + ": 1080/1530/1920 toolbars do not overlap and horizontal scrolling remains");

  await page.screenshot({ path: path.join(out, `${name}-light.png`), animations: "disabled" });
  const dummy = await app.evaluate(({ BrowserWindow }) => {
    const win = new BrowserWindow({ width: 320, height: 220, show: false });
    global.__dummyWindow = win;
    return { id: win.id, bounds: win.getBounds(), contentBounds: win.getContentBounds() };
  });
  assert.ok(dummy.bounds.height - dummy.contentBounds.height > 15, "control window should keep its standard native frame");

  await page.getByTitle("设置", { exact: true }).click();
  await page.getByRole("button", { name: "深色主题", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect.poll(async () => (await app.evaluate(() => global.__overlayCalls ?? [])).at(-1)?.color).toBe("#202223");
  const nativeAfter = await app.evaluate(({ BrowserWindow, nativeTheme }) => {
    const win = BrowserWindow.getAllWindows()[0];
    const dummyWindow = BrowserWindow.fromId(global.__dummyWindow.id);
    return {
      overlayCalls: global.__overlayCalls ?? [],
      themeSource: nativeTheme.themeSource,
      windowCount: BrowserWindow.getAllWindows().length,
      dummyContentBounds: dummyWindow.getContentBounds(),
      dummyBounds: dummyWindow.getBounds(),
    };
  });
  const darkCall = nativeAfter.overlayCalls.at(-1);
  assert.deepEqual(darkCall, { color: "#202223", symbolColor: "#c5c7cb", height: 28 });
  assert.equal(nativeAfter.themeSource, nativeBefore.themeSource, "theme switching must not change global nativeTheme");
  assert.equal(nativeAfter.windowCount, 2);
  assert.ok(nativeAfter.dummyBounds.height - nativeAfter.dummyContentBounds.height > 15, "other windows must keep their native frame");
  await page.getByRole("dialog").getByTitle("关闭").click();
  const namedCellBackground = await page
    .locator('td[data-column="name"]')
    .first()
    .evaluate((el) => getComputedStyle(el).backgroundColor);
  assert.notEqual(namedCellBackground, "rgb(255, 255, 255)", "dark theme must not leave the pinned name cell white");
  await page.screenshot({ path: path.join(out, `${name}-dark.png`), animations: "disabled" });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.fromId(global.__dummyWindow.id)?.destroy());
  check(name + ": native overlay follows light/dark without changing nativeTheme or other windows");

  return {
    nativeBefore,
    darkCall,
    layout,
    collapsed,
    detailsOpen,
    overflow,
    titleBar,
    errors: [],
  };
}

try {
  for (const [name, hosted] of [["standalone", false], ["hosted", true]]) {
    const session = await launchScenario(name, hosted);
    try {
      report.scenarios[name] = await testChromeAndDensity(session.page, session.app, name);
      assert.deepEqual(session.errors, []);
      report.scenarios[name].errors = session.errors;
    } finally {
      await session.app.evaluate(({ app }) => app.exit(0)).catch(() => {});
      await session.app.close().catch(() => {});
    }
  }
  await fs.writeFile(path.join(out, "ui-density.json"), JSON.stringify(report, null, 2));
  console.log("PASS all compact UI checks");
} catch (error) {
  report.error = error.stack;
  await fs.writeFile(path.join(out, "ui-density.json"), JSON.stringify(report, null, 2));
  throw error;
}
