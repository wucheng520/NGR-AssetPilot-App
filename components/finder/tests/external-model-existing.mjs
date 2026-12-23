import {_electron as electron} from '@playwright/test';
import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import assert from 'node:assert/strict';
const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'qif-existing-model-'));
const modelPath=path.resolve('release/0.6.0/快速找界面-0.6.0-RTX桌面版/resources/bundled-model');
const exe=path.resolve('release/0.6.1/快速找界面-0.6.1-独立模型版/快速找界面.exe');
await fs.writeFile(path.join(tmp,'settings.json'),JSON.stringify({modelPath}));
const env={...process.env,QUICK_UI_USER_DATA:tmp};delete env.ELECTRON_RUN_AS_NODE;delete env.QUICK_UI_MODEL_PATH;delete env.QUICK_UI_LIBRARY_PATH;
const app=await electron.launch({executablePath:exe,env,timeout:120000});
try {
 const page=await app.firstWindow();await page.locator('.seek-search').waitFor({timeout:60000});
 let boot;for(let i=0;i<90;i++){boot=await page.evaluate(()=>window.quickUI.boot());if(boot.library.ai.ready)break;await new Promise(r=>setTimeout(r,1000));}
 assert.equal(boot.library.ai.ready,true,JSON.stringify(boot.library.ai));assert.equal(boot.settings.modelPath,modelPath);
 assert.equal((await page.evaluate(()=>window.quickUI.models({}))).phase,'idle');
 const connectivity=await app.evaluate(async({net})=>{try{const r=await net.fetch('https://github.com/907609732/lingtu-interface-finder-releases/releases/download/v0.5.5/README.md',{signal:AbortSignal.timeout(20000)});return {status:r.status,bytes:(await r.arrayBuffer()).byteLength};}catch(e){return {error:e.message};}});
 const result={exe,preservedConfiguredPath:true,noDuplicateInstall:true,ready:true,githubConnectivity:connectivity};await fs.writeFile('artifacts/0.6.1/existing-model.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
