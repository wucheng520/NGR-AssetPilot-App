const path = require("node:path");
const { atomicWrite } = require("../desktop/library.cjs");

// Compatibility writer for legacy server storage. This module is excluded from desktop builds.
async function publishLegacyCatalogRevision(catalog, revision) {
  await (catalog.publish || atomicWrite)(
    path.join(catalog.writeRoot || catalog.root, "catalog", "revisions", revision.id + ".json"),
    JSON.stringify(revision),
  );
}
module.exports = { publishLegacyCatalogRevision };
