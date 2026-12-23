const path = require("node:path");
const fs = require("node:fs/promises");
async function removeInside(base, target) {
  const root = path.resolve(base),
    resolved = path.resolve(target);
  if (
    !resolved.toLowerCase().startsWith((root + path.sep).toLowerCase()) ||
    resolved === root
  )
    throw Error("拒绝删除目标目录之外的路径");
  await fs.rm(resolved, { recursive: true, force: true });
}
module.exports = { removeInside };
