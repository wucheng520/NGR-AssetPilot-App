import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildDossierRows,
  findDuplicateProjectNames,
  folderContains,
  matchesFolderMetadata,
} from "../src/dossier.ts";

const folders = [
  { id: "parent", name: "活动", engines: ["ActivityUI"] },
  {
    id: "child",
    name: "签到",
    folderId: "parent",
    gm: [{ name: "开活动", description: "", command: "open checkin" }],
  },
  { id: "empty", name: "待整理" },
];
const assets = [
  { id: "one", name: "主界面", type: "image", folderId: "parent" },
  { id: "two", name: "签到图", type: "image", folderId: "child" },
  { id: "video", name: "演示", type: "video", folderId: "child" },
  {
    id: "gone",
    name: "已删除",
    type: "image",
    folderId: "child",
    deleted: true,
  },
  { id: "loose", name: "未分类", type: "image" },
];
test("目录递归汇总、空目录、未分类及父子共用同一素材 ID", () => {
  const root = buildDossierRows({ folders, assets });
  assert.deepEqual(
    root.map((r) => r.id),
    ["parent", "empty", "dossier-unfiled"],
  );
  assert.deepEqual(
    root[0].assets.map((a) => a.id),
    ["one", "two", "video"],
  );
  const inside = buildDossierRows({ folders, assets, folder: "parent" });
  assert.deepEqual(
    inside.map((r) => r.id),
    ["parent", "child"],
  );
  assert.equal(inside[0].assets[1], inside[1].assets[0]);
  assert.equal(
    inside[1].assets.some((a) => a.id === "gone"),
    false,
  );
});
test("已筛选素材只汇总命中结果；空目录资料命中可上溯显示", () => {
  assert.deepEqual(
    buildDossierRows({
      folders,
      assets: [assets[1]],
      filtered: true,
    })[0].assets.map((a) => a.id),
    ["two"],
  );
  assert.deepEqual(
    buildDossierRows({ folders, assets: [], filtered: true }).map((r) => r.id),
    [],
  );
  assert.deepEqual(
    buildDossierRows({
      folders,
      assets: [],
      filtered: true,
      metadataMatches: ["child"],
    }).map((r) => r.id),
    ["parent"],
  );
  assert.equal(matchesFolderMetadata(folders[0], "ActivityUI", "engine"), true);
  assert.equal(matchesFolderMetadata(folders[1], "open checkin", "gm"), true);
  assert.equal(
    matchesFolderMetadata(folders[1], "open checkin", "name"),
    false,
  );
});
test("系统按界面保留全部资料和 GM，缺图和空界面仍可展示", () => {
  const system = {
    id: "system_s",
    name: "签到系统",
    system: {
      payload: {
        gm: [{ name: "系统 GM", command: "open" }],
        screens: [
          {
            id: "a",
            name: "每日签到",
            engines: ["DailyUI"],
            uiFigma: "https://figma.com/a",
          },
          {
            id: "b",
            name: "累计签到",
            engines: ["TotalUI"],
            uiFigma: "https://figma.com/b",
          },
        ],
      },
    },
  };
  const row = buildDossierRows({ folders: [system], assets: [] })[0];
  assert.equal(row.groups[1].uiFigma, "https://figma.com/a");
  assert.equal(row.groups[2].uiFigma, "https://figma.com/b");
  assert.equal(matchesFolderMetadata(system, "TotalUI", "engine"), true);
});
test("目录循环不导致递归失控；已删除目录不生成行", () => {
  const cycle = [
    { id: "a", name: "a", folderId: "b" },
    { id: "b", name: "b", folderId: "a" },
  ];
  assert.equal(folderContains(cycle, "missing", "a"), false);
  assert.equal(folderContains(cycle, "b", "a"), true);
  assert.equal(
    buildDossierRows({
      folders: [{ id: "gone", name: "gone", deleted: true }],
      assets: [],
    }).length,
    0,
  );
});

test("同项目跨子目录按名称和工程名提示重复，排除其他项目和已删除记录", () => {
  const entries = [
    { id: "project", name: "项目", folderType: "group" },
    { id: "other", name: "其他项目", folderType: "group" },
    { id: "shop", name: "商城", folderType: "group", folderId: "project" },
    { id: "event", name: "活动", folderType: "group", folderId: "project" },
    { id: "first", name: "LotteryUI", engines: ["LotteryUI"], folderId: "shop" },
    { id: "second", name: "抽奖", engines: [" ＬＯＴＴＥＲＹＵＩ "], folderId: "event" },
    { id: "separate", name: "LotteryUI", folderId: "other" },
    { id: "gone", name: "LotteryUI", folderId: "project", deleted: true },
    { id: "gone-child", name: "LotteryUI", folderId: "gone" },
  ];
  assert.deepEqual(findDuplicateProjectNames(entries), [{
    id: "project:lotteryui",
    name: "LotteryUI",
    entries: [
      { id: "first", path: "项目 / 商城 / LotteryUI" },
      { id: "second", path: "项目 / 活动 / 抽奖" },
    ],
  }]);
});
