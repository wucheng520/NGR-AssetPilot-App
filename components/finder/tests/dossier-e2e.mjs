import { chromium, _electron as electron, expect } from "@playwright/test";
import { createRequire } from "node:module";
import fs from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
const require = createRequire(import.meta.url);
const { createApp } = require("../server/app.cjs");
const sharp = require("sharp");
const dir = path.resolve(".local/dossier-e2e-" + Date.now());
const out = path.resolve("artifacts/dossier");
await fs.mkdir(out, { recursive: true });
const app = await createApp({ dataDir: dir, localQuickStart: true });
await app.listen({ host: "127.0.0.1", port: 0 });
const origin = "http://127.0.0.1:" + app.server.address().port;
const browser = await chromium.launch({ channel: "chrome", headless: true });
const context = await browser.newContext({
  viewport: { width: 1600, height: 1000 },
  permissions: ["clipboard-read", "clipboard-write"],
});
let desktop;
const errors = [],
  checks = [];
const check = (s) => {
  checks.push(s);
  console.log("PASS " + s);
};
try {
  await context.request.get(origin + "/api/session");
  const project = (
    await (await context.request.get(origin + "/api/projects")).json()
  )[0];
  const p = await app.services.projects.open(project.id);
  for (const f of [
    {
      id: "activity",
      name: "活动资料",
      engines: ["ActivityUI"],
      uiFigma: "https://www.figma.com/design/activity",
      gm: [
        { name: "打开活动", description: "测试用途", command: "open activity" },
      ],
    },
    {
      id: "checkin",
      name: "每日签到",
      folderId: "activity",
      engines: ["CheckinUI"],
    },
    { id: "empty", name: "空文件夹" },
  ])
    await p.catalog.save({ kind: "folder", ...f });
  for (let n = 0; n < 9; n++) {
    const file = path.join(dir, `示例-${n}.png`);
    const demoImages = (await fs.readdir(path.resolve("demo/library/assets")))
      .filter((name) => name.endsWith(".png"))
      .sort();
    await sharp(path.resolve("demo/library/assets", demoImages[n % 3]))
      .resize(n === 1 ? 180 : 640, n === 1 ? 640 : 360, { fit: "contain" })
      .png()
      .toFile(file);
    await p.catalog.importFile(
      file,
      n === 8 ? "" : n > 3 ? "checkin" : "activity",
      "测试",
    );
  }
  const file = path.join(dir, "演示附件.txt");
  await fs.writeFile(file, "附件资料");
  await p.catalog.importFile(file, "checkin", "测试");
  const image = await p.library.addImage(
    await fs.readFile(path.join(dir, "示例-0.png")),
    "系统主图",
  );
  await p.library.save(
    {
      id: "system-checkin",
      name: "签到系统",
      aliases: [],
      category: "",
      tags: [],
      description: "",
      gm: [],
      deleted: false,
      screens: ["每日界面", "累计界面"].map((name, n) => ({
        id: "screen-" + n,
        name,
        engines: [n ? "TotalUI" : "DailyUI"],
        uiFigma: "https://www.figma.com/design/screen" + n,
        stitchFigma: "",
        gm: [],
        coverId: image.id,
        images: n
          ? []
          : [
              { ...image, current: true },
              {
                ...image,
                id: "old-image",
                name: "历史图不应出现",
                current: false,
              },
            ],
      })),
    },
    [],
    "测试",
    "dossier-test",
  );
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(origin);
  if (await page.locator(".team-project-card").count())
    await page.locator(".team-project-card").first().click();
  await page.locator(".seek-shell").waitFor();
  await page.getByRole("button", { name: "布局", exact: true }).click();
  await page.getByLabel("视图排布").selectOption("dossier");
  await expect(page.locator(".dossier-view tbody tr")).toHaveCount(4);
  await expect(page.locator(".dossier-view")).toContainText("TotalUI");
  await expect(page.locator(".dossier-view")).not.toContainText(
    "历史图不应出现",
  );
  const activity = page.locator('[data-folder-id="activity"]');
  await expect(activity.locator(".dossier-picture")).toHaveCount(6);
  await page
    .getByRole("button", { name: "显示更多图片列", exact: false })
    .click();
  await expect(activity.locator(".dossier-picture")).toHaveCount(8);
  const headerTop = await page
    .locator(".dossier-view th")
    .first()
    .evaluate((el) => el.getBoundingClientRect().top);
  await page.locator(".dossier-scroll").evaluate((el) => {
    el.scrollTop = 150;
  });
  expect(
    Math.abs(
      (await page
        .locator(".dossier-view th")
        .first()
        .evaluate((el) => el.getBoundingClientRect().top)) - headerTop,
    ),
  ).toBeLessThan(2);
  await page.locator(".dossier-scroll").evaluate((el) => {
    el.scrollTop = 0;
  });
  await page.screenshot({ path: path.join(out, "web-light.png") });
  const compactHeight = await activity
    .locator(".dossier-picture img")
    .first()
    .evaluate((el) => el.clientHeight);
  await page.getByRole("button", { name: "舒适", exact: true }).click();
  expect(
    await activity
      .locator(".dossier-picture img")
      .first()
      .evaluate((el) => el.clientHeight),
  ).toBeGreaterThan(compactHeight);
  await page.getByRole("button", { name: "布局", exact: true }).click();
  await page.getByTitle("切换详情栏", { exact: true }).click();
  await page.getByTitle("收起文件夹栏", { exact: true }).click();
  await page.screenshot({ path: path.join(out, "web-comfortable.png") });
  await page.getByRole("button", { name: "紧凑", exact: true }).click();
  await page.screenshot({ path: path.join(out, "web-refined.png") });
  await page.getByTitle("展开文件夹栏", { exact: true }).click();
  await page.getByTitle("切换详情栏", { exact: true }).click();
  await page.getByRole("button", { name: "布局", exact: true }).click();
  check("网页根目录、系统多界面、空目录、未分类、图片列扩展及历史图排除");
  await activity.locator(".dossier-picture").first().click();
  await expect(
    page.locator('.dossier-picture[aria-pressed="true"]'),
  ).toHaveCount(1);
  await page.getByLabel("视图排布").selectOption("grid");
  await expect(page.locator(".seek-card.selected")).toHaveCount(1);
  await page.getByLabel("视图排布").selectOption("table");
  await expect(
    page.locator(".seek-assets.table .seek-card.selected"),
  ).toHaveCount(1);
  await page.getByLabel("视图排布").selectOption("dossier");
  await page.reload();
  await page.locator(".dossier-view").waitFor();
  check("三视图保留素材选择，刷新恢复资料表");
  await page.getByRole("button", { name: "布局", exact: true }).click();
  await page.getByLabel("搜索范围").selectOption("engine");
  await page.locator("#seek-search").fill("CheckinUI");
  await expect(page.locator(".dossier-view tbody tr")).toHaveCount(1);
  await expect(
    page.locator('[data-folder-id="activity"] .dossier-picture'),
  ).toHaveCount(4);
  await page.locator("#seek-search").fill("TotalUI");
  await expect(
    page.locator('[data-folder-id="system_system-checkin"]'),
  ).toHaveCount(1);
  await page.getByLabel("搜索范围").selectOption("gm");
  await page.locator("#seek-search").fill("open activity");
  await expect(page.locator('[data-folder-id="activity"]')).toHaveCount(1);
  await page.locator("#seek-search").fill("不存在的字段");
  await expect(page.locator(".dossier-view tbody tr")).toHaveCount(0);
  await page.locator("#seek-search").fill("");
  await page.getByLabel("搜索范围").selectOption("all");
  check("文件夹工程名、GM、系统无图界面资料和无结果搜索");
  await page.getByRole("button", { name: "筛选", exact: true }).click();
  await page.getByLabel("素材类型", { exact: true }).selectOption("attachment");
  await expect(page.locator(".dossier-view tbody tr")).toHaveCount(1);
  await expect(page.locator(".dossier-picture")).toHaveCount(0);
  await page.locator(".dossier-attachments summary").click();
  await page
    .getByRole("button", { name: "演示附件.txt · 查看", exact: true })
    .click();
  await expect(page.locator(".seek-details")).toContainText("演示附件.txt");
  await page.getByLabel("素材类型", { exact: true }).selectOption("");
  await page.getByRole("button", { name: "筛选", exact: true }).click();
  const matchAsset = p.catalog.snapshot.records.find(
    (r) => r.payload.kind === "asset" && r.payload.name === "示例-4.png",
  ).payload;
  await page.route("**/rpc/search", async (route) => {
    const args = route.request().postDataJSON();
    if (!args.image) return route.continue();
    await route.fulfill({
      json: {
        results: [],
        assetMatches: [
          {
            hash: matchAsset.file.split(".")[0],
            similarities: { clip: 0.95, dino: 0.9 },
          },
        ],
        ms: 1,
      },
    });
  });
  await page
    .locator('input[type="file"][accept="image/*"]')
    .first()
    .setInputFiles(path.join(dir, "示例-4.png"));
  await expect(page.locator(".dossier-view tbody tr")).toHaveCount(1);
  // Two records intentionally share the same image hash; keep both matches.
  await expect(page.locator(".dossier-picture")).toHaveCount(2);
  await expect(page.locator(".dossier-picture").first()).toContainText(
    "相似度",
  );
  await page
    .locator(".seek-query")
    .getByRole("button", { name: "移除", exact: true })
    .click();
  await page.unroute("**/rpc/search");
  await expect(page.locator(".dossier-view tbody tr")).toHaveCount(4);
  check("附件筛选和查看、固定表头；模拟截图搜索回执保留命中与相似度");
  const cell=(id,field)=>page.locator(`[data-folder-id="${id}"] td[data-column="${field}"]`);
  const inlineSave=async()=>{await page.locator('.dossier-editor').getByRole('button',{name:'保存',exact:true}).click();await expect(page.locator('.dossier-editor')).toHaveCount(0);};
  await expect(page.getByRole('button',{name:'编辑资料',exact:true})).toHaveCount(0);
  await cell('activity','engines').locator('.dossier-cell-value').click();
  await page.getByRole('textbox',{name:'编辑工程名',exact:true}).fill('ActivityUpdated\nActivityDetail');
  await page.getByRole('textbox',{name:'编辑工程名',exact:true}).press('Control+Enter');
  await expect(page.locator('.dossier-editor')).toHaveCount(0);
  await expect(cell('activity','engines')).toContainText('ActivityUpdated');
  await p.catalog.scan();assert.ok(p.catalog.snapshot.records.some(row => row.recordId === 'activity'));
  await cell('empty','uiFigma').locator('.dossier-cell-value').click();
  await page.getByRole('textbox',{name:'编辑UI Figma',exact:true}).fill('https://invalid.example/design');
  await page.getByRole('textbox',{name:'编辑UI Figma',exact:true}).press('Enter');
  await expect(page.locator('.dossier-editor [role="alert"]')).toContainText('Figma 链接');
  await expect(page.getByRole('textbox',{name:'编辑UI Figma',exact:true})).toHaveValue('https://invalid.example/design');
  await page.getByRole('textbox',{name:'编辑UI Figma',exact:true}).fill('https://www.figma.com/design/empty-ui');
  await inlineSave();
  await cell('empty','stitchFigma').locator('.dossier-cell-value').click();
  await page.getByRole('textbox',{name:'编辑拼接 Figma',exact:true}).fill('https://www.figma.com/design/empty-layout');
  await page.locator('.dossier-title').click();
  await expect(page.locator('.dossier-editor')).toHaveCount(0);
  await cell('empty','gm').locator('.dossier-cell-value').click();
  await page.getByRole('button',{name:'添加 GM',exact:true}).click();
  await page.getByRole('textbox',{name:'GM 1 name',exact:true}).fill('打开空目录');
  await page.getByRole('textbox',{name:'GM 1 description',exact:true}).fill('多行指令测试');
  await page.getByRole('textbox',{name:'GM 1 command',exact:true}).fill('open empty\nset value 20');
  await page.getByRole('button',{name:'添加 GM',exact:true}).click();
  await page.getByTitle('删除这条 GM',{exact:true}).last().click();
  await inlineSave();
  await cell('empty','gm').getByRole('button',{name:'复制 GM',exact:true}).click();
  assert.equal((await page.evaluate(()=>navigator.clipboard.readText())).replaceAll('\r\n','\n'),'open empty\nset value 20');
  await cell('empty','name').locator('.dossier-cell-value').click();
  await page.getByRole('textbox',{name:'编辑名称',exact:true}).fill('');
  await page.getByRole('textbox',{name:'编辑名称',exact:true}).press('Enter');
  await expect(page.locator('.dossier-editor [role="alert"]')).toContainText('名称不能为空');
  await page.getByRole('textbox',{name:'编辑名称',exact:true}).fill('空目录已修改');await inlineSave();
  await cell('system_system-checkin','engines').locator('.dossier-group').filter({hasText:'累计界面'}).getByText('TotalUI',{exact:true}).click();
  await page.getByRole('textbox',{name:'编辑工程名',exact:true}).fill('TotalInlineUI');await inlineSave();
  await expect(cell('system_system-checkin','engines')).toContainText('TotalInlineUI');
  await p.library.scan();const updatedSystem=p.library.snapshot.records.find(r=>r.recordId==='system-checkin');
  assert.equal(updatedSystem.payload.screens[0].engines[0],'DailyUI');assert.equal(updatedSystem.payload.screens[1].engines[0],'TotalInlineUI');assert.equal(updatedSystem.payload.screens[0].images.length,2);
  await cell('system_system-checkin','gm').locator('.dossier-cell-value').first().click();
  await page.getByRole('button',{name:'添加 GM',exact:true}).click();await page.getByRole('textbox',{name:'GM 1 command',exact:true}).fill('open system-checkin');await inlineSave();
  await p.library.scan();assert.equal(p.library.snapshot.records.find(r=>r.recordId==='system-checkin').payload.gm[0].command,'open system-checkin');
  await page.route('**/rpc/catalogSave',async route=>{await new Promise(r=>setTimeout(r,300));await route.continue();});
  await cell('empty','engines').locator('.dossier-cell-value').click();await page.getByRole('textbox',{name:'编辑工程名',exact:true}).fill('RapidUI');
  await cell('empty','uiFigma').locator('.dossier-figma>span').click();await page.getByRole('textbox',{name:'编辑UI Figma',exact:true}).fill('https://www.figma.com/design/rapid-ui');await inlineSave();
  await page.unroute('**/rpc/catalogSave');await p.catalog.scan();const rapid=p.catalog.snapshot.records.find(r=>r.recordId==='empty').payload;assert.equal(rapid.engines[0],'RapidUI');assert.equal(rapid.uiFigma,'https://www.figma.com/design/rapid-ui');assert.equal(rapid.gm[0].command,'open empty\nset value 20');
  await cell('activity','engines').locator('.dossier-cell-value').click();
  await page.getByRole('textbox',{name:'编辑工程名',exact:true}).fill('UnsavedConflictDraft');
  await p.catalog.scan();const external=p.catalog.snapshot.records.find(r=>r.recordId==='activity');await p.catalog.save({...external.payload,description:'external edit'},external.heads,'other computer');
  await page.getByRole('textbox',{name:'编辑工程名',exact:true}).press('Control+Enter');
  await expect(page.locator('.dossier-editor [role="alert"]')).toContainText('修改仍保留');
  await expect(page.getByRole('textbox',{name:'编辑工程名',exact:true})).toHaveValue('UnsavedConflictDraft');
  await page.getByRole('textbox',{name:'编辑工程名',exact:true}).press('Escape');await p.catalog.scan();assert.equal(p.catalog.snapshot.records.find(r=>r.recordId==='activity').payload.engines[0],'ActivityUpdated');
  await page.reload();await page.locator('.dossier-view').waitFor();
  await expect(cell('empty','name')).toContainText('空目录已修改');await expect(cell('activity','engines')).toContainText('ActivityDetail');await expect(cell('empty','uiFigma').getByTitle('打开 UI Figma 链接')).toBeVisible();
  await page.screenshot({path:path.join(out,'inline-saved.png')});
  check('单元格直接编辑、空值填写、链接校验、多行工程名、GM 增删复制、名称修改及刷新保留');
  check('系统界面独立保存、保留其他图片和界面、并发冲突保留草稿与修订');
  await page
    .locator('[data-folder-id="activity"]')
    .getByRole("button", { name: "进入", exact: true })
    .click();
  await expect(page.locator(".dossier-view tbody tr")).toHaveCount(2);
  await expect(
    page.locator('[data-folder-id="checkin"] .dossier-picture'),
  ).toHaveCount(4);
  await page
    .locator('[data-folder-id="checkin"] .dossier-picture')
    .first()
    .click();
  await expect(
    page.locator('.dossier-picture[aria-pressed="true"]'),
  ).toHaveCount(2);
  await page
    .locator('[data-folder-id="checkin"] .dossier-picture')
    .first()
    .dblclick();
  await page.getByRole("dialog", { name: "素材审阅" }).waitFor();
  await page.getByRole("button", { name: "关闭审阅", exact: true }).click();
  const box = await page.locator(".dossier-scroll").evaluate((el) => {
    const name = el.querySelector("tbody td").getBoundingClientRect().left;
    el.scrollLeft = 500;
    el.scrollTop = 100;
    return { name, width: el.clientWidth, scrollWidth: el.scrollWidth };
  });
  expect(box.scrollWidth).toBeGreaterThan(box.width);
  const pinned = await page
    .locator(".dossier-scroll tbody td")
    .first()
    .evaluate((el) => el.getBoundingClientRect().left);
  expect(Math.abs(pinned - box.name)).toBeLessThan(2);
  await page.screenshot({ path: path.join(out, "web-scrolled.png") });
  await page.evaluate(() => {
    localStorage.setItem("quick-interface.theme", "dark");
  });
  // Use the same theme setter as the appearance settings.
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  await expect
    .poll(() =>
      page
        .locator(".dossier-scroll tbody td")
        .first()
        .evaluate((el) => getComputedStyle(el).backgroundColor),
    )
    .toBe("rgb(36, 38, 40)");
  await page.screenshot({ path: path.join(out, "web-dark.png") });
  await page.setViewportSize({ width: 900, height: 720 });
  await expect(page.locator(".dossier-scroll")).toBeVisible();
  await page.screenshot({ path: path.join(out, "web-small.png") });
  check("父子汇总同步选中、图片审阅、固定名称列、横向滚动及小窗口");

  const viewer = await app.services.store.createUser({
    username: "dossier-viewer",
    name: "只读验收",
    password: "dossier-test-password",
    admin: false,
  });
  app.services.store.db
    .prepare("INSERT INTO members VALUES(?,?,?)")
    .run(project.id, viewer.id, "viewer");
  const readonly = await browser.newContext();
  const s = await (await readonly.request.get(origin + "/api/session")).json();
  const login = await readonly.request.post(origin + "/api/login", {
    headers: { "x-csrf-token": s.csrf },
    data: { username: "dossier-viewer", password: "dossier-test-password" },
  });
  expect(login.ok()).toBeTruthy();
  const rp = await readonly.newPage();
  await rp.goto(origin);
  await rp.locator(".team-project-card").first().click();
  await rp.getByRole("button", { name: "布局", exact: true }).click();
  await rp.getByLabel("视图排布").selectOption("dossier");
  await expect(rp.locator('.dossier-cell-value.editable')).toHaveCount(0);
  await rp.locator('.dossier-cell-value.readonly').first().click({force:true});await expect(rp.locator('.dossier-editor')).toHaveCount(0);
  await expect(rp.getByRole('button',{name:'编辑资料',exact:true})).toHaveCount(0);
  check("真实只读成员禁止编辑资料");
  await readonly.close();

  const env = {
    ...process.env,
    QUICK_UI_USER_DATA: path.join(dir, "electron-user"),
    QUICK_TEAM_DATA: dir,
    QUICK_TEAM_PORT: String(app.server.address().port),
  };
  delete env.ELECTRON_RUN_AS_NODE;
  desktop = await electron.launch({ args: ["."], env });
  const win = await desktop.firstWindow();
  win.on("pageerror", (e) => errors.push(e.message));
  await win.locator(".seek-shell").waitFor();
  await win.getByRole("button", { name: "布局", exact: true }).click();
  await win.getByLabel("视图排布").selectOption("dossier");
  await expect(win.locator(".dossier-view tbody tr")).toHaveCount(4);
  await win.screenshot({ path: path.join(out, "electron-light.png") });
  await win.reload();
  await win.locator(".dossier-view").waitFor();
  await win
    .locator('[data-folder-id="activity"] .dossier-picture')
    .first()
    .dblclick();
  await win.getByRole("dialog", { name: "素材审阅" }).waitFor();
  check("真实 Electron 桌面加载、资料表重载恢复及图片审阅");
  await win.getByRole("button", { name: "关闭审阅", exact: true }).click();
  await win.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  await win.screenshot({ path: path.join(out, "electron-dark.png") });
  await desktop.close();
  desktop = null;
  for (let n = 0; n < 125; n++)
    await p.catalog.save({
      id: "batch-" + n,
      kind: "folder",
      name: "批量目录-" + n,
    });
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.reload();
  await page.locator(".dossier-view").waitFor();
  await page.locator(".seek-root").click();
  await expect(page.locator(".dossier-view tbody tr")).toHaveCount(120);
  await page
    .getByRole("button", { name: "继续显示（120 / 129）", exact: true })
    .click();
  await expect(page.locator(".dossier-view tbody tr")).toHaveCount(129);
  check("129 行目录分批加载，点击后完整显示");
  expect(errors).toEqual([]);
} finally {
  await fs.writeFile(
    path.join(out, "report.json"),
    JSON.stringify({ checks, errors }, null, 2),
  );
  await desktop?.close();
  await browser.close();
  await app.close();
}
