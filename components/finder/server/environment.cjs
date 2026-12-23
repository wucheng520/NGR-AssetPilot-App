const fs = require("node:fs"),
  path = require("node:path");
const root = path.resolve(__dirname, "..");
const roots = [
  root,
  path.join(root, "..", "桌面端", "resources"),
  path.join(root, "..", "win-unpacked", "resources"),
];
const existing = (paths) => paths.find((p) => fs.existsSync(p));
const python = () =>
  process.env.QUICK_UI_PYTHON ||
  existing([
    path.join(root, "worker-dist", "python.exe"),
    ...roots.map((r) => path.join(r, "worker", "python.exe")),
  ]) ||
  "python";
const mediaTool = (name) =>
  existing(roots.map((r) => path.join(r, "media-tools", name + ".exe"))) ||
  name;
const modelPath = () =>
  process.env.QUICK_UI_MODEL_PATH ||
  bundledModelPath() ||
  existing([
    path.join(root, "models"),
    path.join(root, "..", "模型包"),
    path.join(root, "..", "models"),
  ]) ||
  path.join(root, "models");
const bundledModelPath = () => require('../desktop/model-paths.cjs').bundled({root,resources:root});
module.exports = { python, mediaTool, modelPath, bundledModelPath };
