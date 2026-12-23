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


await page.evaluate(async bytes=>window.quickUI.importBytes({name:'子图片.png',base64:btoa(String.fromCharCode(...bytes)),folderId:'c'}),png);await page.reload();
const tree=name=>page.locator('.seek-tree-row').filter({has:page.getByRole('button',{name,exact:true})}).first();
await page.evaluate(()=>window.quickUI.catalogSave({payload:{kind:'folder',id:'d',name:'孙文件夹',folderId:'c'},parents:[]}));
await page.reload();await tree('源文件夹').locator('button').first().click();
await tree('子文件夹').click({button:'right'});await page.getByRole('menuitem',{name:'上移一层级',exact:true}).click();
let dlg=page.getByRole('dialog',{name:'上移一层级',exact:true});await dlg.getByRole('button',{name:'继续移动',exact:true}).click();
assert.equal((await records()).find(r=>r.recordId==='c').payload.folderId,'a');
await dlg.getByRole('button',{name:'确认上移一层级',exact:true}).click();await expect(dlg).toHaveCount(0);
assert.equal((await records()).find(r=>r.recordId==='c').payload.folderId,'');assert.equal((await records()).find(r=>r.recordId==='d').payload.folderId,'c');
await expect.poll(()=>fs.stat(path.join(project,'素材/子文件夹/子图片.png')).then(()=>true).catch(()=>false)).toBe(true);
await tree('子文件夹').click({button:'right'});await expect(page.getByRole('menuitem',{name:'上移一层级',exact:true})).toBeDisabled();await page.keyboard.press('Escape');
await page.reload();assert.equal((await records()).find(r=>r.recordId==='c').payload.folderId,'');assert.deepEqual(errors,[]);
console.log('PASS move up confirmation, subtree, disk, root disabled, persistence');
}finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
