import { _electron } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'assetpilot-finder-smoke-'));
const env = {...process.env, NGR_E2E_USER_DATA: profile};
delete env.ELECTRON_RUN_AS_NODE;
const [packagedExe] = process.argv.slice(2);
const executablePath = path.resolve(packagedExe || 'node_modules/electron/dist/electron.exe');
const instance = await _electron.launch({ executablePath, args: packagedExe ? [] : ['.', '--ngr-edition=test'], env, timeout: 40000 });
try {
  const host = await instance.firstWindow();
  const findFinder = () => instance.windows().find(page => page.url().includes('finder-builtin'));
  const windowState = () => instance.evaluate(({ BrowserWindow }) => {
    const finder = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('finder-builtin'));
    return finder ? { visible: finder.isVisible(), maximized: finder.isMaximized(), fullscreen: finder.isFullScreen(), minimizable: finder.isMinimizable(), maximizable: finder.isMaximizable(), closable: finder.isClosable() } : null;
  });
  async function waitUntil(check, label) {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const result = await check();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw Error(label);
  }
  const open = async () => {
    await host.waitForFunction(() => typeof window.ngrDesktop?.finderExtension?.open === 'function');
    await host.evaluate(() => window.ngrDesktop.finderExtension.open());
    const finder = await waitUntil(findFinder, 'Finder page did not open');
    await finder.locator('body').waitFor({ state: 'visible' });
    await waitUntil(async () => (await windowState())?.visible, 'Finder window did not become visible');
    assert.deepEqual(await windowState(), {
      visible: true, maximized: true, fullscreen: false,
      minimizable: true, maximizable: true, closable: true,
    });
    return finder;
  };
  const finder = await open();
  await finder.getByRole('button', { name: '添加工作区', exact: true }).waitFor({ timeout: 5000 });
  assert.deepEqual(await finder.getByRole('button').allTextContents(), ['添加工作区', '创建工作区']);
  await instance.evaluate(({ dialog }) => {
    dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
  });
  assert.equal(await finder.evaluate(() => window.quickUI.chooseLibrary()), null);
  assert.equal(await finder.evaluate(() => window.quickUI.createLibrary()), null);
  const workspace = path.join(profile, 'layout-workspace');
  await fs.mkdir(workspace);
  await instance.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
  }, workspace);
  await finder.getByRole('button', { name: '创建工作区' }).click();
  const layout = finder.getByRole('button', { name: '布局', exact: true });
  await layout.waitFor();
  assert.equal(await finder.getByRole('button', { name: '字段', exact: true }).count(), 0);
  const menu = finder.locator('#seek-layout-menu');
  await layout.click();
  await menu.getByRole('button', { name: '卡片', exact: true }).click();
  await menu.waitFor({ state: 'hidden' });
  await layout.click();
  assert.equal(await menu.getByRole('button', { name: '卡片', exact: true }).getAttribute('aria-pressed'), 'true');
  await menu.getByText('显示字段', { exact: true }).click();
  await menu.getByRole('checkbox', { name: '文件大小', exact: true }).waitFor();
  await menu.getByRole('button', { name: '表格', exact: true }).click();
  await layout.click();
  assert.equal(await menu.getByRole('button', { name: '表格', exact: true }).getAttribute('aria-pressed'), 'true');
  await menu.getByRole('button', { name: '资料表', exact: true }).click();
  await layout.click();
  assert.equal(await menu.getByRole('button', { name: '资料表', exact: true }).getAttribute('aria-pressed'), 'true');
  await finder.keyboard.press('Escape');
  await menu.waitFor({ state: 'hidden' });
  await instance.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('finder-builtin')).close());
  // Shared inference can retain an invisible Finder window after it is closed.
  await waitUntil(async () => !(await windowState())?.visible, 'Finder window did not close or hide');
  assert.equal(host.isClosed(), false);
  await open();
  const versions = await instance.evaluate(async ({app}) => {
    const sqlite = process.getBuiltinModule('node:sqlite');
    const database = new sqlite.DatabaseSync(':memory:');
    database.exec('CREATE TABLE abi_check (value INTEGER); INSERT INTO abi_check VALUES (42)');
    const sqliteValue = database.prepare('SELECT value FROM abi_check').get().value;
    database.close();
    const path = process.getBuiltinModule('node:path');
    const require = process.getBuiltinModule('node:module').createRequire(path.join(app.getAppPath(),'package.json'));
    const sharp = require('sharp');
    const pixels = await sharp({create:{width:1,height:1,channels:3,background:'white'}}).raw().toBuffer();
    const fs = process.getBuiltinModule('node:fs');
    const onnxBundled = fs.existsSync(path.join(path.dirname(require.resolve('onnxruntime-node')), '../bin/napi-v6/win32/x64/onnxruntime_binding.node'));
    return {sqliteValue, sharpBytes:pixels.length, onnxBundled,

    packaged: app.isPackaged, arch: process.arch, electron: process.versions.electron,
    node: process.versions.node, modules: process.versions.modules, napi: process.versions.napi};
  });
  assert.equal(versions.packaged, Boolean(packagedExe));
  assert.equal(versions.sqliteValue, 42);
  if (packagedExe) assert.equal(versions.onnxBundled, false);
  assert.equal(versions.sharpBytes, 3);
  console.log(versions);
} finally {
  await instance.close();
}
