import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const finder = path.join(root, "components", "finder");

export async function prepareBuiltinFinder(destination, env = process.env) {
  const pkg = JSON.parse(await fs.readFile(path.join(finder, "package.json"), "utf8"));
  const temp = path.join(root, ".local", "tmp");
  await fs.mkdir(temp, { recursive: true });
  const build = await fs.mkdtemp(path.join(temp, "finder-"));
  try {
    for (const args of [
      ["node_modules/typescript/bin/tsc", "--noEmit"],
      ["node_modules/vite/bin/vite.js", "build", "--outDir", path.join(build, "dist")],
      ["node_modules/electron-builder/out/cli/cli.js", "--win", "dir", "--x64", "--publish", "never",
        "--config", path.join(finder, "host-builder.cjs")],
    ]) {
      execFileSync(process.execPath, args, {
        cwd: finder, stdio: "inherit", env: { ...env, NGR_FINDER_BUILD: build },
      });
    }
    const resources = path.join(build, "win-unpacked", "resources");
    const archive = path.join(resources, "app.asar");
    const unpacked = await fs.stat(path.join(resources, "app.asar.unpacked")).catch(error => {
      if (error.code !== "ENOENT") throw error;
    });
    if (unpacked) throw new Error("Finder 包含宿主未携带的 ASAR 解包文件");
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(archive)) hash.update(chunk);
    const manifest = { version: pkg.version, hostApi: 1, bytes: (await fs.stat(archive)).size, sha256: hash.digest("hex") };
    await fs.mkdir(path.join(destination, "resources"), { recursive: true });
    await fs.copyFile(archive, path.join(destination, "resources", "app.asar"));
    await fs.writeFile(path.join(destination, "component.json"), JSON.stringify(manifest, null, 2));
  } finally {
    await fs.rm(build, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  await prepareBuiltinFinder(path.join(root, ".local", "build", "finder-builtin"));
}
