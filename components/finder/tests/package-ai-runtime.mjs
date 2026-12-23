import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { AI } = require("../desktop/ai.cjs");
const { createLibrary } = require("../desktop/library.cjs");
const { Catalog } = require("../desktop/catalog.cjs");
const { FolderWorkspace } = require("../desktop/folder-workspace.cjs");
const { fileHash } = require("../desktop/folder-package.cjs");
const temp = await fs.mkdtemp(path.join(os.tmpdir(), "qif-folder-gpu-"));
const source = path.join(temp, "source"),
  remote = path.join(temp, "remote"),
  resources = path.join(temp, "resources");
await fs.mkdir(resources);
await fs.symlink(
  path.resolve(".local/rtx-worker-slim"),
  path.join(resources, "worker"),
  "junction",
);
await createLibrary(source, "本机索引验证");
const catalog = new Catalog(source);
await catalog.save({
  id: "images",
  kind: "folder",
  name: "图片目录",
  folderId: "",
});
const image = (await fs.readdir("demo/library/assets")).find((name) =>
  name.endsWith(".png"),
);
await catalog.importFile(
  path.resolve("demo/library/assets", image),
  "images",
  "测试",
);
await FolderWorkspace.migrate(source, remote, path.join(temp, "migration"));
async function snapshot(dir) {
  const files = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory())
      for (const child of await snapshot(file))
        files.push(entry.name + "/" + child);
    else files.push(entry.name + ":" + (await fileHash(file)));
  }
  return files.sort();
}
const before = await snapshot(remote),
  report = [];
for (const name of ["a", "b"]) {
  const workspace = await FolderWorkspace.open({
    syncRoot: remote,
    dataRoot: path.join(temp, name),
  });
  const ai = new AI({ packaged: true, resources, root: path.resolve(".") });
  try {
    const ready = await ai.load(
      path.resolve(".local/rtx-model"),
      path.join(workspace.dataRoot, "cache", "vectors"),
    );
    const entries = await new Catalog(workspace.root).imageEntries();
    await ai.call("index", { entries });
    for (let attempt = 0; attempt < 240; attempt++) {
      if (
        (
          await ai.call("index_status", {
            hashes: entries.map((item) => item.hash),
          })
        ).done === entries.length
      )
        break;
      if (attempt === 239) throw Error("本机图片索引超时");
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    const indexed = await ai.call("status");
    assert.equal(indexed.assetEncodes, 1);
    await ai.call("index", { entries });
    assert.equal((await ai.call("status")).assetEncodes, 1);
    const result = await ai.call("query", {
      image: entries[0].path,
      allowed: entries.map((item) => item.hash),
    });
    assert.equal(result.matches[0].hash, entries[0].hash);
    assert.deepEqual(await snapshot(remote), before);
    report.push({
      client: name,
      backend: ready.backend,
      device: ready.device,
      assetEncodes: indexed.assetEncodes,
      queryMs: result.ms,
    });
  } finally {
    const child = ai.child;
    ai.close();
    if (child && child.exitCode === null)
      await new Promise((resolve) => child.once("exit", resolve));
    await workspace.close();
  }
}
console.log(
  JSON.stringify({
    twoLocalIndexes: true,
    unchangedSyncDirectory: true,
    report,
    artifacts: temp,
  }),
);
