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


for(const [name,color,folderId] of [['低分.png','#111111','a'],['高分.png','#888888','a'],['最佳.png','#ffffff','b']]){const bytes=[...await require('sharp')({create:{width:40,height:30,channels:3,background:color}}).png().toBuffer()];await page.evaluate(({bytes,name,folderId})=>window.quickUI.importBytes({name,base64:btoa(String.fromCharCode(...bytes)),folderId}),{bytes,name,folderId});}
const assets=(await records()).filter(r=>r.payload.kind==='asset');const matches=['低分.png','高分.png','最佳.png'].map((name,i)=>({hash:assets.find(r=>r.payload.name===name).payload.file.split('.')[0],similarities:{clip:[.2,.8,.9][i],dino:[.2,.8,.9][i]}}));
await app.evaluate(({ipcMain},matches)=>{ipcMain.removeHandler('quick:search');ipcMain.handle('quick:search',()=>({results:[],assetMatches:matches,ms:1,error:null}));},matches);
await page.reload();await page.locator('.seek-search').evaluate((el,bytes)=>{const d=new DataTransfer();d.items.add(new File([new Uint8Array(bytes)],'查询.png',{type:'image/png'}));el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:d,bubbles:true,cancelable:true}));},png);
await expect(page.getByLabel('图片排序依据',{exact:true})).toBeVisible();await page.getByLabel('图片排序依据',{exact:true}).selectOption('similarity');const ids=()=>page.locator('.dossier-view tbody tr').evaluateAll(rows=>rows.map(r=>r.dataset.folderId));await expect.poll(async()=>(await ids()).join(',')).toBe('b,a');await expect(page.locator('tr[data-folder-id="a"] .dossier-attachment-thumb').first()).toHaveAttribute('aria-label','打开画册：高分.png');await expect(page.locator('th[data-column="images"]')).toHaveAttribute('aria-sort','descending');
await expect(page.locator('.seek-similarity')).toHaveCount(3);
await page.getByRole('button',{name:'移除',exact:true}).click();await expect(page.locator('.seek-query img')).toHaveCount(0);await expect(page.locator('.seek-similarity')).toHaveCount(0);await expect(page.getByLabel('图片排序依据',{exact:true})).toHaveCount(0);await expect(page.locator('th[data-column="images"]')).toHaveAttribute('aria-sort','none');
await page.locator('.seek-search').evaluate((el,bytes)=>{const d=new DataTransfer();d.items.add(new File([new Uint8Array(bytes)],'重新查询.png',{type:'image/png'}));el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:d,bubbles:true,cancelable:true}));},png);await expect(page.locator('.seek-similarity')).toHaveCount(3);
await page.getByRole('tab',{name:'源文件夹',exact:true}).click();await expect(page.locator('.seek-query img')).toHaveCount(0);await expect(page.locator('.seek-similarity')).toHaveCount(0);await expect(page.getByLabel('图片排序依据',{exact:true})).toHaveCount(0);
assert.deepEqual(errors,[]);await fs.mkdir('artifacts/clear-similarity',{recursive:true});await page.screenshot({path:'artifacts/clear-similarity/result.png'});console.log('PASS active scores remain visible; removing query or entering folder hides stale scores and clears similarity sort');
}finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
