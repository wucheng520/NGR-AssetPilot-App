import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import catalogModule from "../desktop/catalog.cjs";
import libraryModule from "../desktop/library.cjs";

const { Catalog } = catalogModule;
const { Library, atomicWrite, createLibrary } = libraryModule;

test("migrate directory revisions and persist only the current state", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "finder-current-catalog-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await atomicWrite(path.join(root, "library.json"), JSON.stringify({ format: 1, id: "fixture" }));
  const catalog = new Catalog(root);
  const original = await catalog.save({ kind: "folder", id: "chapter", name: "Old" });
  await catalog.save({ kind: "folder", id: "chapter", name: "New" }, [original.id]);
  await catalog.save({ kind: "folder", id: "removed", name: "Removed", deleted: true });
  const before = (await catalog.scan()).records;

  const { migrateCurrentCatalog } = await import("../desktop/catalog-current.cjs");
  assert.deepEqual(await migrateCurrentCatalog(root), { records: 2, removed: 3 });
  assert.deepEqual(await migrateCurrentCatalog(root), { records: 2, removed: 0 });
  const lib = await new Library(root, path.join(root, ".cache")).open();
  lib.close();

  const reopened = new Catalog(root);
  const snapshot = await reopened.scan();
  const sorted = records => [...records].sort((a, b) => a.recordId.localeCompare(b.recordId));
  assert.deepEqual(sorted(snapshot.records), sorted(before));
  assert.equal(reopened.currentOnly, true);
  assert.equal(await fs.stat(path.join(root, "catalog", "revisions")).then(() => true, () => false), false);

  const two = new Catalog(root);
  const base = before.find(record => record.recordId === "chapter");
  const save = writer => writer.save({ ...base.payload, name: "Another" }, base.heads);
  const results = await Promise.allSettled([save(reopened), save(two)]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  assert.match(results.find(result => result.status === "rejected").reason.message, /刷新/);
  assert.deepEqual((await fs.readdir(path.join(root, "catalog"))).sort(), ["current.json"]);
  assert.equal((await reopened.scan()).records.find(record => record.recordId === "chapter").payload.name, "Another");
});

test("desktop libraries start without history, including an empty older library", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "finder-current-default-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const fresh = path.join(root, "new");
  const older = path.join(root, "old");
  const { prepareDesktopCatalog } = await import("../desktop/catalog-current.cjs");
  const manifest = await createLibrary(fresh, "New desktop library", false, { currentCatalog: true });
  assert.equal(manifest.format, 4);
  await createLibrary(older, "Empty older library");

  for (const library of [fresh, older]) {
    await prepareDesktopCatalog(library);
    const catalog = new Catalog(library);
    await catalog.scan();
    assert.equal(catalog.currentOnly, true);
    const folder = await catalog.save({ kind: "folder", id: "folder", name: "First name" });
    await catalog.save({ kind: "folder", id: "folder", name: "Current name" }, [folder.id]);
    assert.deepEqual(await fs.readdir(path.join(library, "catalog")), ["current.json"]);
    const reopened = new Catalog(library);
    assert.equal((await reopened.scan()).records[0].payload.name, "Current name");
  }
});

test("an older copy cannot overwrite a different current directory during automatic migration", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "finder-current-protect-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await atomicWrite(path.join(root, "library.json"), JSON.stringify({ format: 1, id: "fixture" }));
  const legacy = new Catalog(root);
  const record = await legacy.save({ kind: "folder", id: "folder", name: "Legacy" });
  const { prepareDesktopCatalog, readCurrentCatalog, writeCurrentCatalog } = await import("../desktop/catalog-current.cjs");
  const { checksum, ...current } = record;
  await writeCurrentCatalog(root, [libraryModule.seal({ ...current, payload: { ...current.payload, name: "Synced current" } })]);

  await assert.rejects(prepareDesktopCatalog(root), /当前目录.*不一致/);
  assert.equal((await readCurrentCatalog(root))[0].payload.name, "Synced current");
  assert.equal((await new Catalog(root).scan()).records[0].payload.name, "Legacy");
  assert.equal((await fs.readdir(path.join(root, "catalog", "revisions"))).length, 1);
});

test("two ArtHub replicas sync independent current records without publishing legacy deletions", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "finder-arthub-current-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const a = path.join(root, "a");
  const b = path.join(root, "b");
  await createLibrary(a, "Shared library");
  await fs.mkdir(path.join(a, ".arthub"));
  const seed = new Catalog(a);
  const first = await seed.save({ kind: "folder", id: "first", name: "First" });
  const second = await seed.save({ kind: "folder", id: "second", name: "Second" });
  await fs.cp(a, b, { recursive: true });
  const { prepareDesktopCatalog, currentRecordsDir } = await import("../desktop/catalog-current.cjs");
  const optionsA = await prepareDesktopCatalog(a);
  const optionsB = await prepareDesktopCatalog(b);
  const clientA = new Catalog(a, optionsA);
  const clientB = new Catalog(b, optionsB);
  const edited = await clientA.save({ ...first.payload, name: "First edited" }, [first.id]);
  await clientA.save({ ...edited.payload, name: "First edited again" }, [edited.id]);
  await clientB.save({ ...second.payload, name: "Second edited" }, [second.id]);
  const aFiles = await fs.readdir(currentRecordsDir(a));
  const bFiles = await fs.readdir(currentRecordsDir(b));
  assert.equal(aFiles.length, 1);
  assert.equal(bFiles.length, 1);
  assert.notEqual(aFiles[0], bFiles[0]);
  await fs.copyFile(path.join(currentRecordsDir(a), aFiles[0]), path.join(currentRecordsDir(b), aFiles[0]));
  await fs.copyFile(path.join(currentRecordsDir(b), bFiles[0]), path.join(currentRecordsDir(a), bFiles[0]));
  for (const folder of [a, b]) {
    const catalog = new Catalog(folder, { perRecord: true });
    const snapshot = await catalog.scan();
    assert.deepEqual(snapshot.records.map(record => record.payload.name), ["First edited again", "Second edited"]);
    assert.equal(catalog.currentOnly, true);
    assert.equal((await fs.readdir(path.join(folder, "catalog", "revisions"))).length, 2);
  }
});

test("the directory catalog exposes current records without history or restore methods", () => {
  assert.equal(Catalog.prototype.history, undefined);
  assert.equal(Catalog.prototype.version, undefined);
});

test("a desktop writer cannot write a directory revision even if its manifest returns to a legacy format", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "finder-catalog-revision-fence-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await createLibrary(root, "Directory fixture");
  const catalog = new Catalog(root, { currentWritesOnly: true });
  await assert.rejects(catalog.save({ kind: "folder", id: "item", name: "Name" }), /目录格式已更改/);
  await assert.rejects(fs.stat(path.join(root, "catalog", "revisions")), { code: "ENOENT" });
});
