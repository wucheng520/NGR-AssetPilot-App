const path = require("node:path");
const { z } = require("zod");
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,160}$/);
const scope = z.string().regex(/^(project|folder-[a-zA-Z0-9_-]{1,160})$/);
const project = z
  .object({
    format: z.literal(3),
    storage: z.literal("folder-packages"),
    packageProtocol: z.literal(1),
    id,
    name: z.string().min(1).max(300),
    createdAt: z.string(),
  })
  .passthrough();
const descriptor = z.object({
  scopeId: scope,
  file: z.string(),
  sha256: hash,
  bytes: z.number().int().positive().max(4e9),
  fingerprint: hash,
  name: z.string().max(3000).optional(),
  changeSummary: z
    .object({
      revisions: z.number().int().nonnegative(),
      addedFiles: z.number().int().nonnegative(),
      removedFiles: z.number().int().nonnegative(),
    })
    .optional(),
});
const commit = z.object({
  protocol: z.literal(1),
  projectId: id,
  commitId: z.string().uuid(),
  kind: z.enum(["commit", "checkpoint"]).optional(),
  parentCommitIds: z.array(z.string().uuid()).max(10000),
  author: z.string().max(200),
  createdAt: z.string(),
  message: z.string().max(2000),
  packages: z.array(descriptor).min(1).max(10000),
});
function validatePackagePath(name) {
  if (
    typeof name !== "string" ||
    !name ||
    name.includes("\\") ||
    name.includes(":") ||
    /[?*<>"|\x00-\x1f]/.test(name) ||
    path.isAbsolute(name) ||
    name
      .split("/")
      .some(
        (part) =>
          !part ||
          part === "." ||
          part === ".." ||
          /[. ]$/.test(part) ||
          /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part),
      )
  ) {
    throw Error("数据包路径无效");
  }
  return name;
}
function parseProjectManifest(value) {
  return project.parse(value);
}
function parseCommitLog(raw) {
  if (Buffer.byteLength(raw) > 1024 * 1024)
    throw Error("提交日志超过 1 MiB，请拆分提交");
  const result = commit.parse(JSON.parse(raw));
  const scopes = new Set();
  for (const item of result.packages) {
    if (
      scopes.has(item.scopeId) ||
      item.file !== "packages/" + item.scopeId + "--" + item.sha256 + ".zip"
    ) {
      throw Error("提交日志包引用无效");
    }
    scopes.add(item.scopeId);
  }
  return result;
}
module.exports = { parseProjectManifest, parseCommitLog, validatePackagePath };
