import fs from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { finished } from 'node:stream/promises';
import { createRequire } from 'node:module';
import { ZipArchive } from 'archiver';

const require = createRequire(import.meta.url);
const { marker, payloads, verifyPayload } = require('../desktop/ai-bundle.cjs');
const [runtimeZip, modelZip, output, hostInputs] = process.argv.slice(2);
if (!runtimeZip || !modelZip || !output) {
  throw Error('用法：node scripts/package_ai_bundle.mjs <运行组件 ZIP> <模型 ZIP> <输出 ZIP> [宿主依赖输入 JSON]');
}

await verifyPayload(runtimeZip, payloads['finder-runtime.zip']);
await verifyPayload(modelZip, payloads['finder-model.zip']);
const hostFiles = hostInputs ? JSON.parse(await fs.readFile(hostInputs, 'utf8')) : {};
for (const [name, spec] of Object.entries(hostFiles)) {
  if (name !== 'onnxruntime-win32-x64.tgz' &&
      !/^offline-translation\/(?:onnx\/)?[a-z0-9_.-]+$/i.test(name))
    throw Error('宿主依赖包路径不受支持：' + name);
  await verifyPayload(spec.source, spec);
}
const file = await fs.open(output, 'wx');
const stream = createWriteStream(output, { fd: file.fd, autoClose: false });
const archive = new ZipArchive({ store: true });
try {
  const complete = finished(stream);
  archive.once('error', error => stream.destroy(error));
  archive.pipe(stream);
  archive.append(JSON.stringify({ format: 1, kind: hostInputs ? 'ngr-assetpilot-ai' : 'ngr-finder-ai', platform: 'win32', arch: 'x64' }), { name: marker });
  archive.file(runtimeZip, { name: 'finder-runtime.zip' });
  archive.file(modelZip, { name: 'finder-model.zip' });
  for (const [name, spec] of Object.entries(hostFiles)) archive.file(spec.source, { name });
  await Promise.all([archive.finalize(), complete]);
} catch (error) {
  stream.destroy();
  await file.close();
  await fs.unlink(output);
  throw error;
}
await file.close();
console.log(output);
