import {_electron as electron,expect} from '@playwright/test';
import {createRequire} from 'node:module';
import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import assert from 'node:assert/strict';
const require=createRequire(import.meta.url);
const runtimeRoot=path.resolve(process.env.QUICK_TEST_RUNTIME_ROOT||'.');
const resourcesRoot=path.resolve(process.env.QUICK_TEST_RESOURCES||'.local/extension-build-0.7.0/win-unpacked/resources');
const root=await fs.mkdtemp(path.join(os.tmpdir(),'qif-paste-move-'));
const env={...process.env,QUICK_UI_USER_DATA:path.join(root,'profile')};delete env.ELECTRON_RUN_AS_NODE;
const harness=path.join(root,'harness.cjs');await fs.writeFile(harness,`const {app,protocol}=require('electron');const {createFinderRuntime,registerFinderScheme}=require(${JSON.stringify(path.join(runtimeRoot,'desktop/main.cjs'))});app.setPath('userData',${JSON.stringify(path.join(root,'profile'))});registerFinderScheme(protocol);app.whenReady().then(async()=>{global.runtime=createFinderRuntime({root:${JSON.stringify(runtimeRoot)},resourcesRoot:${JSON.stringify(resourcesRoot)},profileRoot:${JSON.stringify(path.join(root,'profile'))},hosted:true});await runtime.start();});`);
const app=await electron.launch({executablePath:require('electron'),args:[harness],env,timeout:120000});
try{
const page=await app.firstWindow();await page.waitForFunction(()=>!!window.quickUI);const errors=[];page.on('pageerror',e=>errors.push(e.message));
const project=path.join(root,'project');await fs.mkdir(project);
await app.evaluate(({dialog},project)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[project]});},project);
await page.evaluate(()=>window.quickUI.createLibrary({name:'隔离验证'}));
for(const f of [{id:'a',name:'源文件夹'},{id:'b',name:'目标文件夹'},{id:'c',name:'子文件夹',folderId:'a'}])await page.evaluate(f=>window.quickUI.catalogSave({payload:{kind:'folder',...f},parents:[]}),f);
await page.reload();await page.locator('.dossier-view').waitFor();
const records=()=>page.evaluate(async()=> (await window.quickUI.catalogList()).records);
const png=[...await require('sharp')({create:{width:60,height:40,channels:3,background:'#108080'}}).png().toBuffer()];

await page.evaluate(async bytes=>window.quickUI.importBytes({name:'原图.png',base64:btoa(String.fromCharCode(...bytes)),folderId:'a'}),png);await page.reload();
const row=page.locator('tr[data-folder-id="a"]');await row.getByRole('button',{name:'修改图片名称：原图.png',exact:true}).click();await expect(page.getByRole('dialog')).toHaveCount(0);
await row.getByLabel('编辑图片名称',{exact:true}).fill('菜单预览');await row.getByRole('button',{name:'保存图片名称',exact:true}).click();
await expect(row.getByRole('button',{name:'修改图片名称：菜单预览.png',exact:true})).toBeVisible();
let asset=(await records()).find(r=>r.payload.name==='菜单预览.png');const originalFile=asset.payload.file;
await expect.poll(()=>fs.stat(path.join(project,'素材/源文件夹/菜单预览.png')).then(()=>true).catch(()=>false)).toBe(true);
await row.getByRole('button',{name:'修改图片名称：菜单预览.png',exact:true}).click();await row.getByLabel('编辑图片名称',{exact:true}).fill('bad/name');await row.getByRole('button',{name:'保存图片名称',exact:true}).click();await expect(row.getByRole('alert')).toContainText('无效字符');await row.getByRole('button',{name:'取消图片改名',exact:true}).click();
await row.getByRole('button',{name:'打开画册：菜单预览.png',exact:true}).click();let album=page.getByRole('dialog');await album.getByRole('button',{name:'修改图片名称：菜单预览.png',exact:true}).click();await album.getByLabel('编辑图片名称',{exact:true}).fill('画册改名.png');await album.getByRole('button',{name:'保存图片名称',exact:true}).click();await expect(album.getByRole('button',{name:'修改图片名称：画册改名.png',exact:true})).toBeVisible();
await album.getByRole('button',{name:'修改图片名称：画册改名.png',exact:true}).click();await album.getByLabel('编辑图片名称',{exact:true}).fill('未保存草稿.png');
asset=(await records()).find(r=>r.payload.name==='画册改名.png');await page.evaluate(r=>window.quickUI.catalogSave({payload:{...r.payload,description:'模拟其他编辑者修改'},parents:r.heads}),asset);
await album.getByRole('button',{name:'保存图片名称',exact:true}).click();await expect(album.getByRole('alert')).toContainText('资料已被修改');await expect(album.getByLabel('编辑图片名称',{exact:true})).toHaveValue('未保存草稿.png');
await album.getByLabel('编辑图片名称',{exact:true}).press('Escape');await expect(album).toBeVisible();await expect(album.getByLabel('编辑图片名称',{exact:true})).toHaveCount(0);await album.getByRole('button',{name:'关闭画册',exact:true}).click();
await page.reload();await expect(page.locator('.dossier-view').getByRole('button',{name:'修改图片名称：画册改名.png',exact:true})).toBeVisible();
asset=(await records()).find(r=>r.payload.name==='画册改名.png');assert.equal(asset.payload.file,originalFile);assert.equal(asset.payload.description,'模拟其他编辑者修改');await expect.poll(()=>fs.stat(path.join(project,'素材/源文件夹/画册改名.png')).then(()=>true).catch(()=>false)).toBe(true);assert.deepEqual(errors,[]);
await fs.mkdir('artifacts/image-rename',{recursive:true});await page.screenshot({path:'artifacts/image-rename/result.png'});await fs.writeFile('artifacts/image-rename/result.json',JSON.stringify({tableRename:true,albumRename:true,preservesExtension:true,invalidNameRejected:true,conflictRetainsDraft:true,escapeCancelsEditorOnly:true,reloadPersists:true,diskNameSynced:true,originalHashUnchanged:true,errors},null,2));console.log('PASS table/album rename, conflict, validation, disk and reload');
}finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
