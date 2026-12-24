import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { _electron as electron } from "playwright";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const appEntry = path.join(projectRoot, "desktop", "main", "index.mjs");
const storageKey = "ngr-assetpilot-home-pinned-features-v1";

test("首页快捷功能支持编辑固定项、取消固定并保留选择", { timeout: 45_000 }, async () => {
  fs.mkdirSync(path.join(projectRoot, ".local/tmp"), { recursive: true });
  const runRoot = fs.mkdtempSync(path.join(projectRoot, ".local/tmp", "home-feature-pins-"));
  const electronApp = await electron.launch({
    args: [appEntry],
    cwd: projectRoot,
    env: {
      ...process.env,
      APPDATA: path.join(runRoot, "Roaming"),
      LOCALAPPDATA: path.join(runRoot, "Local"),
      NGR_E2E_USER_DATA: path.join(runRoot, "UserData"),
      ELECTRON_ENABLE_LOGGING: "0",
    },
  });

  try {
    const page = await electronApp.firstWindow();
    await page.waitForLoadState("domcontentloaded");
    await page.waitForFunction(() => Boolean(window.ngrDesktop?.environment?.getInfo));
    const featureState = () => page.evaluate((key) => {
      const dock = document.getElementById("homePinnedFeatures");
      const list = document.getElementById("moreFeaturesList");
      const editor = document.getElementById("moreFeaturePinEditor");
      const more = document.getElementById("moreFeaturesEntry").getBoundingClientRect();
      return {
        stored: localStorage.getItem(key),
        pinned: [...dock.children].map((slot) => slot.dataset.homeFeature),
        menuItems: [...list.querySelectorAll(".more-feature-item")].map((item) => item.id),
        dockFeatureIds: [...dock.querySelectorAll(".home-secondary-feature")].map((item) => item.id),
        listHidden: list.hidden,
        editorHidden: editor.hidden,
        editLabel: document.getElementById("moreFeaturesEdit").textContent,
        choices: [...editor.children].map((row) => ({
          key: row.dataset.pinFeature,
          label: row.querySelector(".feature-pin-choice-label").textContent,
          state: row.querySelector(".feature-pin-state-label").textContent,
          pressed: row.getAttribute("aria-pressed"),
          hasPinIcon: Boolean(row.querySelector(".feature-pin-state svg")),
        })),
        positions: [...dock.querySelectorAll(".home-secondary-feature")].map((item) => {
          const rect = item.getBoundingClientRect();
          return { id: item.id, left: rect.left, right: rect.right, top: rect.top, height: rect.height };
        }),
        more: { left: more.left, right: more.right, top: more.top, height: more.height },
      };
    }, storageKey);

    const initial = await featureState();
    assert.equal(initial.stored, null);
    assert.deepEqual(initial.pinned, ["finder"]);
    assert.deepEqual(initial.dockFeatureIds, ["finderExtensionEntry"]);
    assert.equal(initial.menuItems.length, 6);
    assert.equal(initial.menuItems.includes("finderExtensionEntry"), false);
    assert.equal(initial.listHidden, false);
    assert.equal(initial.editorHidden, true);
    assert.equal(initial.editLabel, "编辑");
    assert.ok(initial.positions[0].left > initial.more.right && Math.abs(initial.positions[0].top - initial.more.top) < 2);

    await page.locator("#moreFeaturesEntry").click();
    await page.locator("#moreFeaturePinEditor").waitFor({ state: "hidden" });
    const headerLayout = await page.evaluate(() => {
      const title = document.querySelector(".more-features-head > strong").getBoundingClientRect();
      const edit = document.getElementById("moreFeaturesEdit").getBoundingClientRect();
      return { titleRight: title.right, editLeft: edit.left, titleTop: title.top, editTop: edit.top };
    });
    assert.ok(headerLayout.editLeft > headerLayout.titleRight);
    assert.ok(Math.abs(headerLayout.editTop - headerLayout.titleTop) < 6);

    await page.locator("#moreFeaturesEdit").click();
    let state = await featureState();
    assert.equal(state.listHidden, true);
    assert.equal(state.editorHidden, false);
    assert.equal(state.editLabel, "完成");
    assert.equal(state.choices.length, 7);
    assert.ok(state.choices.every((choice) => choice.hasPinIcon && choice.label));
    assert.deepEqual(state.choices.filter((choice) => choice.pressed === "true").map((choice) => choice.key), ["finder"]);
    assert.equal(state.choices.find((choice) => choice.key === "finder").state, "已固定");
    assert.ok(state.choices.filter((choice) => choice.key !== "finder").every((choice) => choice.state === "固定"));
    await page.screenshot({ path: path.join(projectRoot, ".local/tmp", "home-feature-pins-edit.png"), fullPage: true });

    await page.locator('[data-pin-feature="finder"]').click();
    state = await featureState();
    assert.equal(await page.locator("#moreFeaturesPopover").isVisible(), true);
    assert.equal(state.stored, "[]");
    assert.deepEqual(state.pinned, []);
    assert.deepEqual(state.dockFeatureIds, []);
    assert.equal(state.choices.find((choice) => choice.key === "finder").pressed, "false");
    assert.equal(state.choices.find((choice) => choice.key === "finder").state, "固定");

    await page.locator("#moreFeaturesEdit").click();
    state = await featureState();
    assert.equal(state.editorHidden, true);
    assert.equal(state.listHidden, false);
    assert.equal(state.editLabel, "编辑");
    assert.equal(state.menuItems.length, 7);
    assert.equal(state.menuItems.includes("finderExtensionEntry"), true);
    assert.equal(await page.locator("#moreFeaturesPopover #finderExtensionEntry").isVisible(), true);

    await page.locator("#moreFeaturesEdit").click();
    await page.locator('[data-pin-feature="finder"]').click();
    await page.locator('[data-pin-feature="localImageSearch"]').click();
    state = await featureState();
    assert.equal(state.stored, JSON.stringify(["finder", "localImageSearch"]));
    assert.deepEqual(state.pinned, ["finder", "localImageSearch"]);
    assert.deepEqual(state.dockFeatureIds, ["finderExtensionEntry", "localImageSearchEntry"]);
    assert.ok(state.positions.every((rect) => rect.left > state.more.right && Math.abs(rect.top - state.more.top) < 2 && Math.abs(rect.height - state.more.height) < 2));
    assert.ok(state.positions[0].right <= state.positions[1].left);

    await page.locator("#moreFeaturesEdit").click();
    state = await featureState();
    assert.equal(state.menuItems.length, 5);
    assert.equal(state.menuItems.includes("finderExtensionEntry"), false);
    assert.equal(state.menuItems.includes("localImageSearchEntry"), false);
    await page.screenshot({ path: path.join(projectRoot, ".local/tmp", "home-feature-pins-two.png"), fullPage: true });
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#moreFeaturesPopover").isVisible(), false);

    await page.reload();
    await page.waitForFunction(() => Boolean(window.ngrDesktop?.environment?.getInfo));
    state = await featureState();
    assert.equal(state.stored, JSON.stringify(["finder", "localImageSearch"]));
    assert.deepEqual(state.pinned, ["finder", "localImageSearch"]);
    assert.equal(state.editorHidden, true);
    assert.equal(state.listHidden, false);

    await page.locator("#moreFeaturesEntry").click();
    await page.locator("#moreFeaturesEdit").click();
    for (const key of ["dailyReport", "tapdReport", "figmaVariants", "figmaSync", "figmaPluginHealth"]) {
      await page.locator(`[data-pin-feature="${key}"]`).click();
    }
    state = await featureState();
    assert.equal(state.pinned.length, 7);
    assert.equal(state.dockFeatureIds.length, 7);
    assert.ok(state.choices.every((choice) => choice.pressed === "true" && choice.state === "已固定"));
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForTimeout(100);
    const wrapped = await page.evaluate(() => {
      const rect = (selector) => {
        const bounds = document.querySelector(selector).getBoundingClientRect();
        return { left: bounds.left, right: bounds.right, top: bounds.top, width: bounds.width, height: bounds.height };
      };
      return {
        more: rect("#moreFeaturesEntry"),
        actions: rect(".home-secondary-actions"),
        pinned: [...document.querySelectorAll("#homePinnedFeatures .home-secondary-feature")].map((item) => {
          const bounds = item.getBoundingClientRect();
          return { left: bounds.left, right: bounds.right, top: bounds.top, width: bounds.width, height: bounds.height };
        }),
        viewportWidth: innerWidth,
      };
    });
    assert.ok(wrapped.actions.left >= 0 && wrapped.actions.right <= wrapped.viewportWidth, JSON.stringify(wrapped));
    assert.ok(wrapped.pinned.every((rect) => rect.width > 0 && rect.left >= wrapped.actions.left && rect.right <= wrapped.actions.right && rect.left >= wrapped.more.right));
    assert.ok(Math.abs(wrapped.pinned[0].top - wrapped.more.top) < 2);
    assert.ok(wrapped.pinned.some((rect) => rect.top > wrapped.more.top + 10));
    await page.screenshot({ path: path.join(projectRoot, ".local/tmp", "home-feature-pins-all-1280.png"), fullPage: true });

    await page.locator("#localImageSearchEntry").click();
    await page.waitForFunction(() => document.querySelector("#localImageSearchView")?.classList.contains("active"));
    assert.equal(await page.locator("#moreFeaturesPopover").isVisible(), false);
  } finally {
    await electronApp.close();
  }
});
