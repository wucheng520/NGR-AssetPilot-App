import {createHash} from 'node:crypto';
import {_electron as electron,expect} from '@playwright/test';
import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import assert from 'node:assert/strict';
const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'qif-external-model-'));
const version=JSON.parse(await fs.readFile('package.json','utf8')).version,artifacts=`artifacts/${version}`;
await fs.mkdir(artifacts,{recursive:true});
const exe=process.env.QUICK_TEST_EXE||path.resolve(`release/${version}/win-unpacked/快速找界面.exe`);
const zip=path.resolve('release/models-rtx-1/quick-interface-models-rtx-1.zip');
const env={...process.env,QUICK_UI_USER_DATA:path.join(tmp,'profile')};
delete env.ELECTRON_RUN_AS_NODE;delete env.QUICK_UI_LIBRARY_PATH;delete env.QUICK_UI_MODEL_PATH;
const appAsarSha256=createHash('sha256').update(await fs.readFile(path.join(path.dirname(exe),'resources','app.asar'))).digest('hex');
const errors=[];let app;
async function launch(){app=await electron.launch({executablePath:exe,env,timeout:120000});const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await page.locator('.seek-search').waitFor({timeout:60000});return page;}
async function stop(){await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
async function until(page,fn,check,seconds=120){let state;for(let i=0;i<seconds;i++){state=await page.evaluate(fn);if(check(state))return state;if(i%15===0)console.log('WAIT',JSON.stringify(state));await new Promise(r=>setTimeout(r,1000));}throw Error('Timed out: '+JSON.stringify(state));}
try {
 let page=await launch();assert.equal(await app.evaluate(({app})=>app.getVersion()),version);assert.equal(new URL(page.url()).protocol,'file:');
 const initial=await page.evaluate(()=>window.quickUI.boot());assert.equal(initial.library.ai.ready,false);assert.equal(initial.library.records.length,0);assert.ok(!initial.settings.modelPath);
 assert.equal(await fs.stat(path.join(path.dirname(exe),'resources/bundled-model')).catch(()=>null),null);
 const fields=await page.evaluate(()=>window.quickUI.search({text:'工程',field:'engines'}));assert.ok(fields);
 await page.screenshot({path:`${artifacts}/fresh-main.png`});
 await page.getByTitle('设置',{exact:true}).click();await expect(page.getByRole('button',{name:'导入模型 ZIP 包',exact:true})).toBeVisible();await expect(page.getByRole('button',{name:/在线下载模型/})).toBeVisible();await page.getByRole('button',{name:'导入模型 ZIP 包',exact:true}).scrollIntoViewIfNeeded();await page.screenshot({path:`${artifacts}/model-settings.png`});
 await app.evaluate(({dialog})=>{dialog.showOpenDialog=async()=>({canceled:true,filePaths:[]});});assert.equal(await page.evaluate(()=>window.quickUI.chooseModels({zip:true})),null);
 await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},zip);
 await page.getByRole('button',{name:'导入模型 ZIP 包',exact:true}).click();
 const installed=await until(page,()=>window.quickUI.models({action:'status'}),s=>!s.busy&&['ready','error'].includes(s.phase));assert.equal(installed.phase,'ready',installed.error);assert.ok(installed.modelPath.startsWith(tmp));
 const loaded=await until(page,()=>window.quickUI.boot(),s=>s.library.ai.ready);assert.equal(loaded.library.ai.backend,'TensorRT for RTX');assert.equal(loaded.library.ai.device,'cuda');
 const bytes=(await fs.readFile('demo/queries/00-crop.jpg')).toString('base64');await page.evaluate(base64=>window.quickUI.importBytes({name:'独立模型验证.jpg',base64}),bytes);
 await until(page,()=>window.quickUI.taskSnapshot({}),s=>s.index.known&&s.index.done===1);
 const query=await page.evaluate(image=>window.quickUI.search({image}),bytes);assert.equal(query.assetMatches.length,1);assert.ok(query.assetMatches[0].similarities.clip>.99);assert.ok(query.assetMatches[0].similarities.dino>.99);
 await page.screenshot({path:`${artifacts}/model-ready.png`});
 const bad=path.join(tmp,'bad.zip');await fs.writeFile(bad,'bad zip');await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},bad);await page.evaluate(()=>window.quickUI.chooseModels({zip:true}));
 const rejected=await until(page,()=>window.quickUI.models({action:'status'}),s=>!s.busy);assert.equal(rejected.phase,'error');assert.equal(rejected.modelPath,installed.modelPath);assert.equal((await page.evaluate(()=>window.quickUI.boot())).library.ai.ready,true);
 await stop();page=await launch();const reopened=await until(page,()=>window.quickUI.boot(),s=>s.library.ai.ready);assert.equal(reopened.settings.modelPath,installed.modelPath);assert.equal((await page.evaluate(()=>window.quickUI.taskSnapshot({}))).index.done,1);
 assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().length),1);assert.deepEqual(errors,[]);
 const result={exe,version,appAsarSha256,freshWithoutModels:true,fieldSearchWithoutModels:true,noBundledModelDirectory:true,zipImport:true,cancelPicker:true,invalidImportRetainsModel:true,restartAutoLoad:true,backend:loaded.library.ai.backend,device:loaded.library.ai.device,modelPath:installed.modelPath,queryMs:query.ms,similarities:query.assetMatches[0].similarities,singleWindow:true,errors,fixtureOnly:true};
 await fs.writeFile(`${artifacts}/external-model-desktop.json`,JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}finally{if(app)await stop();}
