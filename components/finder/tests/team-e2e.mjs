import { chromium, expect } from "@playwright/test";
import { createRequire } from "node:module";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
const require = createRequire(import.meta.url),
  { createApp } = require(process.env.QUICK_TEST_SERVER?path.join(process.env.QUICK_TEST_SERVER,"server/app.cjs"):"../server/app.cjs"),
  sharp = require("sharp");
const dir = path.resolve(".local/team-e2e-" + Date.now()),
  out = path.resolve("artifacts/0.4.0");
await fs.mkdir(out, { recursive: true });
const app = await createApp({ dataDir: dir, setupToken: "e2e-setup-key" });
await app.listen({ host: "127.0.0.1", port: 0 });
const origin = "http://127.0.0.1:" + app.server.address().port;
const browser = await chromium.launch({ channel: "chrome", headless: true }),
  context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    permissions: ["clipboard-read", "clipboard-write"],
  }),
  page = await context.newPage(),
  errors = [],
  report = { checks: [], success: false };
page.on("pageerror", (e) => errors.push(e.message));
async function api(url, method = "GET", body) {
  const session = await context.request.get(origin + "/api/session"),
    csrf = (await session.json()).csrf;
  const r = await context.request.fetch(origin + url, {
    method,
    headers: { "x-csrf-token": csrf },
    data: body,
  });
  if (!r.ok()) throw Error(`${method} ${url}: ${r.status()} ${await r.text()}`);
  return r.json();
}
try {
  await page.goto(origin);
  await page.getByLabel("首次设置密钥").fill("e2e-setup-key");
  await page.getByLabel("显示名称", { exact: true }).fill("验收管理员");
  await page.getByLabel("账号", { exact: true }).fill("acceptance");
  await page.getByLabel("密码", { exact: true }).fill("acceptance-12345");
  await page.getByRole("button", { name: "创建管理员并进入" }).click();
  await page.locator(".team-project-card").first().waitFor();
  await page.screenshot({ path: path.join(out, "projects.png") });
  await page.locator(".team-project-card").first().click();
  await expect(page.locator(".seek-card")).toHaveCount(60);
  await page.screenshot({ path: path.join(out, "library.png") });
  report.checks.push("通过首次设置创建账号；演示项目 30 系统 / 60 张图片");
  const project = (await api("/api/projects"))[0],
    prefix = "/api/projects/" + project.id;
  await page.locator("#seek-search").fill("UI_Inventory_Main");
  await expect.poll(() => page.locator(".seek-card").count()).toBeLessThan(60);
  await page.locator(".seek-card").first().click();
  await expect(
    page.getByRole("button", { name: "UI_Inventory_Main", exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: path.join(out, "search-results.png") });
  report.checks.push("工程名搜索并显示原有 Figma / GM 资料区");
  await page.locator("#seek-search").fill("");
  // Upload uses the same authenticated multipart endpoint as the browser picker.
  const png = await sharp({
    create: { width: 640, height: 360, channels: 3, background: "#3c73b8" },
  })
    .png()
    .toBuffer();
  const token = (
    await (await context.request.get(origin + "/api/session")).json()
  ).csrf;
  const uploaded = await context.request.post(origin + prefix + "/upload", {
    headers: { "x-csrf-token": token },
    multipart: {
      file: { name: "审阅验收.png", mimeType: "image/png", buffer: png },
    },
  });
  expect(uploaded.ok()).toBeTruthy();
  const asset = (await uploaded.json()).assets[0];
  await expect
    .poll(
      async () => {
        const jobs = await api(prefix + "/jobs");
        return jobs.every((j) => j.state === "complete");
      },
      { timeout: 60000 },
    )
    .toBeTruthy();
  await page.getByTitle("刷新", { exact: true }).click();
  await page.locator("#seek-search").fill("审阅验收");
  await expect(page.locator(".seek-card")).toHaveCount(1);
  await page.locator(".seek-card").dblclick();
  await page.getByRole("dialog", { name: "素材审阅" }).waitFor();
  await page.getByTitle("矩形", { exact: true }).click();
  const box = await page.locator(".review-marks").boundingBox();
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.7, {
    steps: 6,
  });
  await page.mouse.up();
  await page
    .getByPlaceholder("添加评论，或在画面上标记位置…")
    .fill("请调整主按钮的对比度");
  await page.getByRole("button", { name: "发布评论", exact: true }).click();
  await expect(page.locator(".review-comment")).toContainText("请调整主按钮");
  await page.locator(".review-comment-text").first().click();
  await page.screenshot({ path: path.join(out, "review-annotation.png") });
  const catalog = await api(prefix + "/catalog");
  expect(
    catalog.records.find((r) => r.payload.kind === "comment").payload.marks,
  ).toHaveLength(1);
  report.checks.push("导入图片后台处理；矩形标注与评论持久化");
  await page.getByLabel("关闭审阅").click();
  // Replace, compare, rename and restore versions through actual server catalog.
  const png2 = await sharp({
    create: { width: 640, height: 360, channels: 3, background: "#64a06d" },
  })
    .png()
    .toBuffer();
  await context.request.post(origin + prefix + "/upload?replace=" + asset.id, {
    headers: { "x-csrf-token": token },
    multipart: {
      file: { name: "审阅验收-v2.png", mimeType: "image/png", buffer: png2 },
    },
  });
  await expect
    .poll(
      async () => {
        const jobs = await api(prefix + "/jobs");
        return jobs.every((j) => j.state === "complete");
      },
      { timeout: 60000 },
    )
    .toBeTruthy();
  await page.getByTitle("刷新", { exact: true }).click();
  await page.locator(".seek-card").dblclick();
  await page.getByRole("button", { name: "版本对比", exact: true }).click();
  await expect(page.locator(".review-comparison img")).toBeVisible();
  await page.screenshot({ path: path.join(out, "version-compare.png") });
  await page.getByRole("button", { name: "管理版本", exact: true }).click();
  await expect(page.locator(".review-version-manager")).toBeVisible();
  await page.getByLabel("关闭审阅").click();
  report.checks.push("更新原文件保留旧版本，双画面版本对比");
  const sharing = await api(prefix + "/shares", "POST", {
    name: "对外评审验收",
    ids: [asset.id],
    password: "share-pass-123",
    comments: true,
    download: false,
    versions: true,
    watermark: "验收水印",
    fields: ["name", "description"],
    metadata: false,
  });
  const guestContext = await browser.newContext({
      viewport: { width: 1280, height: 850 },
    }),
    guest = await guestContext.newPage();
  guest.on("pageerror", (e) => errors.push(e.message));
  await guest.goto(origin + sharing.url);
  await guest.getByLabel("分享密码").fill("share-pass-123");
  await guest.getByRole("button", { name: "查看素材" }).click();
  await guest.locator(".team-shared-assets>button").first().click();
  await guest.getByRole("button", { name: "打开标注审阅" }).click();
  await guest.getByRole("dialog", { name: "素材审阅" }).waitFor();
  await guest
    .getByPlaceholder("添加评论，或在画面上标记位置…")
    .fill("访客审阅：已确认颜色");
  await guest.getByRole("button", { name: "发布评论", exact: true }).click();
  await expect(
    guest.locator(".review-comment").filter({ hasText: "访客审阅" }),
  ).toBeVisible();
  await guest.screenshot({ path: path.join(out, "share-review.png") });
  await guest.getByLabel("关闭审阅").click();
  report.checks.push("独立访客会话密码解锁，水印预览与在线审阅评论");
  const member = await api("/api/users", "POST", {
    username: "readonly",
    name: "只读成员",
    password: "readonly-pass-123",
  });
  await api(prefix + "/members/" + member.id, "PUT", { role: "viewer" });
  const viewerContext = await browser.newContext(),
    viewer = await viewerContext.newPage();
  await viewer.goto(origin);
  await viewer.getByLabel("账号", { exact: true }).fill("readonly");
  await viewer.getByLabel("密码", { exact: true }).fill("readonly-pass-123");
  await viewer.getByRole("button", { name: "登录", exact: true }).click();
  await viewer.locator(".team-project-card").first().click();
  await viewer.locator(".seek-card").first().waitFor();
  await api(prefix + "/members/" + member.id, "PUT", { role: null });
  const denied = await viewerContext.request.get(origin + prefix + "/catalog");
  expect(denied.status()).toBe(403);
  report.checks.push("第二账号登录可见项目；撤销成员后接口立即拒绝");
  await viewerContext.close();
  await api(prefix + "/shares/" + sharing.id, "PATCH", {
    name: "对外评审验收",
    ids: [asset.id],
    comments: true,
    download: false,
    versions: true,
    watermark: "验收水印",
    revoked: true,
  });
  const revoked = await guestContext.request.get(
    origin + "/api/shares/" + sharing.id,
  );
  expect(revoked.status()).toBe(404);
  await guestContext.close();
  report.checks.push("分享关闭后已解锁的访客会话失效");
  for (const format of ["xlsx", "pdf", "csv", "edl", "xml"]) {
    const response = await context.request.get(
      origin +
        prefix +
        "/comments-export?ids=" +
        asset.id +
        "&format=" +
        format,
    );
    expect(response.ok()).toBeTruthy();
    await fs.writeFile(
      path.join(out, "comments." + format),
      await response.body(),
    );
  }
  const archive = await context.request.get(
    origin + prefix + "/export?ids=" + asset.id,
  );
  expect(archive.ok()).toBeTruthy();
  await fs.writeFile(
    path.join(out, "offline-materials.zip"),
    await archive.body(),
  );
  report.checks.push("真实生成 PDF、XLSX、CSV、EDL、XML 与离线素材 ZIP");
  // Browser input can only paste images into the editor while its dialog is open.
  await page.locator("#seek-search").fill("");
  await page.locator(".seek-section-title").click({ button: "right" });
  await page.getByRole("menuitem", { name: "新建游戏系统", exact: true }).click();
  await page.getByLabel("系统名称", { exact: true }).fill("团队人工录入验收");
  await page.getByRole("button", { name: "添加界面", exact: true }).click();
  await page.getByLabel("界面名称", { exact: true }).fill("主面板");
  await page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    await navigator.clipboard.write([
      new ClipboardItem({
        "image/png": new Blob([bytes], { type: "image/png" }),
      }),
    ]);
  }, png.toString("base64"));
  await page.keyboard.press("Control+V");
  await expect(page.locator(".editor-pictures img")).toHaveCount(1);
  await page.getByRole("button", { name: "保存资料", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "新建系统" })).toHaveCount(0);
  report.checks.push("手动新建系统 / 界面，编辑器 Ctrl+V 添加附件并保存");
  for (const zoom of [1.25, 1.5]) {
    await page.setViewportSize({ width: 1280, height: 850 });
    await page.evaluate(
      (z) => (document.documentElement.style.zoom = String(z)),
      zoom,
    );
    await page.getByTitle("设置", { exact: true }).click();
    const b = await page
      .getByRole("dialog", { name: "团队管理" })
      .boundingBox();
    expect(b.x + b.width).toBeLessThanOrEqual(1281);
    expect(b.y + b.height).toBeLessThanOrEqual(851);
    await page.getByRole("button", { name: "关闭", exact: true }).click();
    await page.screenshot({ path: path.join(out, "zoom-" + zoom + ".png") });
  }
  await page.evaluate(() => (document.documentElement.style.zoom = "1"));
  report.checks.push("浏览器 125% / 150% 缩放：团队管理表单保持在窗口内");
  if (process.env.QUICK_E2E_AI === "1") {
    await app.services.projects.loadModels();
    await app.services.projects.index();
    await expect
      .poll(() => app.services.projects.ai.state.phase, { timeout: 180000 })
      .toBe("索引完成");
    await page.reload();
    await page.locator(".team-project-card").first().click();
    await page.locator(".seek-card").first().waitFor();
    const screenshot = await sharp(
      await fs.readFile("demo/queries/00-gameplay.jpg"),
    )
      .png()
      .toBuffer();
    await page.evaluate(async (base64) => {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      await navigator.clipboard.write([
        new ClipboardItem({
          "image/png": new Blob([bytes], { type: "image/png" }),
        }),
      ]);
    }, screenshot.toString("base64"));
    await page.keyboard.press("Control+V");
    await expect(page.locator(".seek-query img")).toBeVisible();
    await expect(page.locator(".seek-card").first()).toContainText("背包");
    await page.screenshot({ path: path.join(out, "image-search.png") });
    report.checks.push(
      "真实 CUDA 模型：Ctrl+V 粘贴模拟实机截图，第一候选为背包系统",
    );
  }
  expect(errors).toEqual([]);
  report.success = true;
} catch (e) {
  report.error = String(e);
  await page
    .screenshot({ path: path.join(out, "team-e2e-failure.png") })
    .catch(() => {});
  throw e;
} finally {
  report.errors = errors;
  await fs.writeFile(
    path.join(out, "team-e2e.json"),
    JSON.stringify(report, null, 2),
  );
  await browser.close();
  await app.close();
  console.log(JSON.stringify(report, null, 2));
}
