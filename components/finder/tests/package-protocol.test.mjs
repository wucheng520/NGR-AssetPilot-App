import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const {
  validatePackagePath,
  parseCommitLog,
} = require("../desktop/package-protocol.cjs");
test("数据包拒绝越界与 Windows 特殊路径，提交日志限制大小", () => {
  for (const name of [
    "../file",
    "C:/file",
    "folder/../file",
    "folder\\file",
    "folder/CON",
    "folder/name.",
    "folder//file",
  ]) {
    assert.throws(() => validatePackagePath(name), name);
  }
  assert.equal(validatePackagePath("assets/abc.png"), "assets/abc.png");
  assert.throws(() => parseCommitLog(" ".repeat(1024 * 1024 + 1)), /1 MiB/);
});
