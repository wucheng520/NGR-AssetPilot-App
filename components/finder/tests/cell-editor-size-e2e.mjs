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


const longName='【S2 活动】泉渊角色活动－局内还原 '+('https://tapd.tencent.com/tapd_fe/20416981/story/detail/1120416981134157765 泉渊 '.repeat(2));let record=(await records()).find(r=>r.recordId==='a');await page.evaluate(({r,longName})=>window.quickUI.catalogSave({payload:{...r.payload,name:longName,engines:['Commercial_Activity_Long_Engine_Name_For_The_UI_Preview_01','Commercial_Activity_Long_Engine_Name_For_The_UI_Preview_02']},parents:r.heads}),{r:record,longName});await page.reload();const row=page.locator('tr[data-folder-id="a"]');
const value=row.locator('td[data-column="name"] .dossier-cell-value');await value.waitFor();const before=await value.boundingBox();await value.click();let input=row.getByLabel('编辑名称',{exact:true});await expect(input).toHaveJSProperty('tagName','TEXTAREA');const after=await input.boundingBox();assert.ok(after.height>=before.height-1,JSON.stringify({before,after}));assert.ok(after.width>=before.width-1,JSON.stringify({before,after}));await expect(input).toHaveValue(longName);assert.ok(await input.evaluate(e=>e.scrollWidth<=e.clientWidth+1),'no horizontal clipping');
await fs.mkdir('artifacts/cell-editor-size',{recursive:true});await page.screenshot({path:'artifacts/cell-editor-size/expanded-name.png'});await input.fill('取消后的名称');await input.press('Escape');assert.equal((await records()).find(r=>r.recordId==='a').payload.name,longName);
await value.click();input=row.getByLabel('编辑名称',{exact:true});await input.fill('新的名称');await expect.poll(async()=>(await input.boundingBox()).height>=before.height-1).toBe(true);await input.press('Enter');await expect(row.locator('.dossier-editor')).toHaveCount(0);await expect(row.locator('td[data-column="name"]')).toContainText('新的名称');assert.equal((await records()).find(r=>r.recordId==='a').payload.name,'新的名称');
const engineView=row.locator('td[data-column="engines"] .dossier-cell-value');const engineBefore=await engineView.boundingBox();await engineView.click();let engine=row.getByLabel('编辑工程名',{exact:true});assert.ok((await engine.boundingBox()).height>=engineBefore.height-1);await engine.fill('Engine1\nEngine2\nEngine3');await engine.press('Control+Enter');await expect(row.locator('.dossier-editor')).toHaveCount(0);assert.deepEqual((await records()).find(r=>r.recordId==='a').payload.engines,['Engine1','Engine2','Engine3']);
await row.locator('td[data-column="name"] .dossier-cell-value').click();input=row.getByLabel('编辑名称',{exact:true});await input.fill('并发草稿名称');record=(await records()).find(r=>r.recordId==='a');await page.evaluate(r=>window.quickUI.catalogSave({payload:{...r.payload,description:'外部修改'},parents:r.heads}),record);await input.press('Enter');await expect(row.getByRole('alert')).toContainText('资料已被修改');await expect(input).toHaveValue('并发草稿名称');await input.press('Escape');assert.deepEqual(errors,[]);
await fs.writeFile('artifacts/cell-editor-size/result.json',JSON.stringify({before,after,multilineWrappedName:true,noShrinkOnEdit:true,widthPreserved:true,noHorizontalClipping:true,minimumRetainedWhileTyping:true,enterSave:true,escapeCancel:true,engineeringCtrlEnter:true,conflictPreservesDraft:true,errors},null,2));console.log('PASS same-width/height editor, wrapping, Enter/Escape, engineering names and conflicts');
}finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
