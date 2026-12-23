import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';
import { _electron, expect } from '@playwright/test';
import { Catalog } from '../desktop/catalog.cjs';
import { createLibrary } from '../desktop/library.cjs';

const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'qif-tree-move-'));
const root = path.join(scratch, 'library');
await createLibrary(root, '批量移动验收', false, { organizedMedia:true });
const catalog = new Catalog(root);
for (const [id, name, folderId, folderType] of [
  ['current','NGR_UI工程','','group'],
  ['dest','目标','','group'],
  ['a','MallS1UI','current','project'],
  ['nested','素材子目录','a','project'],
  ['b','MallS2UI','current','project'],
]) await catalog.save({id,name,folderId,folderType,kind:'folder'});
const media = path.join(scratch, 'fixture.png');
await fs.writeFile(media,'attached media');
const asset = await catalog.importFile(media,'nested','验收');
const server = await createServer({server:{host:'127.0.0.1',port:0,strictPort:false}});
await server.listen();
let instance;
try {
  const env={...process.env,QUICK_UI_USER_DATA:path.join(scratch,'profile'),
    QUICK_UI_LIBRARY_PATH:root,QUICK_UI_DEV_URL:server.resolvedUrls.local[0]};
  delete env.ELECTRON_RUN_AS_NODE;
  instance=await _electron.launch({executablePath:path.resolve('node_modules/electron/dist/electron.exe'),args:['.'],env});
  const page=await instance.firstWindow();
  const tree=page.locator('.seek-tree-scroll');
  const button=name=>tree.getByRole('button',{name,exact:true});
  await instance.evaluate(({ shell }) => {
    shell.openPath = async folder => {
      global.openedFinderFolder = folder;
      return '';
    };
  });
  const openLocal = async name => {
    await button(name).click({button:'right'});
    await page.getByRole('menuitem', {name:'打开本地文件夹', exact:true}).click();
  };
  await tree.getByTitle('展开 NGR_UI工程').click();
  await openLocal('MallS2UI');
  const emptyFolder = path.join(root,'media','NGR_UI工程','MallS2UI');
  await expect.poll(() => instance.evaluate(() => global.openedFinderFolder)).toBe(emptyFolder);
  assert.ok((await fs.stat(emptyFolder)).isDirectory());
  await tree.getByTitle('展开 MallS1UI').click();
  await button('MallS1UI').click();
  await button('MallS2UI').click({modifiers:['Shift']});
  await expect(tree.locator('button[aria-pressed="true"]')).toHaveText(['MallS1UI','素材子目录','MallS2UI']);
  await button('MallS2UI').click({button:'right'});
  await page.getByRole('menuitem',{name:'移动到…',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'移动到文件夹'});
  await expect(dialog.getByText('移动 2 个文件夹')).toBeVisible();
  const target=dialog.getByRole('listbox',{name:'目标文件夹'});
  await expect(target.getByRole('option',{name:/MallS1UI|MallS2UI|素材子目录/})).toHaveCount(0);
  await dialog.getByRole('button',{name:'取消',exact:true}).click();
  assert.equal((await catalog.scan()).records.find(row=>row.recordId==='a').payload.folderId,'current');
  const reopenMove = async () => {
    await button('MallS2UI').click({button:'right'});
    await page.getByRole('menuitem',{name:'移动到…',exact:true}).click();
    await target.selectOption('dest');
  };
  await reopenMove();
  const b = (await catalog.scan()).records.find(row=>row.recordId==='b');
  await catalog.save({...b.payload,description:'同步进来的编辑'},b.heads);
  await dialog.getByRole('button',{name:'确认移动',exact:true}).click();
  await expect(dialog.getByRole('alert')).toContainText('已被修改');
  assert.equal((await catalog.scan()).records.find(row=>row.recordId==='a').payload.folderId,'current');
  await dialog.getByRole('button',{name:'取消',exact:true}).click();
  await button('MallS1UI').click();
  await button('MallS2UI').click({modifiers:['Shift']});
  await reopenMove();
  await dialog.getByRole('button',{name:'确认移动',exact:true}).click();
  await expect(dialog).not.toBeVisible();
  const rows=(await catalog.scan()).records;
  assert.equal(rows.find(r=>r.recordId==='a').payload.folderId,'dest');
  assert.equal(rows.find(r=>r.recordId==='b').payload.folderId,'dest');
  assert.equal(rows.find(r=>r.recordId==='nested').payload.folderId,'a');
  assert.equal(await fs.readFile(path.join(root,'media','目标','MallS1UI','素材子目录',asset.file),'utf8'),'attached media');
  await assert.rejects(fs.stat(path.join(root,'media','NGR_UI工程','MallS1UI')), { code:'ENOENT' });
  await assert.rejects(fs.stat(emptyFolder), { code:'ENOENT' });
  await openLocal('素材子目录');
  await expect.poll(() => instance.evaluate(() => global.openedFinderFolder))
    .toBe(path.join(root,'media','目标','MallS1UI','素材子目录'));
  console.log('Verified Shift range, batch move, nested media path and Explorer action');
} finally {
  await instance?.close();
  await server.close();
}
