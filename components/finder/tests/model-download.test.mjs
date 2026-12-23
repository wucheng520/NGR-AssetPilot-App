import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {ModelDownload}=require('../server/model-download.cjs');
const bytes=Buffer.from('a verified model file');
const manifest={format:1,id:'test-pack',models:[{name:'tiny',repository:'example/tiny',revision:'pinned',files:[{path:'tiny/weight.bin',size:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')}]}]};
async function fixture(t,extra={}) {
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'model-download-'));
 let installed='previous-model';
 const downloader=new ModelDownload({root,manifest,installed:async p=>{installed=p},...extra});
 t.after(async()=>{await downloader.close();await require('../server/paths.cjs').removeInside(os.tmpdir(),root)});
 return {root,downloader,installed:()=>installed};
}
test('模型下载：续传、校验、并发合并与已下载文件复用',async t=>{
 let calls=0;
 const f=await fixture(t,{downloadFile:async(url,file)=>{calls++;assert.match(url,/resolve\/pinned/);const partial=await fs.readFile(file);assert.deepEqual(partial,bytes.subarray(0,5));await fs.appendFile(file,bytes.subarray(5))}});
 const part=path.join(f.downloader.target,'tiny/weight.bin.part');await fs.mkdir(path.dirname(part),{recursive:true});await fs.writeFile(part,bytes.subarray(0,5));
 f.downloader.start('official');f.downloader.start('mirror');await f.downloader.task;
 assert.equal(calls,1);assert.equal(f.downloader.state.status,'complete');assert.equal(f.installed(),f.downloader.target);
 assert.deepEqual(JSON.parse(await fs.readFile(path.join(f.downloader.target,'manifest.json'),'utf8')),manifest);
 f.downloader.start();await f.downloader.task;assert.equal(calls,1);
});
test('模型下载：损坏文件不启用，重试成功后才切换目录',async t=>{
 let bad=true;
 const f=await fixture(t,{downloadFile:async(url,file)=>fs.writeFile(file,bad?'bad':bytes)});
 f.downloader.start();await f.downloader.task;
 assert.equal(f.downloader.state.status,'error');assert.equal(f.installed(),'previous-model');
 await assert.rejects(fs.access(path.join(f.downloader.target,'manifest.json')));
 bad=false;f.downloader.start();await f.downloader.task;assert.equal(f.downloader.state.status,'complete');
});
test('模型下载：取消保留部分文件，重启后继续',async t=>{
 const f=await fixture(t,{downloadFile:async(url,file)=>{await fs.writeFile(file,bytes.subarray(0,5));await new Promise(r=>setTimeout(r,100))}});
 f.downloader.start();await new Promise(r=>setTimeout(r,30));f.downloader.cancel();await f.downloader.task;
 assert.equal(f.downloader.state.status,'cancelled');assert.equal(f.installed(),'previous-model');
 const restart=new ModelDownload({root:f.root,manifest,installed:async()=>{},downloadFile:async(url,file)=>{assert.equal((await fs.stat(file)).size,5);await fs.appendFile(file,bytes.subarray(5))}});
 restart.start();await restart.task;assert.equal(restart.state.status,'complete');await restart.close();
});
test('模型下载接口：只有管理员可操作；拒绝任意下载源',async t=>{
 const {createApp}=require('../server/app.cjs');
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'model-auth-'));
 const app=await createApp({dataDir:dir,localQuickStart:true,modelDownload:{root:path.join(dir,'models'),manifest,downloadFile:async(url,file)=>fs.writeFile(file,bytes)}});
 t.after(async()=>{await app.close();await require('../server/paths.cjs').removeInside(os.tmpdir(),dir)});
 const res=await app.inject('/api/session');
 const headers={cookie:res.cookies.map(c=>`${c.name}=${encodeURIComponent(c.value)}`).join('; '),'x-csrf-token':res.json().csrf};
 assert.equal((await app.inject({method:'POST',url:'/api/models/download',headers,payload:{source:'http://localhost/private'}})).statusCode,400);
 assert.equal((await app.inject({method:'POST',url:'/api/models/download',headers,payload:{source:'mirror'}})).statusCode,200);
 await app.services.modelDownload.task;
 assert.equal(app.services.projects.modelPath(),app.services.modelDownload.target);
 app.services.store.db.prepare('UPDATE users SET admin=0 WHERE id=?').run(res.json().user.id);
 assert.equal((await app.inject({method:'POST',url:'/api/models/download',headers,payload:{source:'official'}})).statusCode,403);
 assert.equal((await app.inject({method:'POST',url:'/api/models/cancel-download',headers})).statusCode,403);
 assert.equal((await app.inject({url:'/api/models',headers})).json().download,undefined);
});
