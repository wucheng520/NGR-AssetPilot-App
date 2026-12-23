import {_electron as electron,expect} from '@playwright/test';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {spawn} from 'node:child_process';import assert from 'node:assert/strict';
const version=JSON.parse(await fs.readFile('package.json','utf8')).version;
const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'qif-one-window-')),profile=path.join(tmp,'profile'),data=path.join(tmp,'data');
const exe=process.env.QUICK_TEST_EXE||path.resolve(`release/${version}/团队便携版/桌面端/快速找界面.exe`),port=Number(process.env.QUICK_TEST_PORT||5693);
let app,serverPid;
const env={...process.env,QUICK_UI_USER_DATA:profile,QUICK_TEAM_DATA:data,QUICK_TEAM_PORT:String(port),QUICK_TEAM_HOST:'127.0.0.1'};delete env.ELECTRON_RUN_AS_NODE;
const stop=async()=>{try{console.log('Repeated launch checked');const lock=JSON.parse(await fs.readFile(path.join(data,'server.lock'),'utf8'));serverPid=lock.pid;await fs.writeFile(path.join(data,'stop.request'),String(lock.pid));for(let i=0;i<50;i++){try{process.kill(lock.pid,0);}catch{return;}await new Promise(r=>setTimeout(r,200));}throw Error('Service did not stop');}catch(e){if(e.code!=='ENOENT')throw e;}};
const close=async()=>{if(app){console.log('Closing client');const child=app.process(),done=app.close().catch(()=>{});if(child.exitCode===null)await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Client did not exit')),15000);child.once('exit',()=>{clearTimeout(timer);resolve();});});assert.equal(child.exitCode,0);child.stdout?.destroy();child.stderr?.destroy();await Promise.race([done,new Promise(r=>setTimeout(r,2000))]);app=null;console.log('Client closed');}};
async function launch(launchEnv){console.log('Launching',exe);app=await electron.launch({executablePath:exe,env:launchEnv,timeout:120000});console.log('Electron connected');const page=await app.firstWindow();console.log('First window',page.url());page.on('pageerror',e=>console.log('PAGEERR',e.message));await page.locator('.seek-search').waitFor({timeout:120000});console.log('Main ready');return page;}
try{
 let page=await launch(env);assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().length),1);
 assert.ok(page.url().startsWith(`http://localhost:${port}`));assert.equal(await page.getByText('打开团队工作空间',{exact:true}).count(),0);
 assert.equal(new URL(page.url()).searchParams.get('v'),version);
 assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].getTitle()),'快速找界面 · '+version);
 await expect(page.locator('.seek-top .seek-toolbar')).toHaveCount(1);await expect(page.locator('.seek-work > .seek-toolbar')).toHaveCount(0);
 await page.getByRole('button',{name:'布局',exact:true}).click();await expect(page.getByLabel('视图排布')).toHaveValue('dossier');await page.getByRole('button',{name:'布局',exact:true}).click();
 assert.match((await page.request.get(`http://localhost:${port}/`)).headers()['cache-control'],/no-store/);
 console.log('Shipped latest toolbar, default dossier and cache freshness verified');
 await expect(page.getByText('文件列表',{exact:true})).toBeVisible();await page.getByTitle('设置',{exact:true}).click();await page.getByRole('button',{name:'项目与存储',exact:true}).click();await expect(page.getByRole('button',{name:'打开工作区文件夹',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'软件更新',exact:true}).click();await expect(page.getByText('当前版本：'+version,{exact:true})).toBeVisible();
 console.log('Settings and updater ready');const second=spawn(exe,[],{env,windowsHide:true,stdio:'ignore'});await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{second.kill();reject(Error('Repeated-launch process did not exit'));},15000);second.on('error',reject);second.on('exit',()=>{clearTimeout(timer);resolve();});});assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().length),1);
 console.log('Repeated launch checked');const lock=JSON.parse(await fs.readFile(path.join(data,'server.lock'),'utf8'));serverPid=lock.pid;
 const remembered=JSON.parse(await fs.readFile(path.join(profile,'settings.json'),'utf8'));assert.equal(remembered.serviceDataPath,data);
 const projects=await page.evaluate(async()=>await(await fetch('/api/projects')).json());assert.ok(projects.length);
 await page.getByRole('button',{name:'外观',exact:true}).click();await page.getByRole('button',{name:'深色主题',exact:true}).click();await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
 await fs.mkdir(`artifacts/${version}`,{recursive:true});await page.screenshot({path:`artifacts/${version}/single-window-settings.png`});
 await close();page=await launch(env);await expect(page.locator('html')).toHaveAttribute('data-theme','dark');assert.equal(JSON.parse(await fs.readFile(path.join(data,'server.lock'),'utf8')).pid,serverPid);assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().length),1);
 await close();await stop();const rememberedEnv={...env};delete rememberedEnv.QUICK_TEAM_DATA;
 page=await launch(rememberedEnv);assert.equal((await page.evaluate(async()=>await(await fetch('/api/projects')).json()))[0].id,projects[0].id);
 await page.screenshot({path:`artifacts/${version}/single-window-main.png`});
 const result={version,executable:exe,coldStart:true,windows:1,secondLaunchWindows:1,existingServiceReused:true,rememberedWorkspace:true,settingsUnified:true,legacyEntryVisible:false,profile,data};await fs.writeFile(`artifacts/${version}/single-window.json`,JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}finally{await close();await stop();}
