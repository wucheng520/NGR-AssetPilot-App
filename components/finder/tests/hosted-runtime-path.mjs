// Verify native RTX loading through the actual deep extension installation.
// Run after a helper fix, before spending time creating another full ZIP.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
const require = createRequire(import.meta.url);
const { AI } = require('../desktop/ai.cjs');
const root = path.resolve('.');
const previous = JSON.parse(await fs.readFile('artifacts/0.7.0/hosted-extension-candidate-2-diagnostic.json', 'utf8'));
const installed = previous.installedRoot;
assert.ok(installed.startsWith(path.join(os.tmpdir(), 'qif-hosted-extension-')));
const resources = path.join(installed, 'resources');
const original = path.join(resources, 'worker', 'python.exe');
assert.ok(original.length > 180, original);
await fs.access(original);
const profile = installed.split(`${path.sep}extension-test-appdata${path.sep}`)[0];
const cache = path.join(profile, 'extensions-cache', 'quick-interface-finder', 'deep-install-runtime-probe', crypto.randomUUID(), 'vectors');
const picture = path.resolve('demo/queries/00-crop.jpg');
const hash = crypto.createHash('sha256').update(await fs.readFile(picture)).digest('hex');
process.env.LOCALAPPDATA = path.join(previous.temporary, 'Local');
const ai = new AI({ packaged: true, resources, root });
const report = { installed, originalPythonLength: original.length, cacheLength: cache.length, fixtureOnly: true };
let child;
try {
  const ready = await ai.load(path.resolve('.local/rtx-model'), cache);
  child = ai.child;
  assert.equal(ready.ready, true);
  assert.equal(ready.device, 'cuda');
  assert.equal(ready.backend, 'TensorRT for RTX');
  assert.notEqual(child.spawnfile, original);
  assert.ok(child.spawnfile.length <= 112, child.spawnfile);
  assert.match(child.spawnfile, /^[\x00-\x7f]+$/);
  assert.equal(child.spawnargs.at(-1), path.join(path.dirname(child.spawnfile), 'main.py'));
  await ai.call('index', { entries: [{ hash, path: picture }] });
  for (let i = 0; i < 240; i++) {
    if ((await ai.call('index_status', { hashes: [hash] })).done === 1) break;
    if (i === 239) throw Error('Long-path image indexing timeout');
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  const query = await ai.call('query', { image: picture, allowed: [hash] });
  assert.equal(query.matches.length, 1);
  assert.ok(query.matches[0].similarities.clip > .99);
  assert.ok(query.matches[0].similarities.dino > .99);
  const stats = await ai.call('status');
  assert.equal(stats.assetEncodes, 1); assert.equal(stats.queryEncodes, 1);
  Object.assign(report, { success: true, python: child.spawnfile, script: child.spawnargs.at(-1), backend: ready.backend, device: ready.device, stats, queryMs: query.ms, similarities: query.matches[0].similarities });
} catch (error) { report.success = false; report.error = error.stack || String(error); throw error; }
finally {
  child ||= ai.child;
  if (child) { report.python = child.spawnfile; report.script = child.spawnargs.at(-1); }
  const exited = child && child.exitCode === null && child.signalCode === null ? new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Owned probe worker did not exit')), 10000);
    child.once('exit', () => { clearTimeout(timer); resolve(); });
  }) : Promise.resolve();
  ai.close();
  await exited;
  report.workerExited = !child || child.exitCode !== null || child.signalCode !== null;
  await fs.writeFile('artifacts/0.7.0/hosted-long-runtime-path.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
}
