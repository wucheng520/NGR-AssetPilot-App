import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

function setup() {
  const context = vm.createContext({
    projects: [{ id: "ngr", name: "NGR" }], activeProjectId: "ngr",
    knowledgeCacheKey: "", knowledgeCacheValue: null,
  });
  for (const file of ["config.js", "export-template-storage.js", "ai-workflow.js", "naming-knowledge.js"]) {
    vm.runInContext(readFileSync(new URL("../app/js/" + file, import.meta.url), "utf8"), context, { filename: file });
  }
  vm.runInContext("rules = { ...ngrTemplateSchemes[1] }", context);
  return context;
}

test("旧记录补充两个切图名称，保留原候选顺序、最终名和同组序号", () => {
  const context = setup();
  for (const [originalBase, recommendations, extra] of [
    ["按钮底板", ["Button_Base_Plate", "BG", "BG_Normal", "Button"], ["Button_BG", "Btn_BG"]],
    ["按住提示圈", ["Press_And_Hold_The_Prompt_Circle", "Tips", "Tips_Normal"], ["Hold_Tips_Circle", "Hold_Hint_Circle"]],
    ["按钮提示圈", ["Button_Prompt_Circle", "Tips", "Tips_Normal"], ["Button_Tips_Circle", "Btn_Hint_Circle"]],
    ["道具底板[空]", ["Prop_Base_Empty", "BG", "BG_Normal"], ["Item_BG_Empty", "Prop_BG_Empty"]],
    ["道具底板[满]", ["Prop_Base_Full", "BG", "BG_Normal"], ["Item_BG_Full", "Prop_BG_Full"]],
  ]) {
    const asset = { originalBase, recommendations, finalBaseName: "Manual" };
    const expected = [...recommendations, ...extra];
    assert.deepEqual([...context.getAssetRecommendations(asset)], expected);
    assert.equal(asset.finalBaseName, "Manual");
    assert.equal(asset.recommendations.length, expected.length - 2);
    asset.recommendations = expected.map((name) => name + "_01");
    assert.deepEqual([...context.getAssetRecommendations(asset)], asset.recommendations);
  }
});

test("云翻译沿用单次结果，保留首选，展示时不再追加重复候选", async () => {
  const context = setup();
  let calls = 0;
  context.translateFilenameByConfiguredProvider = async () => { calls++; return "Button_Base_Plate"; };
  const asset = { originalBase: "按钮底板", dimensions: { width: 100, height: 100 } };
  const names = await context.makeRecommendationsWithTranslation(asset, undefined, { forceExternal: true });
  assert.equal(calls, 1);
  assert.equal(names[0], "Button_Base_Plate");
  assert.deepEqual([...names.slice(-2)], ["Button_BG", "Btn_BG"]);
  assert.deepEqual([...context.getAssetRecommendations({ ...asset, recommendations: names })], [...names]);
  context.rules.projectName = "yysls";
  const local = context.makeRecommendations(asset);
  assert.ok(local.includes("btn_bg"));
  assert.ok(local.every((name) => /^[a-z0-9_]+$/.test(name)));
});

test("视觉命名和本地规则都能保留七项，过滤重复和无效候选", () => {
  const context = setup();
  const names = ["A", "B", "C", "D", "E", "F", "G", "H"];
  assert.deepEqual([...context.normalizeAiNames(["A", "中文", ...names], [])], names.slice(0, 7));
  assert.deepEqual([...context.normalizeAiNames([], names)], names.slice(0, 7));
  context.rules.filenameRules = names.map((name) => "按钮=" + name).join("\n");
  const local = context.makeRecommendations({ originalBase: "按钮", dimensions: {} });
  assert.equal(local.length, 7);
  assert.equal(new Set(local).size, 7);
});

test("补充候选保留禁用状态，不叠加默认状态或重复序号", () => {
  const context = setup();
  const asset = { originalBase: "按钮_禁用", recommendations: ["Button_Disabled", "Button_Normal"] };
  assert.deepEqual([...context.getAssetRecommendations(asset)], ["Button_Disabled", "Button_Normal", "Btn_Disabled"]);
  asset.originalBase = "按钮底板_01";
  asset.recommendations = ["Button_BG_01", "BG_01"];
  assert.deepEqual([...context.getAssetRecommendations(asset)], ["Button_BG_01", "BG_01", "Btn_BG_01"]);
});
