const crypto = require("node:crypto");
const path = require("node:path");

function digest(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function entryOwner(entry) {
  return [
    entry.hash || "",
    entry.systemId || "",
    entry.screenId || "",
    entry.imageId || "",
    entry.recordId || "",
    entry.path ? path.resolve(entry.path).toLowerCase() : "",
  ].join("\0");
}

// Content identity drives vector work. Owner identity still changes when a new
// record points at an already indexed hash, so callers can refresh activeEntries
// without asking the AI runtime to recompute anything.
function summarizeEntries(entries) {
  const hashes = [...new Set(entries.map((entry) => entry.hash).filter((value) => typeof value === "string"))].sort();
  const owners = entries.map(entryOwner).sort();
  return {
    contentHash: digest(hashes.join("\n")),
    mappingHash: digest(owners.join("\n")),
    contentCount: hashes.length,
    mappingCount: entries.length,
  };
}

function classifyStorageError(error) {
  const code = error?.code || "";
  if (code === "LIBRARY_IDENTITY_CHANGED") {
    return { state: "identity-changed", writable: false, error: error.message };
  }
  if (code === "ENOENT" || code === "ENOTDIR") {
    return { state: "folder-missing", writable: false, error: error.message };
  }
  if (code === "EACCES" || code === "EPERM") {
    return { state: "permission-denied", writable: false, error: error.message };
  }
  return { state: "read-error", writable: false, error: error.message };
}

module.exports = { summarizeEntries, classifyStorageError };
