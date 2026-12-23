import { chromium, expect } from '@playwright/test';
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'qif-folder-import-'));
const folder = path.join(root, '图片包'), nested = path.join(folder, '子目录', '更深一层');
await fs.mkdir(nested, { recursive: true });
const png = await require('sharp')({ create: { width: 64, height: 64, channels: 3, background: '#177e89' } }).png().toBuffer();
await fs.writeFile(path.join(folder, '同名.png'), png);
await fs.writeFile(path.join(nested, '同名.png'), png);
await fs.writeFile(path.join(nested, '大写.PNG'), png);
await fs.writeFile(path.join(nested, '跳过.txt'), 'not an image');
const app = await require('../server/app.cjs').createApp({ dataDir: path.join(root, 'data'), localQuickStart: true });
let browser;
try {
  await app.listen({ host: '127.0.0.1', port: 0 });
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${app.server.address().port}`);
  const button = page.getByRole('button', { name: '导入文件夹', exact: true });
  await expect(button).toBeVisible();
  const chooser = page.waitForEvent('filechooser');
  await button.click(); await (await chooser).setFiles(folder);
  await expect(page.getByText('已导入 3 张图片，保留原文件名和子文件夹结构', { exact: true })).toBeVisible({ timeout: 60000 });
  const id = app.services.store.db.prepare('SELECT id FROM projects WHERE deleted=0').get().id;
  const p = await app.services.projects.snapshot(id);
  const assets = p.catalog.snapshot.records.filter(r => r.payload.kind === 'asset');
  assert.equal(assets.length, 3);
  assert.equal(assets.filter(r => r.payload.name === '同名.png').length, 2);
  for (const rel of ['同名.png', '子目录/更深一层/同名.png', '子目录/更深一层/大写.PNG']) {
    await expect.poll(async () => fs.readFile(path.join(p.dir, '素材/图片包', rel)).then(b => b.equals(png)).catch(() => false)).toBe(true);
  }
  assert.deepEqual(errors, []);
  await fs.mkdir('artifacts/folder-import', { recursive: true });
  await page.screenshot({ path: 'artifacts/folder-import/imported.png' });
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(button).toBeInViewport();
  await page.screenshot({ path: 'artifacts/folder-import/small-window.png' });
  console.log(JSON.stringify({ imported: 3, textSkipped: true, nestedFolders: true, originalNames: true, originalBytes: true, isolatedData: root, errors }));
} finally { await browser?.close(); await app.close(); }
