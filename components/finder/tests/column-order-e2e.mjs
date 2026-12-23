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


await page.evaluate(async bytes=>window.quickUI.importBytes({name:'列顺序.png',base64:btoa(String.fromCharCode(...bytes)),folderId:'a'}),png);await page.reload();
const order=()=>page.locator('.dossier-view thead th').evaluateAll(ths=>ths.map(th=>th.dataset.column));const baseline=JSON.stringify((await records()).map(r=>[r.recordId,r.heads]));
await page.getByRole('button',{name:'移动工程名列',exact:true}).dragTo(page.locator('th[data-column="name"]'),{targetPosition:{x:18,y:20}});await expect.poll(async()=>(await order()).slice(0,3).join(',')).toBe('rowNumber,engines,name');await expect(page.locator('th[data-column="engines"]')).toHaveAttribute('aria-sort','none');
const cells=await page.locator('tr[data-folder-id="a"] td').evaluateAll(tds=>tds.map(td=>td.dataset.column));assert.deepEqual(cells,await order());await expect(page.locator('td[data-column="name"]').first()).toHaveCSS('position','static');
await expect.poll(()=>page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('quick-interface.table-size.')).some(k=>JSON.parse(localStorage[k]).order?.[1]==='engines'))).toBe(true);await page.reload();await expect.poll(async()=>(await order()).slice(0,3).join(',')).toBe('rowNumber,engines,name');
await page.getByRole('button',{name:'表格尺寸',exact:true}).click();await page.getByLabel('调整列',{exact:true}).selectOption('name');await page.getByRole('button',{name:'选中列左移',exact:true}).click();await expect.poll(async()=>(await order())[1]).toBe('name');await expect(page.locator('td[data-column="name"]').first()).toHaveCSS('position','sticky');
await page.getByLabel('调整列',{exact:true}).selectOption('images');for(let i=0;i<3;i++)await page.getByRole('button',{name:'选中列左移',exact:true}).click();await expect.poll(async()=>(await order())[1]).toBe('images');await expect(page.getByRole('button',{name:'选中列左移',exact:true})).toBeDisabled();
await page.getByRole('button',{name:'恢复默认尺寸',exact:true}).click();await expect.poll(async()=>(await order())[1]).toBe('images');
await page.getByRole('button',{name:'恢复默认列顺序',exact:true}).click();await expect.poll(async()=>(await order()).join(',')).toBe('rowNumber,name,engines,uiFigma,images,stitchFigma,gm');
await page.getByRole('button',{name:'移动工程名列',exact:true}).focus();await page.keyboard.press('Alt+ArrowRight');await expect.poll(async()=>(await order()).slice(0,4).join(',')).toBe('rowNumber,name,uiFigma,engines');
await page.getByRole('button',{name:'按工程名排序',exact:true}).click();await expect(page.locator('th[data-column="engines"]')).toHaveAttribute('aria-sort','ascending');await page.getByRole('separator',{name:'调整工程名列宽',exact:true}).focus();const oldWidth=(await page.locator('th[data-column="engines"]').boundingBox()).width;await page.keyboard.press('ArrowRight');await expect.poll(async()=>(await page.locator('th[data-column="engines"]').boundingBox()).width).toBe(oldWidth+8);
assert.equal(JSON.stringify((await records()).map(r=>[r.recordId,r.heads])),baseline);assert.deepEqual(errors,[]);await fs.mkdir('artifacts/column-order',{recursive:true});await page.screenshot({path:'artifacts/column-order/result.png'});await fs.writeFile('artifacts/column-order/result.json',JSON.stringify({nativeHeaderDrag:true,bodyFollowsHeader:true,persistedAfterReload:true,leftRightButtons:true,rowNumberFixed:true,movedNameDoesNotOverlap:true,resetSizesPreservesOrder:true,resetOrder:true,keyboardMove:true,sortAndResizeStillWork:true,noRecordWrites:true,errors},null,2));console.log('PASS native column drag, button/keyboard moves, persistence, pinning, sorting, resizing and unchanged data');
}finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
