import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import {fork} from 'node:child_process';
test('共享领取：两个进程只允许一个发布，强制退出后可接手（缩短测试租约）',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'nas-lease-')),target=path.join(root,'image-task');
  const child=(delay)=>{const c=fork('tests/lease-worker.cjs',[target,String(delay)],{silent:true});const messages=[];const done=new Promise((res,rej)=>{c.on('message',m=>messages.push(m));c.on('exit',()=>res(messages));c.on('error',rej);});return {c,messages,done};};
  const a=child(30000);for(let i=0;i<100&&!a.messages.length;i++)await new Promise(r=>setTimeout(r,50));assert.equal(a.messages[0].claimed,true);
  const b=child(1);assert.equal((await b.done)[0].error,'ELOCKED');
  a.c.kill('SIGKILL');await a.done;
  await new Promise(r=>setTimeout(r,5600));
  const recovered=child(1);const m=await recovered.done;assert.equal(m[0].claimed,true);assert.equal(m[1].done,true);
  assert.equal(await fs.readFile(target+'.results','utf8'),'published\n');
});
