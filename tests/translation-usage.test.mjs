import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

async function setup(storage, snapshot = null) {
  const counters = [{}, {}];
  const tip = {};
  const context = vm.createContext({
    document: { querySelectorAll: () => counters, getElementById: () => tip },
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    translationSettings: { provider: "cfc" },
    hasDesktopTranslationAuthorization: () => true,
    baiduTextCache: new Map(),
    window: {
      ngrDesktop: { localTools: { action: async () => snapshot } },
      NgrDesktopBridge: {
        isDesktopRuntime: () => true,
        requestProvider: async () => ({ ok: true, json: async () => ({ trans_result: [{ dst: "Button" }] }) }),
      },
    },
  });
  for (const file of ["translation-usage.js", "naming-knowledge.js"]) {
    vm.runInContext(readFileSync(new URL("../app/js/" + file, import.meta.url), "utf8"), context, { filename: file });
  }
  await new Promise(resolve => setImmediate(resolve));
  return {
    context,
    tip,
    check(label) { assert.deepEqual(counters.map(counter => counter.textContent), [label, label]); },
  };
}

test("没有后台总数时标明下限，本机请求跨重启保留，缓存命中和自有翻译不累加", async () => {
  const storage = new Map();
  const { context, check, tip } = await setup(storage);
  check("1,027+ 次");
  assert.match(tip.textContent, /下限/);
  await context.translateTextByApi("按钮", "zh", "en");
  await context.translateTextByApi("按钮", "zh", "en");
  check("1,028+ 次");
  context.translationSettings.provider = "baidu";
  await context.translateTextByApi("图标", "zh", "en");
  (await setup(storage)).check("1,028+ 次");
});

test("后台累计快照优先，不叠加本机请求，离线和过期数据不覆盖较新快照", async () => {
  const storage = new Map();
  const { context, check, tip } = await setup(storage, { count: 12345, asOf: "2026-12-28" });
  check("12,345 次");
  assert.match(tip.textContent, /2026/);
  await context.translateTextByApi("图标", "zh", "en");
  check("12,345 次");
  for (const data of [null, { count: 9999, asOf: "2026-11-25" }, { count: 12346, asOf: "invalid" }]) {
    (await setup(storage, data)).check("12,345 次");
  }
});
