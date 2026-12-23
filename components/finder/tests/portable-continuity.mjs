import { _electron as electron, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const root=path.resolve('.');
await fs.mkdir(path.join(root,'.local'),{recursive:true});
const testRoot=await fs.mkdtemp(path.join(root,'.local','portable-continuity-'));
const source=path.join(root,'release','win-unpacked');
const copied=path.join(testRoot,'程序原位置');
const relocated=path.join(testRoot,'程序移动后 有空格');
// Same-volume hard links avoid duplicating the 8 GB read-only CUDA runtime.
// Executable, DLL and Python resource lookup all use the new directory.
async function copyLinks(from,to){
  await fs.mkdir(to,{recursive:true});
  for(const entry of await fs.readdir(from,{withFileTypes:true})){
    const a=path.join(from,entry.name),b=path.join(to,entry.name);
    if(entry.isDirectory())await copyLinks(a,b);
    else if(entry.isFile())await fs.link(a,b);
  }
}
await copyLinks(source,copied);
for(const target of [copied,relocated]){
  const relative=path.relative(await fs.realpath(testRoot),path.resolve(target));
  if(relative.startsWith('..')||path.isAbsolute(relative))throw new Error('Scoped test directory required');
}
await fs.rename(copied,relocated);
const lib=path.join(testRoot,'独立资料库');
await fs.cp(path.join(root,'demo','library'),lib,{recursive:true});
const manifest=JSON.parse(await fs.readFile(path.join(lib,'library.json'),'utf8'));
manifest.id=crypto.randomUUID();
await fs.writeFile(path.join(lib,'library.json'),JSON.stringify(manifest));
async function digestTree(dir){
  const rows=[];
  async function walk(p){
    for(const item of await fs.readdir(p,{withFileTypes:true})){
      const full=path.join(p,item.name);
      if(item.isDirectory())await walk(full);
      else rows.push([path.relative(dir,full),crypto.createHash('sha256').update(await fs.readFile(full)).digest('hex')]);
    }
  }
  await walk(dir);return JSON.stringify(rows.sort((a,b)=>a[0].localeCompare(b[0])));
}
const before=await digestTree(lib);
const env={...process.env,QUICK_UI_USER_DATA:path.join(testRoot,'settings'),QUICK_UI_LIBRARY_PATH:lib,QUICK_UI_MODEL_PATH:path.join(root,'models')};
delete env.ELECTRON_RUN_AS_NODE;
const report={checks:[],success:false,relocation:'All package files hard-linked into an isolated same-volume directory, then directory renamed. No product files modified.'};
let app;
try{
  const start=performance.now();
  app=await electron.launch({executablePath:path.join(relocated,'快速找界面.exe'),args:[],env,timeout:120000});
  const w=await app.firstWindow();
  await expect.poll(async()=>w.evaluate(async()=>{const x=await window.quickUI.list();return x.ai.ready&&x.ai.done===60}),{timeout:300000,intervals:[1000,2000]}).toBe(true);
  report.firstLaunchAndIndexSeconds=(performance.now()-start)/1000;
  report.checks.push('Relocated portable EXE loaded bundled runtime and indexed 60 originals');
  await app.evaluate(({dialog})=>{dialog.showMessageBox=async()=>({response:1,checkboxChecked:false})});
  const rebuild=performance.now();
  await w.evaluate(()=>window.quickUI.rebuildIndex());
  await expect.poll(async()=>w.evaluate(async()=>{const x=await window.quickUI.list();return x.ai.ready&&x.ai.done===60}),{timeout:300000,intervals:[1000,2000]}).toBe(true);
  report.rebuildIncludingModelLoadSeconds=(performance.now()-rebuild)/1000;
  report.checks.push('Rebuilt index through the actual app IPC and loaded all 60 images again');
  await w.locator('input[type=file]').setInputFiles(path.join(root,'demo','queries','00-gameplay.jpg'));
  await w.getByRole('button',{name:'搜索整张图片',exact:true}).click();
  await expect(w.locator('.card').first()).toContainText('图片相似候选',{timeout:30000});
  await expect(w.locator('.card h3').first()).toHaveText('背包系统');
  report.checks.push('Image search still returns the correct system after cache rebuild');
  if(before!==await digestTree(lib))throw new Error('Original library changed during rebuild');
  report.checks.push('All original library files and revision history are byte-for-byte unchanged');
  report.success=true;
}catch(e){report.error=e.stack}
finally{
  if(app){await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{})}
  await fs.writeFile(path.join(root,'artifacts','portable-continuity.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify(report,null,2));
}
if(!report.success)process.exitCode=1;
