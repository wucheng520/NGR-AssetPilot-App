import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { _electron, expect } from '@playwright/test';
import { createServer } from 'vite';
import { createLibrary } from '../desktop/library.cjs';

const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'qif-task-center-'));
const library = path.join(scratch, 'library');
await createLibrary(library, '处理任务验收', false, { organizedMedia: true });
const server = await createServer({ server: { host: '127.0.0.1', port: 0, strictPort: false } });
await server.listen();
let app;
try {
  const env = {
    ...process.env,
    QUICK_UI_USER_DATA: path.join(scratch, 'profile'),
    QUICK_UI_LIBRARY_PATH: library,
    QUICK_UI_DEV_URL: server.resolvedUrls.local[0],
  };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({
    executablePath: path.resolve('node_modules/electron/dist/electron.exe'), args: ['.'], env,
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.locator('.seek-shell').waitFor();
  await app.evaluate(({ ipcMain }) => {
    const state = {
      issue: '', pending: false, paused: false, canManage: true, connected: true, ready: true,
      items: [], actions: [],
    };
    global.taskFixture = state;
    ipcMain.removeHandler('quick:taskSnapshot');
    ipcMain.handle('quick:taskSnapshot', (_, { page, q, state: filter }) => {
      const stats = { queued: 0, running: 0, complete: 0, failed: 0, cancelled: 0 };
      for (const item of state.items) stats[item.state]++;
      const items = state.items.filter(item => (!filter || item.state === filter) && item.name.includes(q));
      return {
        stats, items: items.slice((page - 1) * 30, page * 30), total: items.length, page, pageSize: 30,
        index: { known: state.ready, done: state.pending ? 11 : 149, total: 149 },
        ai: { ready: state.ready, paused: state.paused, indexError: state.issue },
        storage: { connected: state.connected }, canManage: state.canManage,
      };
    });
    for (const [channel, handler] of Object.entries({
      index: () => {
        state.actions.push('index');
        state.issue = '';
        state.paused = false;
      },
      pauseIndex: () => {
        state.actions.push('pauseIndex');
        state.paused = true;
      },
      taskAction: ({ id, action }) => {
        state.actions.push(action);
        state.items.find(item => item.id === id).state = action === 'retry' ? 'complete' : 'cancelled';
      },
    })) {
      ipcMain.removeHandler('quick:' + channel);
      ipcMain.handle('quick:' + channel, (_, args) => handler(args));
    }
  });
  const update = patch => app.evaluate(({ BrowserWindow }, values) => {
    Object.assign(global.taskFixture, values);
    for (const win of BrowserWindow.getAllWindows()) win.webContents.send('quick:event', { event: 'library-changed' });
  }, patch);
  await update({});
  await page.locator('.task-indicator').click();
  const center = page.getByRole('dialog', { name: '处理任务', exact: true });
  const preview = async name => {
    if (!process.env.QUICK_TASK_PREVIEW_DIR) return;
    await fs.mkdir(process.env.QUICK_TASK_PREVIEW_DIR, { recursive: true });
    await center.screenshot({ path: path.join(process.env.QUICK_TASK_PREVIEW_DIR, name + '.png'), animations: 'disabled' });
  };
  await expect(center.getByText('没有待处理的任务')).toBeVisible();
  await expect(center.getByText('已可搜索 149 张图片')).toBeVisible();
  await expect(center.getByRole('progressbar')).toHaveCount(0);
  await expect(center.getByRole('button', { name: '暂停准备' })).toHaveCount(0);
  await expect(center.getByRole('textbox')).toHaveCount(0);
  await expect(center.getByRole('button', { name: '下一页' })).toHaveCount(0);
  await preview('idle');
  await page.evaluate(() => document.documentElement.dataset.theme = 'dark');
  await preview('idle-dark');
  await page.evaluate(() => document.documentElement.dataset.theme = 'light');

  const upload = state => app.evaluate(({ BrowserWindow }, state) => {
    const event = { event: 'upload-progress', state, done: state === 'complete' ? 3 : 1, total: 3 };
    for (const win of BrowserWindow.getAllWindows()) win.webContents.send('quick:event', event);
  }, state);
  await upload('running');
  await expect(center.getByRole('progressbar', { name: '文件上传进度' })).toHaveAttribute('value', '1');
  await upload('failed');
  await expect(center.getByText('剩余 2 个未上传', { exact: false })).toBeVisible();
  await upload('complete');
  await expect(center.getByText('没有待处理的任务')).toBeVisible();

  await update({ pending: true, items: [
    { id: 'one', name: '大厅效果图.png', folder: '主城', stage: '生成预览', state: 'failed', error: '测试：无法生成预览' },
    { id: 'two', name: '任务面板.png', folder: '主城', stage: '生成预览', state: 'queued' },
  ] });
  await expect(center.getByText('有任务需要处理', { exact: true })).toBeVisible();
  await expect(center.getByRole('progressbar', { name: '截图搜索准备进度' })).toHaveAttribute('value', '11');
  await expect(center.getByRole('button', { name: '重试', exact: true })).toBeVisible();
  await preview('needs-attention');
  await center.getByRole('button', { name: '暂停准备' }).click();
  await expect(center.getByRole('button', { name: '继续准备' })).toBeVisible();
  await expect(center.getByRole('progressbar', { name: '截图搜索准备进度' })).toHaveCount(0);
  await center.getByRole('button', { name: '继续准备' }).click();

  await center.getByLabel('任务状态', { exact: true }).selectOption('failed');
  await expect(center.getByText('任务面板.png')).toHaveCount(0);
  await center.getByRole('button', { name: '重试', exact: true }).click();
  await expect(center.getByText('没有符合条件的任务')).toBeVisible();
  await center.getByLabel('任务状态', { exact: true }).selectOption('');
  const queued = center.locator('article').filter({ hasText: '任务面板.png' });
  await queued.getByRole('button', { name: '取消', exact: true }).click();
  await expect(center.getByRole('button', { name: '查看处理记录' })).toBeVisible();
  await expect(center.getByRole('textbox')).toHaveCount(0);
  await center.getByRole('button', { name: '查看处理记录' }).click();
  await expect(queued.getByText('已取消')).toBeVisible();
  await center.getByLabel('搜索任务文件名').fill('找不到');
  await expect(center.getByText('没有符合条件的任务')).toBeVisible();
  await center.getByLabel('搜索任务文件名').fill('');
  await center.getByRole('button', { name: '收起处理记录' }).click();

  await update({ pending: false, issue: '路径过长 ' + 'long-path/'.repeat(45) });
  await expect(center.getByText('准备失败', { exact: true })).toBeVisible();
  await expect(center.getByRole('progressbar')).toHaveCount(0);
  await expect(center.getByText('路径过长', { exact: false })).toBeHidden();
  await center.getByText('错误详情', { exact: true }).click();
  const overflow = await center.evaluate(el => el.scrollWidth > el.clientWidth + 1);
  assert.equal(overflow, false);
  await update({ canManage: false });
  await expect(center.getByRole('button', { name: '重试准备' })).toHaveCount(0);
  await update({ canManage: true, connected: false });
  await expect(center.getByText('共享目录离线', { exact: true })).toBeVisible();
  await expect(center.getByRole('button', { name: '重试准备' })).toBeDisabled();
  await update({ connected: true });
  await center.getByRole('button', { name: '重试准备' }).click();
  await expect(center.getByText('已可搜索 149 张图片')).toBeVisible();

  await update({ ready: false });
  await expect(center.getByText('等待准备截图搜索', { exact: true })).toBeVisible();
  await expect(center.getByRole('button', { name: '前往模型设置' })).toBeVisible();
  await center.getByRole('button', { name: '前往模型设置' }).click();
  await expect(center).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: '设置与本地 AI' })).toBeVisible();
  assert.deepEqual(await app.evaluate(() => global.taskFixture.actions), ['pauseIndex', 'index', 'retry', 'cancel', 'index']);
  assert.deepEqual(errors, []);
  console.log('PASS Electron task center: ready, running, pause/resume, history, retry, filtering, offline, model settings');
} finally {
  if (app) {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await app.close().catch(() => {});
  }
  await server.close();
}
