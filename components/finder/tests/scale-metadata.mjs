import fs from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const {
  createLibrary,
  Library,
  seal,
  textRank,
} = require("../desktop/library.cjs");
const root = path.resolve(".local/scale-library");
const template = JSON.parse(
  await fs.readFile("demo/library/revisions/demo-revision-00.json", "utf8"),
).payload;
const image = template.screens[0].images[0];
try {
  await fs.access(path.join(root, "library.json"));
} catch {
  await createLibrary(root, "合成容量测试");
  await fs.copyFile(
    path.resolve("demo/library/assets", image.hash + ".png"),
    path.join(root, "assets", image.hash + ".png"),
  );
  for (let i = 0; i < 5000; i++) {
    const payload = structuredClone(template);
    payload.id = "scale-" + i;
    payload.name = "合成系统 " + i;
    payload.aliases = [];
    payload.screens = Array.from({ length: 10 }, (_, j) => ({
      ...structuredClone(template.screens[0]),
      id: `screen-${i}-${j}`,
      name: "界面 " + j,
      engines: [`UI_Scale_${i}_${j}`],
      images: [{ ...image, id: `image-${i}-${j}` }],
    }));
    const revision = seal({
      format: 1,
      id: "revision-" + i,
      recordId: payload.id,
      parents: [],
      editor: "合成容量测试",
      device: "scale",
      createdAt: new Date().toISOString(),
      payload,
    });
    await fs.writeFile(
      path.join(root, "revisions", revision.id + ".json"),
      JSON.stringify(revision),
    );
  }
}
const start = performance.now();
const lib = await new Library(root, path.resolve(".local/scale-cache")).open();
const openMs = performance.now() - start;
const t = performance.now();
const entries = await lib.imageEntries();
const assetScanMs = performance.now() - t;
const q = performance.now();
const results = lib.snapshot.records.filter(
  (r) => textRank(r.payload, "UI_Scale_4933_8") > 0,
);
const textMs = performance.now() - q;
const report = {
  synthetic: true,
  systems: lib.snapshot.records.length,
  imageAssociations: entries.entries.length,
  uniqueSourceImages: 1,
  openMs,
  assetScanMs,
  textMs,
  results: results.map((x) => x.recordId),
  boundary:
    "5000 metadata records with 50000 image associations; one reusable placeholder, NOT a 50000-image encoding benchmark.",
};
lib.close();
await fs.writeFile(
  "artifacts/scale-metadata.json",
  JSON.stringify(report, null, 2),
);
console.log(JSON.stringify(report, null, 2));
