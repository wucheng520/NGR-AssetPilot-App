import {_electron as electron} from '@playwright/test';
import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import assert from 'node:assert/strict';
const root=await fs.mkdtemp(path.join(os.tmpdir(),'readable-native-')),project=path.join(root,'project');
await fs.mkdir(project);const original=path.join(root,'中文原名.txt');await fs.writeFile(original,'native original');
const env={...process.env,QUICK_UI_USER_DATA:path.join(root,'app')};delete env.ELECTRON_RUN_AS_NODE;
const executable=process.env.QUICK_TEST_EXE||path.resolve('.local/0.5.1-desktop-build/win-unpacked/快速找界面.exe');
const app=await electron.launch({executablePath:executable,env,timeout:120000});
try{
  const page=await app.firstWindow();await page.waitForFunction(()=>!!window.quickUI);
  await app.evaluate(({dialog},project)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[project]});},project);
  await page.evaluate(()=>window.quickUI.createLibrary({name:'原名目录测试'}));
  await page.evaluate(()=>window.quickUI.catalogSave({payload:{id:'folder1',kind:'folder',name:'工程文件',folderId:''},parents:[]}));
  await app.evaluate(({dialog},original)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[original]});},original);
  await page.evaluate(()=>window.quickUI.catalogImport({folderId:'folder1'}));
  assert.equal(await fs.readFile(path.join(project,'素材/工程文件/中文原名.txt'),'utf8'),'native original');
  await fs.mkdir('artifacts/0.5.1',{recursive:true});
  const result={executable,root,nativeOriginalFile:true,dialogResultMocked:true};
  await fs.writeFile('artifacts/0.5.1/native-result.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
