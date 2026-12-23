// Runs the real AssetPilot bootstrap and installed ZIP in Electron 43.
// Every project, profile, model cache and imported file belongs to this test.
import { _electron as electron, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const require = createRequire(import.meta.url);
const { createLibrary } = require('../desktop/library.cjs');
const { Catalog } = require('../desktop/catalog.cjs');
const { AI } = require('../desktop/ai.cjs');
const { GitFeatures } = require('../desktop/git-features.cjs');
const run = promisify(execFile);
const root = path.resolve('.');
const host = path.resolve(process.env.QUICK_TEST_HOST || 'E:/~1awucheng/Plastic SCM/AI资源领航-exe软件');
const executablePath = process.env.QUICK_TEST_HOST_EXE ? path.resolve(process.env.QUICK_TEST_HOST_EXE) : path.join(host, 'node_modules/electron/dist/electron.exe');
const hostArgs = process.env.QUICK_TEST_HOST_EXE ? [] : [path.join(host, 'desktop/main/index.mjs')];
const artifact = path.resolve(process.env.QUICK_TEST_EXTENSION || 'release/0.7.0/quick-interface-finder-0.7.0-extension.zip');
const model = path.resolve(process.env.QUICK_TEST_MODELS || '.local/rtx-model');
const worker = path.resolve('.local/rtx-worker-slim/python.exe');
const out = path.resolve('artifacts/0.7.0');
const reuse = process.env.QUICK_TEST_FIXTURE_ROOT && path.resolve(process.env.QUICK_TEST_FIXTURE_ROOT);
if (reuse && (path.dirname(reuse).toLowerCase() !== path.resolve(os.tmpdir()).toLowerCase() || !/^qif-hosted-extension-[a-z0-9]+$/i.test(path.basename(reuse)))) throw Error('Fixture reuse must point to this test\'s own temporary directory');
const temporary = reuse || await fs.mkdtemp(path.join(os.tmpdir(), 'qif-hosted-extension-'));
const runId = Date.now().toString(36);
const profile = path.join(temporary, `host-profile-${runId}`);
const git = async (cwd, ...args) => run('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args], { cwd, windowsHide: true });
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const hashFile = async file => { const digest = crypto.createHash('sha256'); for await (const part of createReadStream(file)) digest.update(part); return digest.digest('hex'); };
const result = { artifact, host, executablePath, packagedHost: Boolean(process.env.QUICK_TEST_HOST_EXE), temporary, fixtureSourceReused: Boolean(reuse), fixtureOnly: true, realTwoMachineAcceptance: false };
await fs.mkdir(out, { recursive: true });
for (const file of [executablePath, artifact, path.join(model, 'manifest.json'), worker]) await fs.access(file);
result.artifactSha256 = await hashFile(artifact);
result.artifactBytes = (await fs.stat(artifact)).size;

// Publish one recognized fixture in A, then use an actual Git clone B.
const sourceProject = path.join(temporary, 'Git-A');
const project = path.join(temporary, `Git-B-${runId}`);
if (!reuse) { await fs.mkdir(sourceProject); await createLibrary(sourceProject, '宿主扩展隔离验证'); }
const folder = { id: 'hosted-folder', kind: 'folder', folderId: '', name: '背包系统', engines: ['UI_Hosted_Inventory'], uiFigma: 'https://www.figma.com/design/hosted-test', stitchFigma: '', gm: [{ id: 'gm-hosted', name: '打开背包', description: '隔离测试指令', command: 'Open.Inventory.Hosted' }] };
const catalog = new Catalog(sourceProject);
if (!reuse) await catalog.save(folder, [], '隔离测试');
const picture = path.resolve('demo/queries/00-crop.jpg');
await catalog.scan();
const asset = reuse ? catalog.snapshot.records.find(row => row.payload.kind === 'asset' && row.payload.name === path.basename(picture))?.payload : await catalog.importFile(picture, folder.id, '隔离测试');
assert.ok(asset, 'A reusable fixture must contain the pre-recognized source image');
const entries = await catalog.imageEntries();
let fixtureAI;
if (!reuse) try {
  fixtureAI = new AI({ packaged: false, root, resources: root, python: worker });
  await fixtureAI.load(model, path.join(temporary, 'fixture-vectors'));
  await fixtureAI.call('index', { entries });
  for (let i = 0; i < 240; i++) {
    if ((await fixtureAI.call('index_status', { hashes: entries.map(entry => entry.hash) })).done === 1) break;
    if (i === 239) throw Error('Fixture encoding did not finish');
    await delay(250);
  }
  const shared = new GitFeatures(sourceProject, path.join(temporary, 'fixture-vectors'), fixtureAI, JSON.parse(await fs.readFile(path.join(model, 'manifest.json'), 'utf8')));
  assert.equal((await shared.sync(entries)).sharedFeatures, 1);
  assert.equal((await fixtureAI.call('status')).assetEncodes, 1);
} finally { fixtureAI?.close(); }
if (!reuse) { await git(sourceProject, 'init'); await git(sourceProject, 'add', '.'); await git(sourceProject, 'commit', '-m', 'isolated pre-recognized fixture'); }
await git(temporary, 'clone', sourceProject, project);

// The production service takes its legacy settings only from this isolated root.
const inheritedSettingsFile = path.join(profile, 'extension-test-appdata', 'QuickInterfaceFinder', 'settings.json');
const originalSettings = JSON.stringify({ libraryPath: project, modelPath: model, editor: 'MUST_NOT_INHERIT_EDITOR', device: 'must-not-inherit-device', shortcut: 'MustNotInherit', teamServerUrl: 'https://example.invalid/must-not-inherit', privateSentinel: 'fixture-only' }, null, 2);
await fs.mkdir(path.dirname(inheritedSettingsFile), { recursive: true });
await fs.writeFile(inheritedSettingsFile, originalSettings);
const originalSettingsHash = hash(await fs.readFile(inheritedSettingsFile));
await fs.mkdir(path.join(temporary, 'Roaming'), { recursive: true });
await fs.mkdir(path.join(temporary, 'Local'), { recursive: true });
const env = { ...process.env, NGR_E2E_USER_DATA: profile, APPDATA: path.join(temporary, 'Roaming'), LOCALAPPDATA: path.join(temporary, 'Local'), ELECTRON_ENABLE_LOGGING: '0' };
for (const name of ['ELECTRON_RUN_AS_NODE', 'QUICK_UI_LIBRARY_PATH', 'QUICK_UI_MODEL_PATH', 'QUICK_UI_USER_DATA', 'QUICK_UI_PYTHON', 'QUICK_UI_DEV_URL', 'NODE_OPTIONS']) delete env[name];
let app, main, finder, ownedHostProcess;
const pageErrors = [];
const until = async (read, accept, label, seconds = 180) => {
  let value;
  for (let i = 0; i < seconds; i++) {
    value = await read();
    if (accept(value)) return value;
    if (label === 'RTX model loading' && /DLL load failed|文件名或扩展名太长|模块.*找不到|No module named/i.test(value?.library?.ai?.phase || '')) throw Error(value.library.ai.phase);
    if (i && i % 20 === 0) console.log(label, JSON.stringify(value));
    await delay(1000);
  }
  throw Error(`${label}: ${JSON.stringify(value)}`);
};
const screenshot = async (page, name) => page.screenshot({ path: path.join(out, name), animations: 'disabled' });

// This instrumentation is test-only: it sees real worker traffic without exposing
// diagnostic APIs to production renderer windows or modifying shipped code.
async function observeWorkers() {
  await app.evaluate(() => {
    const cp = process.getBuiltinModule('child_process');
    const original = cp.spawn;
    globalThis.qifTestWorkers = [];
    globalThis.qifTestSpawns = [];
    globalThis.qifTestListeners = [];
    const server = process.getBuiltinModule('net').Server;
    const originalListen = server.prototype.listen;
    server.prototype.listen = function (...args) {
      globalThis.qifTestListeners.push({ type: this.constructor?.name || 'Server' });
      return originalListen.apply(this, args);
    };
    cp.spawn = function (file, args, options) {
      const child = original.call(this, file, args, options);
      globalThis.qifTestSpawns.push({ file: String(file), args: args || [], pid: child.pid });
      if (/python\.exe$/i.test(String(file)) && (args || []).some(value => /(?:^|[\\/])main\.py$/.test(value))) globalThis.qifTestWorkers.push(child);
      return child;
    };
  });
}
async function workerStatus() {
  return app.evaluate(() => new Promise((resolve, reject) => {
    const child = globalThis.qifTestWorkers.filter(value => value.exitCode === null && value.signalCode === null).at(-1);
    if (!child) return reject(Error('No live extension Python worker'));
    const id = -100000 - Math.floor(Math.random() * 100000);
    let buffer = '';
    const timer = setTimeout(() => { child.stdout.off('data', receive); reject(Error('Diagnostic worker status timeout')); }, 15000);
    function receive(chunk) {
      buffer += chunk;
      let end;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
        try {
          const message = JSON.parse(line);
          if (message.id === id) {
            clearTimeout(timer); child.stdout.off('data', receive);
            message.error ? reject(Error(message.error)) : resolve(message.result);
          }
        } catch {}
      }
    }
    child.stdout.on('data', receive);
    child.stdin.write(JSON.stringify({ id, op: 'status', args: {} }) + '\n');
  }));
}
async function openFinderFromHost() {
  const windowEvent = app.waitForEvent('window', { timeout: 180000 });
  const opened = await main.evaluate(() => window.ngrDesktop.finderExtension.open());
  assert.equal(opened.launched, true, JSON.stringify(opened));
  const page = await windowEvent;
  page.on('pageerror', error => pageErrors.push({ surface: 'finder', error: error.message }));
  await page.locator('.seek-search').waitFor({ timeout: 180000 });
  assert.equal(new URL(page.url()).protocol, 'file:');
  return page;
}

try {
  app = await electron.launch({ executablePath, args: hostArgs, cwd: host, env, timeout: 120000 });
  ownedHostProcess = app.process();
  main = await app.firstWindow();
  main.on('pageerror', error => pageErrors.push({ surface: 'host', error: error.message }));
  await main.waitForFunction(() => Boolean(window.ngrDesktop?.finderExtension));
  result.electronVersion = await app.evaluate(() => process.versions.electron);
  result.hostVersion = await app.evaluate(({ app }) => app.getVersion());
  assert.match(result.electronVersion, /^43\./);
  assert.match(main.url(), /^ngr-assetpilot:\/\/app\//);
  result.hostSecurity = await main.evaluate(async () => ({ secureContext: window.isSecureContext, webCrypto: Boolean(window.crypto?.subtle), sha256: window.crypto?.subtle ? (await window.crypto.subtle.digest('SHA-256', new Uint8Array([1, 2, 3]))).byteLength : 0 }));
  assert.equal(result.hostSecurity.secureContext, true);
  assert.equal(result.hostSecurity.webCrypto, true);
  assert.equal(result.hostSecurity.sha256, 32);
  assert.equal(await main.evaluate(() => typeof window.quickUI), 'undefined');
  await app.evaluate(({ Menu }) => { globalThis.qifHostMenuBefore = Menu.getApplicationMenu(); });
  await observeWorkers();

  await main.locator('#moreFeaturesEntry').click();
  await main.locator('#finderExtensionManage').click();
  await expect(main.locator('#finderExtensionDialog')).toBeVisible();
  await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, artifact);
  await main.locator('#finderExtensionChoose').click();
  const installed = await until(() => main.evaluate(() => window.ngrDesktop.finderExtension.status()), state => state.state === 'ready', 'ZIP installation');
  assert.equal(installed.bound.version, '0.7.0');
  assert.ok(installed.bound.root.startsWith(profile), installed.bound.root);
  await fs.access(path.join(installed.bound.root, 'resources/app.asar'));
  result.appAsarSha256 = await app.evaluate(async ({ app }, file) => {
    const nativeRequire = process.getBuiltinModule('module').createRequire(process.getBuiltinModule('path').join(app.getAppPath(), '__qif_physical_hash__.cjs'));
    const physical = nativeRequire('original-fs');
    const digest = process.getBuiltinModule('crypto').createHash('sha256');
    for await (const part of physical.createReadStream(file)) digest.update(part);
    return digest.digest('hex');
  }, path.join(installed.bound.root, 'resources/app.asar'));
  const installedManifest = JSON.parse(await fs.readFile(path.join(installed.bound.root, 'extension.json'), 'utf8'));
  assert.equal(result.appAsarSha256, installedManifest.files.find(file => file.path === 'resources/app.asar').sha256);
  assert.equal(await fs.stat(path.join(installed.bound.root, '快速找界面.exe')).catch(() => null), null);
  assert.equal(await fs.stat(path.join(installed.bound.root, 'resources/bundled-model')).catch(() => null), null);
  result.installedRoot = installed.bound.root;
  result.zipImportedThroughHostUI = true;
  await screenshot(main, 'host-extension-manager.png');

  const windowEvent = app.waitForEvent('window', { timeout: 180000 });
  await main.locator('#finderExtensionLaunch').click();
  finder = await windowEvent;
  finder.on('pageerror', error => pageErrors.push({ surface: 'finder', error: error.message }));
  await finder.locator('.seek-search').waitFor({ timeout: 180000 });
  let boot = await finder.evaluate(() => window.quickUI.boot());
  result.initialBoot = { libraryPath: boot.settings.libraryPath, modelPath: boot.settings.modelPath, ai: boot.library.ai, warnings: boot.library.warnings };
  assert.equal(boot.settings.hosted, true);
  assert.equal(boot.settings.version, '0.7.0');
  assert.equal(boot.settings.libraryPath, project);
  assert.equal(boot.settings.modelPath, model);
  assert.notEqual(boot.settings.editor, 'MUST_NOT_INHERIT_EDITOR');
  assert.notEqual(boot.settings.device, 'must-not-inherit-device');
  assert.notEqual(boot.settings.shortcut, 'MustNotInherit');
  assert.equal(boot.settings.privateSentinel, undefined);
  assert.equal(await finder.evaluate(() => typeof window.ngrDesktop), 'undefined');
  assert.equal(new URL(finder.url()).protocol, 'file:');
  result.finderSecurity = await finder.evaluate(() => ({ secureContext: window.isSecureContext, requireType: typeof window.require, processType: typeof window.process }));
  assert.equal(result.finderSecurity.secureContext, true);
  assert.equal(result.finderSecurity.requireType, 'undefined');
  assert.equal(result.finderSecurity.processType, 'undefined');
  boot = await until(() => finder.evaluate(() => window.quickUI.boot()), state => state.library.ai.ready, 'RTX model loading');
  assert.equal(boot.library.ai.ready, true, JSON.stringify(boot.library.ai));
  assert.equal(boot.library.ai.device, 'cuda');
  assert.equal(boot.library.ai.backend, 'TensorRT for RTX');
  await until(() => finder.evaluate(() => window.quickUI.taskSnapshot({})), state => state.index.known && state.index.done === 1, 'Shared feature import');
  const reused = await workerStatus();
  assert.equal(reused.assetEncodes, 0, JSON.stringify(reused));
  assert.equal(reused.imported, 1, JSON.stringify(reused));
  result.actualGitCloneFeatureReuse = { assetEncodes: reused.assetEncodes, imported: reused.imported, indexed: reused.indexed };
  result.isolatedSettingsInheritance = true;
  const initialWindows = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(window => ({ id: window.id, url: window.webContents.getURL(), title: window.getTitle(), menuVisible: window.isMenuBarVisible(), autoHideMenu: window.isMenuBarAutoHide() })));
  result.nativeMenus = initialWindows.map(({ id, title, menuVisible, autoHideMenu }) => ({ id, title, menuVisible, autoHideMenu }));
  console.log('NATIVE_MENUS', JSON.stringify(result.nativeMenus));
  assert.equal(initialWindows.find(window => window.url.startsWith('file:'))?.menuVisible, false);
  result.hostGlobalMenuUnchanged = await app.evaluate(({ Menu }) => Menu.getApplicationMenu() === globalThis.qifHostMenuBefore);
  assert.equal(result.hostGlobalMenuUnchanged, true);
  assert.equal(initialWindows.length, 2, JSON.stringify(initialWindows));
  await Promise.all(Array.from({ length: 3 }, () => main.evaluate(() => window.ngrDesktop.finderExtension.open())));
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 2);
  result.repeatedOpenSingleWorkbench = true;
  const preview = finder.locator('.seek-work img').first();
  await preview.waitFor({ state: 'visible' });
  await expect(preview).toHaveJSProperty('complete', true);
  assert.ok(await preview.evaluate(image => image.naturalWidth > 0));
  result.nativeImageProtocolPreview = true;
  await screenshot(finder, 'hosted-finder-main.png');

  // Folder engineering fields are intentionally searched by the renderer.
  const scope = finder.getByRole('combobox', { name: '搜索范围' });
  const query = finder.getByRole('textbox', { name: '搜索素材' });
  await scope.selectOption('engine'); await query.fill('UI_Hosted_Inventory');
  await expect(finder.locator('.seek-work')).toContainText('背包系统');
  await query.fill('No_Such_Engine_In_Fixture');
  await expect(finder.locator('.seek-work')).not.toContainText('背包系统');
  await scope.selectOption('gm'); await query.fill('Open.Inventory.Hosted');
  await expect(finder.locator('.seek-work')).toContainText('背包系统');
  result.engineAndGMFieldSearch = true;
  await query.fill(''); await scope.selectOption('all');
  await finder.getByTitle('设置', { exact: true }).click();
  await expect(finder.getByRole('button', { name: '打开项目文件夹', exact: true })).toBeVisible();
  for (const title of ['团队服务器', '打开团队工作空间', '服务器地址']) assert.equal(await finder.getByText(title, { exact: true }).count(), 0);
  const updater = await finder.evaluate(() => window.quickUI.updater({ action: 'status' }));
  assert.equal(updater.hosted, true); assert.equal(updater.installable, false);
  await screenshot(finder, 'hosted-finder-settings.png');
  await finder.getByRole('button', { name: '关闭', exact: true }).click();

  const bytes = (await fs.readFile(picture)).toString('base64');
  const beforeQuery = await workerStatus();
  const matched = await finder.evaluate(image => window.quickUI.search({ image }), bytes);
  assert.equal(matched.assetMatches[0].hash, asset.file.split('.')[0]);
  assert.ok(matched.assetMatches[0].similarities.clip > .99);
  assert.ok(matched.assetMatches[0].similarities.dino > .99);
  const afterQuery = await workerStatus(); assert.equal(afterQuery.assetEncodes, 0); assert.equal(afterQuery.queryEncodes, beforeQuery.queryEncodes + 1);
  result.realRTXImageSearch = { backend: boot.library.ai.backend, device: boot.library.ai.device, queryMs: matched.ms, similarities: matched.assetMatches[0].similarities };
  await finder.locator('.seek-file-tools input[type=file]').setInputFiles(picture);
  await expect(finder.locator('.seek-query img')).toBeVisible();
  await expect(finder.locator('.seek-work .seek-similarity').first()).toContainText('100.0%', { timeout: 30000 });
  await until(() => finder.locator('.seek-query').innerText(), text => !text.includes('正在搜索'), 'Screenshot UI query', 60);
  await screenshot(finder, 'hosted-finder-image-search.png');
  await finder.getByRole('button', { name: '移除', exact: true }).click();

  // Recursive imports retain their nested folder names and original basenames.
  const imports = path.join(temporary, '递归导入');
  await fs.mkdir(path.join(imports, '子目录'), { recursive: true });
  await fs.copyFile(picture, path.join(imports, '原文件名.jpg'));
  await fs.copyFile(path.resolve('demo/queries/01-crop.jpg'), path.join(imports, '子目录', '子目录截图.jpg'));
  await fs.writeFile(path.join(imports, '非图片.txt'), 'not an image');
  await app.evaluate(({ dialog }, directory) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [directory] }); }, imports);
  await finder.getByTitle('导入文件夹内所有图片（包含子文件夹）', { exact: true }).click();
  const imported = await until(() => finder.evaluate(() => window.quickUI.catalogList()), state => state.records.filter(record => record.payload.kind === 'asset').length === 3, 'Recursive image import');
  assert.ok(imported.records.some(record => record.payload.kind === 'folder' && record.payload.name === '递归导入'));
  assert.ok(imported.records.some(record => record.payload.kind === 'folder' && record.payload.name === '子目录'));
  for (const name of ['原文件名.jpg', '子目录截图.jpg']) assert.ok(imported.records.some(record => record.payload.name === name));
  assert.ok(!imported.records.some(record => record.payload.name === '非图片.txt'));
  await until(() => finder.evaluate(() => window.quickUI.taskSnapshot({})), state => state.index.known && state.index.done === 2, 'New image indexing');
  for (const relative of [['递归导入', '原文件名.jpg'], ['递归导入', '子目录', '子目录截图.jpg']]) {
    await until(async () => { try { await fs.access(path.join(project, '素材', ...relative)); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; } }, value => value, 'Readable original publication', 30);
  }
  result.recursiveImportRetainsFolderTreeAndNames = true;
  const importedState = await workerStatus();
  assert.equal(importedState.assetEncodes, 1, JSON.stringify(importedState));

  // Exercise the extension's own DLL-based media tools and Electron's custom
  // protocol, rather than finding an FFmpeg executable installed on the machine.
  const movie = path.join(temporary, '中文视频.mp4');
  await run(path.resolve('.local/media-tools-shared/ffmpeg.exe'), ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=12', '-t', '0.6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-y', movie], { windowsHide: true, timeout: 60000 });
  await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, movie);
  await finder.evaluate(() => window.quickUI.catalogImport({}));
  const movieRow = (await finder.evaluate(() => window.quickUI.catalogList())).records.find(row => row.payload.name === '中文视频.mp4');
  assert.ok(movieRow.payload.metadata);
  assert.ok(movieRow.payload.previewHash);
  assert.ok(!movieRow.payload.mediaWarning, JSON.stringify(movieRow.payload));
  await finder.getByRole('button', { name: '布局', exact: true }).click();
  await finder.getByLabel('视图排布').selectOption('grid');
  await query.fill('中文视频.mp4');
  await finder.locator('.seek-card').filter({ hasText: '中文视频.mp4' }).click();
  const video = finder.locator('.seek-details video').first();
  await expect(video).toBeVisible();
  await expect.poll(() => video.evaluate(element => element.readyState), { timeout: 30000 }).toBeGreaterThan(0);
  await video.evaluate(async element => { element.muted = true; await element.play(); });
  await expect.poll(() => video.evaluate(element => element.error ? -1 : element.currentTime), { timeout: 15000 }).toBeGreaterThan(0);
  const playback = await video.evaluate(element => { const state = { readyState: element.readyState, time: element.currentTime, error: element.error?.message || '' }; element.pause(); return state; });
  assert.ok(playback.time > 0, JSON.stringify(playback));
  assert.equal(playback.error, '');
  result.extensionMediaMetadataThumbnailAndPlayback = playback;
  await screenshot(finder, 'hosted-finder-video.png');

  // Closing a workbench disposes its worker and IPC while keeping the host alive.
  await finder.close(); finder = null;
  await until(() => main.evaluate(() => window.ngrDesktop.finderExtension.status()), state => !state.running, 'Workbench disposal', 30);
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1);
  assert.equal(await main.locator('#moreFeaturesEntry').isVisible(), true);
  await until(() => app.evaluate(() => globalThis.qifTestWorkers.every(child => child.exitCode !== null || child.signalCode !== null)), value => value, 'Python worker shutdown', 30);
  finder = await openFinderFromHost();
  assert.equal((await finder.evaluate(() => window.quickUI.boot())).settings.libraryPath, project);
  await until(() => finder.evaluate(() => window.quickUI.taskSnapshot({})), state => state.index.known && state.index.done === 2, 'Reopen index', 90);
  assert.equal((await workerStatus()).assetEncodes, 0);
  result.closeAndReopenWithoutHostExit = true;

  const spawns = await app.evaluate(() => globalThis.qifTestSpawns);
  assert.ok(spawns.some(child => /python\.exe$/i.test(child.file)));
  assert.ok(!spawns.some(child => /快速找界面\.exe$/i.test(child.file)));
  assert.ok(!spawns.some(child => child.args.some(arg => /(?:^|[\\/])server[\\/](?:start|index)\.[cm]?js$/i.test(String(arg)))));
  result.nodeServerListeners = await app.evaluate(() => globalThis.qifTestListeners);
  assert.deepEqual(result.nodeServerListeners, []);
  assert.equal(hash(await fs.readFile(inheritedSettingsFile)), originalSettingsHash);
  result.legacySettingsUnchanged = true;
  result.noStandaloneElectronOrHTTPServer = true;
  result.nativeRendererURL = finder.url();
  result.hostRendererURL = main.url();
  result.windows = initialWindows;
  result.workerSpawns = spawns.filter(child => /python\.exe$/i.test(child.file)).map(child => ({ file: child.file, pid: child.pid }));
  assert.deepEqual(pageErrors, []);
  result.pageErrors = pageErrors;
  const workerPids = result.workerSpawns.map(child => child.pid).filter(Number.isInteger);
  const child = ownedHostProcess;
  const exited = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Normal host app.quit did not exit')), 30000);
    child.once('exit', (code, signal) => { clearTimeout(timer); resolve({ code, signal }); });
  });
  await app.evaluate(({ app }) => app.quit()).catch(() => {});
  const normalExit = await exited;
  assert.equal(normalExit.code, 0, JSON.stringify(normalExit));
  await until(async () => workerPids.every(pid => { try { process.kill(pid, 0); return false; } catch (error) { if (error.code === 'ESRCH') return true; throw error; } }), value => value, 'No orphan inference workers after host quit', 30);
  result.normalHostQuit = { ...normalExit, allWorkerPidsExited: true };
  await app.close().catch(() => {}); app = null;
  result.screenshots = ['host-extension-manager.png', 'hosted-finder-main.png', 'hosted-finder-settings.png', 'hosted-finder-image-search.png', 'hosted-finder-video.png'];
  result.success = true;
  await fs.writeFile(path.join(out, 'hosted-extension.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
} catch (error) {
  result.success = false; result.error = error.stack || String(error); result.pageErrors = pageErrors;
  if (finder && !finder.isClosed()) await screenshot(finder, 'hosted-finder-failed.png').catch(() => {});
  if (main && !main.isClosed()) await screenshot(main, 'host-failed.png').catch(() => {});
  await fs.writeFile(path.join(out, 'hosted-extension-failed.json'), JSON.stringify(result, null, 2));
  throw error;
} finally {
  if (app) {
    // Failure cleanup targets captured test child handles only, never all Python
    // processes or the user's running GPU applications.
    await app.evaluate(async () => {
      await Promise.all((globalThis.qifTestWorkers || []).filter(child => child.exitCode === null && child.signalCode === null).map(child => new Promise(resolve => {
        const timer = setTimeout(resolve, 5000);
        child.once('exit', () => { clearTimeout(timer); resolve(); });
        child.kill();
      })));
    }).catch(() => {});
    await app.evaluate(({ app }) => app.quit()).catch(() => {});
    await Promise.race([app.close().catch(() => {}), delay(10000)]);
    if (ownedHostProcess?.exitCode === null && ownedHostProcess.signalCode === null) {
      await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
      if (ownedHostProcess.exitCode === null && ownedHostProcess.signalCode === null) ownedHostProcess.kill();
    }
  }
}
