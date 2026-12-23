import {_electron as electron,expect} from '@playwright/test';import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import assert from 'node:assert/strict';import {spawn} from 'node:child_process';
const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'qif-rtx-desktop-')),exe=process.env.QUICK_TEST_EXE||path.resolve('release/0.6.0/win-unpacked/快速找界面.exe');
const env={...process.env,QUICK_UI_USER_DATA:path.join(tmp,'profile')};delete env.ELECTRON_RUN_AS_NODE;delete env.QUICK_UI_LIBRARY_PATH;delete env.QUICK_UI_MODEL_PATH;
const app=await electron.launch({executablePath:exe,env,timeout:120000}),errors=[];
try{
 const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await page.locator('.seek-search').waitFor({timeout:60000});
 assert.equal(new URL(page.url()).protocol,'file:');assert.equal(await app.evaluate(({app})=>app.getVersion()),'0.6.0');
 let initial;for(let i=0;i<120;i++){initial=await page.evaluate(()=>window.quickUI.boot());if(initial.library.ai.ready)break;if(i%10===0)console.log('MODEL',JSON.stringify(initial.library.ai));await new Promise(r=>setTimeout(r,1000));}
 assert.equal(initial.library.ai.ready,true,JSON.stringify(initial.library.ai));assert.equal(initial.library.ai.backend,'TensorRT for RTX');assert.equal(initial.library.records.length,0);assert.equal(initial.library.ai.device,'cuda');
 const bytes=(await fs.readFile('demo/queries/00-crop.jpg')).toString('base64');await page.evaluate(bytes=>window.quickUI.importBytes({name:'截图搜索验证.jpg',base64:bytes}),bytes);
 let indexed;for(let i=0;i<120;i++){indexed=await page.evaluate(()=>window.quickUI.taskSnapshot({}));if(indexed.index.known&&indexed.index.done===1)break;await new Promise(r=>setTimeout(r,1000));}assert.equal(indexed.index.done,1);
 const query=await page.evaluate(image=>window.quickUI.search({image}),bytes);assert.equal(query.assetMatches.length,1);assert.ok(query.assetMatches[0].similarities.clip>.99);assert.ok(query.assetMatches[0].similarities.dino>.99);
 await page.locator('.seek-work img').first().waitFor();await expect(page.locator('.seek-work img').first()).toHaveJSProperty('naturalWidth',await page.locator('.seek-work img').first().evaluate(el=>el.naturalWidth));assert.ok(await page.locator('.seek-work img').first().evaluate(el=>el.naturalWidth)>0);
 const repeat=spawn(exe,[],{env,stdio:'ignore',windowsHide:true});await new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error('Repeated launch timeout')),15000);repeat.on('exit',()=>{clearTimeout(t);resolve()});repeat.on('error',reject)});assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().length),1);
 await page.screenshot({path:'artifacts/0.6.0/rtx-desktop-main.png'});
 await page.getByTitle('设置',{exact:true}).click();await expect(page.getByRole('button',{name:'打开项目文件夹',exact:true})).toBeVisible();await page.screenshot({path:'artifacts/0.6.0/rtx-desktop-settings.png'});
 for(const text of ['打开团队工作空间','团队服务器','服务器地址'])assert.equal(await page.getByText(text,{exact:true}).count(),0);
 assert.deepEqual(errors,[]);
 const result={exe,version:'0.6.0',nativeFileURL:page.url(),freshEmptyWorkspace:true,backend:initial.library.ai.backend,device:initial.library.ai.device,queryMs:query.ms,similarities:query.assetMatches[0].similarities,imageLoaded:true,singleWindow:true,noServerUI:true,errors,fixtureOnly:true};await fs.writeFile('artifacts/0.6.0/rtx-desktop.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
