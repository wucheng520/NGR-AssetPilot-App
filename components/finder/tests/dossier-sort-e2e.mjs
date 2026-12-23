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


await page.evaluate(async()=>{for(let i=1;i<=125;i++)await window.quickUI.catalogSave({payload:{id:'sort_'+i,kind:'folder',name:'活动'+i,folderId:'',engines:['Engine'+(200-i)]},parents:[]});await window.quickUI.catalogSave({payload:{id:'late',kind:'folder',name:'阿尔法最后添加',folderId:'',engines:['Engine1']},parents:[]});});
await page.evaluate(async bytes=>{for(let i=0;i<3;i++)await window.quickUI.importBytes({name:'图片'+i+'.png',base64:btoa(String.fromCharCode(...bytes)),folderId:i<2?'sort_10':'sort_2'});},png);await page.reload();
const state=()=>page.locator('.dossier-view tbody tr').evaluateAll(rows=>rows.map(r=>r.dataset.folderId));const baseline=JSON.stringify((await records()).map(r=>[r.recordId,r.heads]));
await expect(page.locator('.dossier-view tbody tr')).toHaveCount(120);
await page.getByRole('button',{name:'按名称排序',exact:true}).click();await expect(page.locator('th[data-column="name"]')).toHaveAttribute('aria-sort','ascending');await expect.poll(async()=>(await state())[0]).toBe('late');await expect.poll(async()=>(await state()).slice(1,4).join(',')).toBe('sort_1,sort_2,sort_3');
await page.getByRole('button',{name:'按名称排序',exact:true}).click();await expect(page.locator('th[data-column="name"]')).toHaveAttribute('aria-sort','descending');await expect.poll(async()=>(await state())[0]).toBe('a');
await page.getByRole('button',{name:'按名称排序',exact:true}).click();await expect(page.locator('th[data-column="name"]')).toHaveAttribute('aria-sort','none');
await page.getByRole('button',{name:'按工程名排序',exact:true}).click();await expect.poll(async()=>(await state())[0]).toBe('late');await expect.poll(async()=>(await state())[1]).toBe('sort_125');
await page.getByRole('button',{name:'排序',exact:true}).click();await expect(page.getByLabel('资料表排序字段')).toHaveValue('engines');await page.getByLabel('降序',{exact:true}).check();await expect(page.locator('th[data-column="engines"]')).toHaveAttribute('aria-sort','descending');await expect.poll(async()=>(await state())[0]).toBe('sort_1');
await page.getByLabel('资料表排序字段').selectOption('images');await expect(page.locator('th[data-column="images"]')).toHaveAttribute('aria-sort','ascending');await page.getByLabel('降序',{exact:true}).check();await expect.poll(async()=>(await state()).slice(0,2).join(',')).toBe('sort_10,sort_2');
await page.getByRole('button',{name:'恢复默认顺序',exact:true}).click();await expect(page.getByLabel('资料表排序字段')).toHaveValue('default');
const before=await page.locator('th[data-column="engines"]').getAttribute('aria-sort');await page.getByRole('separator',{name:'调整工程名列宽',exact:true}).press('ArrowRight');assert.equal(await page.locator('th[data-column="engines"]').getAttribute('aria-sort'),before);
assert.equal(JSON.stringify((await records()).map(r=>[r.recordId,r.heads])),baseline);assert.deepEqual(errors,[]);await fs.mkdir('artifacts/dossier-sort',{recursive:true});await page.screenshot({path:'artifacts/dossier-sort/result.png'});await fs.writeFile('artifacts/dossier-sort/result.json',JSON.stringify({headerAscendingDescendingDefault:true,naturalNumericOrder:true,sortBefore120RowLimit:true,menuAndHeaderSynchronized:true,imageCountSort:true,resizingDoesNotSort:true,noRecordWrites:true,errors},null,2));console.log('PASS table sorting, 120-row boundary, menu sync, image count, resize and unchanged records');
}finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
