import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fork} from 'node:child_process';
async function host(dir,t) {
  const child=fork('tests/shared-host.cjs',[dir],{silent:true}),pending=new Map();let seq=0;
  await new Promise((resolve,reject)=>{
    child.on('message',m=>{if(m.ready)resolve();else{const p=pending.get(m.id);pending.delete(m.id);m.error?p?.reject(Error(m.error)):p?.resolve(m.result);}});
    child.on('error',reject);child.on('exit',code=>{if(code)reject(Error('host exit '+code));});
  });
  const call=(request,op='request')=>new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});child.send({id,request,op});});
  t.after(async()=>{if(child.connected)await call({},'close');});
  return call;
}
test('真实双服务进程：共享目录原名上传、目录重命名、跨路径同步和回收站恢复',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'quick-readable-hosts-')),nas=path.join(root,'nas');
  const a=await host(path.join(root,'a'),t),b=await host(path.join(root,'b'),t);
  const created=await a({method:'POST',url:'/api/storage/create',payload:{path:nas,name:'可浏览共享项目'}});
  assert.equal(created.status,200,JSON.stringify(created));
  const base='/api/projects/'+created.body.id;
  const alias=path.join(root,'mapped-drive');await fs.symlink(nas,alias,'junction');
  assert.equal((await b({method:'POST',url:'/api/storage/open',payload:{path:alias}})).status,200);
  const folder={id:'real-folder',kind:'folder',name:'界面文件',folderId:''};
  const first=await a({method:'POST',url:base+'/rpc/catalogSave',payload:{payload:folder,parents:[]}});
  assert.equal(first.status,200,JSON.stringify(first));
  const boundary='readable-test-boundary';
  const upload=await a({method:'POST',url:base+'/upload?folder=real-folder',headers:{'content-type':'multipart/form-data; boundary='+boundary},payload:`--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="original design.txt"\r\nContent-Type: text/plain\r\n\r\noriginal contents\r\n--${boundary}--\r\n`});
  assert.equal(upload.status,200,JSON.stringify(upload));
  const asset=upload.body.assets[0];
  const sync=async client=>{
    // A competing process can be holding the lock. Let its completed snapshot converge.
    for(let i=0;i<20;i++){
      const r=await client({method:'POST',url:base+'/storage/readable',payload:{}});
      if(r.body.phase==='素材目录已同步'&&!r.body.error)return r;
      await new Promise(r=>setTimeout(r,100));
    }
    assert.fail('readable view did not converge');
  };
  await sync(a);
  assert.equal(await fs.readFile(path.join(nas,'素材/界面文件/original design.txt'),'utf8'),'original contents');
  const renamed=await b({method:'POST',url:base+'/rpc/catalogSave',payload:{payload:{...folder,name:'UI工程'},parents:[first.body.id]}});
  assert.equal(renamed.status,200,JSON.stringify(renamed));
  await sync(b);
  assert.ok(await fs.stat(path.join(nas,'素材/UI工程/original design.txt')));
  assert.equal(await fs.stat(path.join(nas,'素材/界面文件')).catch(()=>null),null);
  const rows=(await a({url:base+'/catalog'})).body.records,current=rows.find(r=>r.recordId===asset.id);
  const removed=await a({method:'POST',url:base+'/rpc/catalogSave',payload:{payload:{...current.payload,deleted:true},parents:current.heads}});
  assert.equal(removed.status,200,JSON.stringify(removed));
  await sync(a);
  assert.equal(await fs.stat(path.join(nas,'素材/UI工程/original design.txt')).catch(()=>null),null);
  const restored=await b({method:'POST',url:base+'/rpc/catalogSave',payload:{payload:{...current.payload,deleted:false},parents:[removed.body.id]}});
  assert.equal(restored.status,200,JSON.stringify(restored));await sync(b);
  assert.equal(await fs.readFile(path.join(nas,'素材/UI工程/original design.txt'),'utf8'),'original contents');
  const raw=await fs.readFile(path.join(nas,'media',asset.file),'utf8');assert.equal(raw,'original contents');
});
