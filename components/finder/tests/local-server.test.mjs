import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import http from 'node:http';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{health,ensure,locate}=require('../desktop/local-server.cjs');
async function server(t,handler){const s=http.createServer(handler);await new Promise(r=>s.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>s.close(r)));return s.address().port;}
test('只复用正确版本的本机服务，拒绝旧服务和其他软件占用端口',async t=>{
 const port=await server(t,(req,res)=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify({application:'quick-interface-team',version:'0.5.6'}));});
 assert.equal((await health('http://127.0.0.1:'+port,'0.5.6')).version,'0.5.6');
 await assert.rejects(health('http://127.0.0.1:'+port,'0.5.7'),/0.5.6.*0.5.7/);
 const other=await server(t,(req,res)=>res.end('other app'));await assert.rejects(health('http://127.0.0.1:'+other,'0.5.6'),/其他程序/);
});
test('找不到配套文件时明确拒绝，已保存工作区丢失时不创建空库',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'qif-start-'));
 await assert.rejects(locate({executable:path.join(root,'app.exe'),sourceRoot:root,packaged:true}),/完整便携版/);
 const s=http.createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const port=s.address().port;await new Promise(r=>s.close(r));
 const dataPath=path.join(root,'missing');await assert.rejects(ensure({location:{serverRoot:root},port,dataPath,expectedVersion:'0.5.6',logRoot:root}),/已保存的本机工作区/);
 assert.equal(await fs.stat(dataPath).catch(()=>null),null);
});
