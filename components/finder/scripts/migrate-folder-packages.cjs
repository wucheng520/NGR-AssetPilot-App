const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs/promises");
const { FolderWorkspace } = require("../desktop/folder-workspace.cjs");
async function main() {
  const [source, target] = process.argv.slice(2);
  if (!source || !target)
    throw Error(
      "用法：node scripts/migrate-folder-packages.cjs <原资料库目录> <新的空同步目录>",
    );
  const work = await fs.mkdtemp(
    path.join(os.tmpdir(), "qif-folder-migration-"),
  );
  const project = await FolderWorkspace.migrate(source, target, work);
  console.log(
    JSON.stringify({
      projectId: project.id,
      name: project.name,
      syncRoot: path.resolve(target),
      temporary: work,
    }),
  );
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
