import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

test("索引调度只把可索引内容哈希作为向量计算依据", () => {
  const { summarizeEntries } = require("../desktop/index-schedule.cjs");
  const base = [
    { hash: "a".repeat(64), path: "E:\\cache\\a.png", systemId: "s1", screenId: "p1", imageId: "i1" },
    { hash: "b".repeat(64), path: "E:\\cache\\b.png", recordId: "record-b", screenId: "", imageId: "record-b" },
  ];
  const first = summarizeEntries(base);
  const reordered = summarizeEntries([...base].reverse());
  assert.equal(first.contentHash, reordered.contentHash);
  assert.equal(first.mappingHash, reordered.mappingHash);
  assert.equal(first.contentCount, 2);
  assert.equal(first.mappingCount, 2);

  const metadataOnly = base.map((entry) => ({ ...entry, path: entry.path, name: "无关名称" }));
  assert.equal(summarizeEntries(metadataOnly).contentHash, first.contentHash);

  const duplicateMapping = [...base, { ...base[0], imageId: "i2" }];
  const mapped = summarizeEntries(duplicateMapping);
  assert.equal(mapped.contentHash, first.contentHash, "同一 hash 的新记录映射不触发向量重算");
  assert.notEqual(mapped.mappingHash, first.mappingHash, "同一 hash 的新记录仍需刷新 activeEntries 映射");

  const replacement = [...base.slice(1), { ...base[0], hash: "c".repeat(64), imageId: "i3" }];
  assert.notEqual(summarizeEntries(replacement).contentHash, first.contentHash);
});

test("目录读取错误稳定区分缺失、权限和身份变化", () => {
  const { classifyStorageError } = require("../desktop/index-schedule.cjs");
  assert.equal(classifyStorageError(Object.assign(Error("missing"), { code: "ENOENT" })).state, "folder-missing");
  assert.equal(classifyStorageError(Object.assign(Error("denied"), { code: "EACCES" })).state, "permission-denied");
  assert.equal(classifyStorageError(Object.assign(Error("identity"), { code: "LIBRARY_IDENTITY_CHANGED" })).state, "identity-changed");
  assert.equal(classifyStorageError(Error("bad json")).state, "read-error");
});
