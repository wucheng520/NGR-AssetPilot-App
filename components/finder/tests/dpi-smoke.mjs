import {_electron as electron,expect} from '@playwright/test';
import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import crypto from 'node:crypto';
const root=path.resolve('.');const checks=[];
for(const scale of [1.25,1.5]){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'quick-dpi-'));const lib=path.join(dir,'library');await fs.cp('demo/library',lib,{recursive:true});const m=JSON.parse(await fs.readFile(path.join(lib,'library.json'),'utf8'));m.id=crypto.randomUUID();await fs.writeFile(path.join(lib,'library.json'),JSON.stringify(m));
 const env={...process.env,QUICK_UI_USER_DATA:path.join(dir,'profile'),QUICK_UI_LIBRARY_PATH:lib,QUICK_UI_MODEL_PATH:''};delete env.ELECTRON_RUN_AS_NODE;
 const exe=process.env.QUICK_TEST_EXE;const flag=`--force-device-scale-factor=${scale}`;
 const app=await electron.launch({...exe?{executablePath:exe,args:[flag]}:{args:[root,flag]},env});
 try{
  const w=await app.firstWindow();await w.waitForSelector('.paste-zone');await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1080,720));
  const geometry=await w.evaluate(()=>({dpr:devicePixelRatio,width:innerWidth,height:innerHeight,overflow:document.documentElement.scrollWidth>innerWidth}));
  expect(geometry.dpr).toBeCloseTo(scale,2);expect(geometry.overflow).toBe(false);
  await expect(w.locator('.paste-zone')).toBeInViewport();await w.screenshot({path:`artifacts/0.2.0/dpi-${scale}.png`});
  await w.getByRole('button',{name:'系统资料库',exact:true}).click();await expect(w.locator('.card')).toHaveCount(30);await w.locator('.card').first().click();await expect(w.getByTitle('关闭详情')).toBeInViewport();await w.getByTitle('关闭详情').click();
  await w.getByRole('button',{name:'新建系统',exact:true}).click();await expect(w.getByRole('button',{name:'保存资料',exact:true})).toBeInViewport();
  checks.push({scale,geometry,success:true});
 }finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{})}
}
const report={success:true,method:'Windows Electron per-process device scale factor, not a change to global Windows display settings',checks};
await fs.writeFile('artifacts/0.2.0/dpi-smoke.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
