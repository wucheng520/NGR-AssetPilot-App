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


await page.evaluate(async bytes=>window.quickUI.importBytes({name:'尺寸测试.png',base64:btoa(String.fromCharCode(...bytes)),folderId:'a'}),png);
let item=(await records()).find(r=>r.recordId==='a');await page.evaluate(r=>window.quickUI.catalogSave({payload:{...r.payload,engines:['Commercial_Example_Long_Engine_Name_For_Resize_Test'],gm:[{name:'示例',description:'长文本检查',command:'open_ui preview'}]},parents:r.heads}),item);await page.reload();
const baseline=JSON.stringify((await records()).map(r=>[r.recordId,r.heads]));
const header=id=>page.locator(`th[data-column="${id}"]`),width=async id=>(await header(id).boundingBox()).width;
let before=await width('engines');let grip=page.getByRole('separator',{name:'调整工程名列宽',exact:true});let box=await grip.boundingBox();await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width/2+110,box.y+box.height/2,{steps:8});await page.mouse.up();await expect.poll(()=>width('engines')).toBeGreaterThan(before+90);
await page.getByRole('button',{name:'表格尺寸',exact:true}).click();await page.getByLabel('调整列',{exact:true}).selectOption('engines');await page.getByLabel('列宽像素',{exact:true}).fill('360');await expect.poll(()=>width('engines')).toBe(360);
await page.getByLabel('统一行高像素',{exact:true}).fill('220');let row=page.locator('tr[data-folder-id="a"]');await expect.poll(async()=>Math.round((await row.boundingBox()).height)).toBe(220);
let rowGrip=row.getByRole('separator',{name:/行高度/});box=await rowGrip.boundingBox();await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width/2,box.y+box.height/2+80,{steps:8});await page.mouse.up();await expect.poll(async()=>Math.round((await row.boundingBox()).height)).toBe(300);
await expect.poll(()=>page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('quick-interface.table-size.')).some(k=>JSON.parse(localStorage[k]).rowHeights.a===300))).toBe(true);
await page.reload();await expect.poll(()=>width('engines')).toBe(360);await expect.poll(async()=>Math.round((await page.locator('tr[data-folder-id="a"]').boundingBox()).height)).toBe(300);
await page.getByRole('button',{name:'表格尺寸',exact:true}).click();await page.getByRole('button',{name:'适应窗口',exact:true}).click();const fit=await page.locator('.dossier-scroll').evaluate(el=>({container:el.clientWidth,table:el.querySelector('table').getBoundingClientRect().width}));assert.ok(fit.table<=fit.container+8,JSON.stringify(fit));
await page.getByRole('button',{name:'按内容适应',exact:true}).click();await expect.poll(()=>width('images')).toBeLessThan(700);await expect.poll(()=>width('engines')).toBeGreaterThan(300);
await page.getByRole('button',{name:'自动行高',exact:true}).click();await expect(page.locator('tr.dossier-custom-row')).toHaveCount(0);
await page.getByRole('separator',{name:'调整工程名列宽',exact:true}).dblclick();await expect.poll(()=>width('engines')).toBeGreaterThan(300);
await page.getByRole('button',{name:'恢复默认尺寸',exact:true}).click();await expect.poll(()=>width('engines')).toBe(172);await expect.poll(()=>width('images')).toBe(1152);
await page.getByRole('separator',{name:'调整名称列宽',exact:true}).focus();await page.keyboard.press('ArrowRight');await expect.poll(()=>width('name')).toBe(198);
assert.equal(JSON.stringify((await records()).map(r=>[r.recordId,r.heads])),baseline);assert.deepEqual(errors,[]);await fs.mkdir('artifacts/table-sizing',{recursive:true});await page.screenshot({path:'artifacts/table-sizing/result.png'});await fs.writeFile('artifacts/table-sizing/result.json',JSON.stringify({columnMouseDrag:true,numericColumnWidth:true,numericRowHeight:true,rowMouseDrag:true,reloadPreservesSizes:true,fitViewport:true,fitContent:true,doubleClickAutoFit:true,keyboardResize:true,restoreDefaults:true,recordsUnchanged:true,errors},null,2));console.log('PASS column/row drag, custom dimensions, persistence, auto-fit, reset, keyboard; no record writes');
}finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
