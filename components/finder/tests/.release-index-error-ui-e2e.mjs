import {_electron as electron,expect} from '@playwright/test';
import {createRequire} from 'node:module';import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),tmp=await fs.mkdtemp(path.join(os.tmpdir(),'qif-index-error-'));
const harness=path.join(tmp,'harness.cjs');const root=path.resolve('.');
await fs.writeFile(harness,`const {app,protocol}=require('electron');const {createFinderRuntime,registerFinderScheme}=require(${JSON.stringify(path.resolve('.local/extension-build-0.7.3/win-unpacked/resources/app.asar/desktop/main.cjs'))});app.setPath('userData',${JSON.stringify(path.join(tmp,'profile'))});registerFinderScheme(protocol);app.whenReady().then(async()=>{global.runtime=createFinderRuntime({root:${JSON.stringify(path.resolve('.local/extension-build-0.7.3/win-unpacked/resources/app.asar'))},resourcesRoot:${JSON.stringify(path.join(root,'.local/extension-build-0.7.3/win-unpacked/resources'))},profileRoot:${JSON.stringify(path.join(tmp,'profile'))},hosted:true});await runtime.start();});`);
const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
const app=await electron.launch({executablePath:require('electron'),args:[harness],env});
try{
 const page=await app.firstWindow();await page.waitForFunction(()=>!!window.quickUI);const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await app.evaluate(({ipcMain})=>{global.retry=0;ipcMain.removeHandler('quick:taskSnapshot');ipcMain.handle('quick:taskSnapshot',()=>({stats:{queued:0,running:0,complete:26,failed:0},items:[],total:0,page:1,pageSize:30,index:{known:true,done:15,total:15},ai:{ready:true,phase:'模型就绪',indexError:global.retry?'':'[WinError 3] Failed to open local file '+('long-path/'.repeat(45))},canManage:true}));ipcMain.removeHandler('quick:index');ipcMain.handle('quick:index',()=>{global.retry++;return {running:false};});});
 await page.reload();await page.locator('.seek-shell').waitFor();
 await page.evaluate(()=>window.dispatchEvent(new Event('quick-tasks-open')));
 const center=page.locator('.task-center');await expect(center).toBeVisible();await expect(center).toContainText('索引处理失败');await expect(center.locator('.task-stats>div').nth(3)).toContainText('1');await expect(center.locator('.task-stages section').nth(2).locator('progress')).toHaveCount(0);
 const overflow=await center.locator('.task-stages section').nth(2).evaluate(el=>el.scrollWidth>el.clientWidth+1);assert.equal(overflow,false);
 await fs.mkdir('artifacts/index-long-path',{recursive:true});await page.screenshot({path:'artifacts/index-long-path/index-error.png'});
 await center.getByRole('button',{name:'重试图搜索引',exact:true}).click();await expect(center.getByRole('button',{name:'重试图搜索引',exact:true})).toHaveCount(0);await expect(center).toContainText('15/15 个图片特征已就绪');assert.equal(await app.evaluate(()=>global.retry),1);assert.deepEqual(errors,[]);
 await fs.writeFile('artifacts/index-long-path/ui.json',JSON.stringify({explicitIndexFailure:true,failedCount:1,noFakeWaitingBar:true,longErrorWraps:true,retryClears:true,errors},null,2));console.log('PASS index failure UI and retry');
}finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
