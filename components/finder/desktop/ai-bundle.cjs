const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const yauzl = require('yauzl');
const { extract } = require('./updater.cjs');
const { source: runtime } = require('./runtime-components.cjs');
const model = require('./model-source.json');
const { sha } = require('./model-manager.cjs');

const marker = 'ngr-local-ai-v1.json';
const payloads = Object.freeze({ 'finder-runtime.zip': runtime, 'finder-model.zip': model });

function startsWithMarker(file) {
  return new Promise((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true }, (error, zip) => {
      if (error) return reject(error);
      zip.once('error', reject);
      zip.once('end', () => resolve(false));
      zip.once('entry', entry => {
        zip.close();
        resolve(entry.fileName === marker);
      });
      zip.readEntry();
    });
  });
}

async function verifyPayload(file, expected) {
  const stat = await fs.stat(file);
  if (!stat.isFile() || stat.size !== expected.bytes || await sha(file) !== expected.sha256)
    throw Error('离线扩展包校验失败：' + path.basename(file));
}

async function importBundle(file, { runtimeComponents, modelManager, checkAlive, additionalComponents }) {
  if (!await startsWithMarker(file)) return false;
  const expected = { ...payloads, ...additionalComponents?.files };
  const maximumBytes = Object.values(expected).reduce((total, item) => total + item.bytes, 65536);
  if ((await fs.stat(file)).size > maximumBytes) throw Error('离线扩展包大小无效');
  const staging = await fs.mkdtemp(path.join(os.tmpdir(), 'finder-ai-bundle-'));
  try {
    const names = new Set();
    await extract(file, staging, name => {
      if (names.has(name) || (name !== marker && !Object.hasOwn(expected, name)))
        throw Error('离线扩展包包含未知或重复文件');
      names.add(name);
      return true;
    });
    const manifest = path.join(staging, marker);
    if ((await fs.stat(manifest)).size > 256) throw Error('离线扩展包清单无效');
    const info = JSON.parse(await fs.readFile(manifest, 'utf8'));
    if (info.format !== 1 || !['ngr-finder-ai', 'ngr-assetpilot-ai'].includes(info.kind)
        || info.platform !== 'win32' || info.arch !== 'x64')
      throw Error('离线扩展包格式或平台不兼容');
    const hostBundle = info.kind === 'ngr-assetpilot-ai';
    if (hostBundle && !additionalComponents) throw Error('请在 AI资源领航中导入此扩展包');
    const required = hostBundle ? expected : payloads;
    if (names.size !== 1 + Object.keys(required).length)
      throw Error('离线扩展包的文件清单不完整');
    for (const [name, spec] of Object.entries(required)) {
      checkAlive();
      await verifyPayload(path.join(staging, name), spec);
    }
    checkAlive();
    await runtimeComponents.install(path.join(staging, 'finder-runtime.zip'));
    checkAlive();
    modelManager.import(path.join(staging, 'finder-model.zip'), true);
    await modelManager.work;
    const status = modelManager.status();
    if (status.phase !== 'ready') throw Error(status.error || '模型安装未完成');
    checkAlive();
    if (hostBundle) await additionalComponents.install(staging);
    return true;
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
}

module.exports = { importBundle, marker, payloads, verifyPayload };
