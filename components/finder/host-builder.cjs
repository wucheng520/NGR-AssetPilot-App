const path = require("node:path");
const { build } = require("./package.json");

const output = process.env.NGR_FINDER_BUILD;
if (!output) throw new Error("Finder host build directory is required");

module.exports = {
  ...build,
  directories: { output },
  electronDist: undefined,
  npmRebuild: false,
  files: [
    ...build.files.filter(file => file !== "dist/**/*"),
    { from: path.join(output, "dist"), to: "dist" },
  ],
};
