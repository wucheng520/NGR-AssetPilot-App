// Immutable revisions are re-read only when their size or mtime changes.
// A corrupt incoming file is retried on the next scan; callers retain last-good data.
const fs = require("node:fs/promises");
const path = require("node:path");
async function readRevisions(dir, cache, validate, decode = (raw, name) => [validate(JSON.parse(raw), name)]) {
  // Git does not preserve empty directories. A catalog-only project has no system revisions yet.
  const names = (await fs.readdir(dir).catch(error => {if(error.code === 'ENOENT')return [];throw error;})).filter((n) => n.endsWith(".json")),
    records = [],
    warnings = [];
  for (let offset = 0; offset < names.length; offset += 64)
    await Promise.all(
      names.slice(offset, offset + 64).map(async (name) => {
        try {
          const old = cache.get(name);
          if (cache.watched && old) {
            records.push(...old.records);
            return;
          }
          const file = path.join(dir, name),
            stat = await fs.stat(file),
            key = stat.mtimeMs + ":" + stat.size;
          let revisions;
          if (old?.key === key) revisions = old.records;
          else {
            revisions = decode(await fs.readFile(file, "utf8"), name);
            cache.set(name, { key, records:revisions });
          }
          records.push(...revisions);
        } catch (e) {
          cache.delete(name);
          warnings.push(name + ": " + e.message);
        }
      }),
    );
  return { records, warnings, names };
}
function watchRevisions(dir, cache) {
  // Server-owned revisions are immutable. Directory events invalidate an externally
  // changed file; a watcher failure falls back to stat-based verification.
  const watcher = require("node:fs").watch(dir, (_event, name) => {
    if (name) cache.delete(String(name));
    else cache.clear();
  });
  cache.watched = true;
  watcher.on("error", () => {
    cache.watched = false;
    cache.clear();
  });
  return watcher;
}
module.exports = { readRevisions, watchRevisions };
