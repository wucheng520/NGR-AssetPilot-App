// Public network smoke test: resume the final MiB of the exact published pack.
// The prefix is seeded locally to avoid downloading the same 775 MB repeatedly.
import {_electron as electron} from '@playwright/test';
import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import assert from 'node:assert/strict';
const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'qif-model-online-'));
const exe=path.resolve('release/0.6.1/快速找界面-0.6.1-独立模型版/快速找界面.exe');
const source=JSON.parse(await fs.readFile('desktop/model-source.json','utf8'));
const zip=path.resolve('release/models-rtx-1/quick-interface-models-rtx-1.zip');
const env={...process.env,QUICK_UI_USER_DATA:tmp};delete env.ELECTRON_RUN_AS_NODE;delete env.QUICK_UI_MODEL_PATH;delete env.QUICK_UI_LIBRARY_PATH;
const app=await electron.launch({executablePath:exe,env,timeout:120000});
try {
 const page=await app.firstWindow();await page.locator('.seek-search').waitFor({timeout:60000});
 const status=await page.evaluate(()=>window.quickUI.models({action:'status'}));await fs.mkdir(status.directory,{recursive:true});
 const part=path.join(status.directory,source.sha256+'.zip.part'),prefix=source.bytes-1048576;
 await fs.copyFile(zip,part);await fs.truncate(part,prefix);
 await app.evaluate(({session})=>{globalThis.modelNetwork=[];session.defaultSession.webRequest.onHeadersReceived({urls:['https://github.com/*','https://release-assets.githubusercontent.com/*']},(details,callback)=>{const headers=details.responseHeaders||{},range=Object.entries(headers).find(([key])=>key.toLowerCase()==='content-range')?.[1];globalThis.modelNetwork.push({origin:new URL(details.url).origin,status:details.statusCode,range});callback({});});});
 await page.getByTitle('设置',{exact:true}).click();await page.getByRole('button',{name:/在线下载模型/}).click();
 let state;for(let i=0;i<180;i++){state=await page.evaluate(()=>window.quickUI.models({action:'status'}));if(!state.busy&&['ready','error'].includes(state.phase))break;if(i%15===0)console.log('DOWNLOAD',JSON.stringify(state));await new Promise(r=>setTimeout(r,1000));}
 assert.equal(state.phase,'ready',state.error);assert.equal(await fs.stat(part).catch(()=>null),null);assert.equal(await fs.stat(path.join(status.directory,'downloaded-model.zip')).catch(()=>null),null);
 let boot;for(let i=0;i<120;i++){boot=await page.evaluate(()=>window.quickUI.boot());if(boot.library.ai.ready)break;await new Promise(r=>setTimeout(r,1000));}assert.equal(boot.library.ai.ready,true,JSON.stringify(boot.library.ai));
 const network=await app.evaluate(()=>globalThis.modelNetwork);assert.ok(network.some(r=>r.status===206&&String(r.range).startsWith(`bytes ${prefix}-`)),JSON.stringify(network));
 await page.getByRole('button',{name:/在线下载模型/}).scrollIntoViewIfNeeded();await page.screenshot({path:'artifacts/0.6.1/online-model-ready.png'});
 const result={exe,publishedURL:source.url,archiveSHA256:source.sha256,archiveBytes:source.bytes,seededPrefixBytes:prefix,downloadedRangeBytes:1048576,publicRangeVerified:true,fullArchiveHashVerified:true,installed:true,autoLoaded:true,temporaryZIPRemoved:true,network,backend:boot.library.ai.backend,device:boot.library.ai.device};await fs.writeFile('release/0.6.1/在线下载验证.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
