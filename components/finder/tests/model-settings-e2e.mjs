import {chromium,expect} from '@playwright/test';
import {createRequire} from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
const require=createRequire(import.meta.url);
const {createApp}=require('../server/app.cjs');
const bytes=Buffer.from('verified browser download fixture');
const manifest={format:1,id:'ui-download-test',models:[{name:'test',repository:'test/model',revision:'fixed',files:[{path:'test/config.json',size:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')}]}]};
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'model-settings-'));
let fail=true;
const app=await createApp({dataDir:dir,localQuickStart:true,modelDownload:{root:path.join(dir,'models'),manifest,downloadFile:async(url,file)=>{
 await new Promise(r=>setTimeout(r,500));
 if(fail)throw Error('测试网络中断');
 await fs.writeFile(file,bytes);
}}});
let browser;
try {
 await app.listen({host:'127.0.0.1',port:0});
 browser=await chromium.launch({channel:'chrome',headless:true});
 const page=await browser.newPage({viewport:{width:1280,height:800}});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(`http://127.0.0.1:${app.server.address().port}`);
 await page.locator('.seek-search').waitFor();
 const png=await require('sharp')({create:{width:16,height:16,channels:3,background:'#123456'}}).png().toBuffer();
 const dt=await page.evaluateHandle(bytes=>{const d=new DataTransfer();d.items.add(new File([new Uint8Array(bytes)],'query.png',{type:'image/png'}));return d},[...png]);
 await page.locator('.seek-search').dispatchEvent('drop',{dataTransfer:dt});
 await page.getByRole('button',{name:'前往配置模型 →',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'团队管理'});
 await expect(dialog.getByRole('button',{name:'模型',exact:true})).toHaveClass('active');
 await dialog.getByRole('button',{name:'在线下载模型',exact:true}).click();
 await expect(dialog.getByText('测试网络中断',{exact:true})).toBeVisible({timeout:10000});
 fail=false;
 await dialog.getByLabel('下载来源').selectOption('official');
 await dialog.getByRole('button',{name:'重试下载',exact:true}).click();
 await dialog.getByRole('button',{name:'关闭',exact:true}).click();
 await page.getByRole('button',{name:'前往配置模型 →',exact:true}).click();
 await expect(dialog.getByText('下载并校验完成',{exact:true})).toBeVisible({timeout:10000});
 await expect(dialog.getByLabel('模型包目录（服务器电脑）')).toHaveValue(app.services.modelDownload.target);
 await expect(dialog.getByRole('button',{name:'加载模型并建立索引',exact:true})).toBeEnabled();
 await expect(dialog.getByLabel('模型下载进度')).toHaveAttribute('value',String(bytes.length));
 if(errors.length)throw Error(errors.join('\n'));
 console.log(JSON.stringify({guideTargetsModels:true,errorAndRetry:true,closeContinues:true,completedPathFilled:true,loadIndexEntry:true}));
}finally{
 await browser?.close();await app.close();await require('../server/paths.cjs').removeInside(os.tmpdir(),dir);
}
