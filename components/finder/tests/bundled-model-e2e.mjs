import {spawn} from 'node:child_process';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import assert from 'node:assert/strict';
const version=JSON.parse(await fs.readFile('package.json','utf8')).version;
const root=path.resolve(`release/${version}/团队便携版`),data=await fs.mkdtemp(path.join(os.tmpdir(),'qif-builtin-fresh-')),port=5687,base=`http://127.0.0.1:${port}`;
const child=spawn(path.join(root,'服务端/bin/node.exe'),[path.join(root,'服务端/server/start.cjs')],{cwd:path.join(root,'服务端'),env:{...process.env,QUICK_TEAM_PORT:String(port),QUICK_TEAM_HOST:'127.0.0.1',QUICK_TEAM_DATA:data,QUICK_UI_MODEL_PATH:''},windowsHide:true,stdio:['ignore','pipe','pipe']});let log='';child.stderr.on('data',b=>log+=b);child.stdout.on('data',b=>log+=b);
try{
  let health;for(let n=0;n<90;n++){try{health=await(await fetch(base+'/health')).json();break}catch{}await new Promise(r=>setTimeout(r,500));}assert.equal(health?.version,version,log);
  const session=await fetch(base+'/api/session'),cookie=session.headers.getSetCookie().map(s=>s.split(';')[0]).join('; ');let model;
  for(let n=0;n<150;n++){model=await(await fetch(base+'/api/models',{headers:{cookie}})).json();if(model.ready)break;if(n%10===0)console.log(model.phase);await new Promise(r=>setTimeout(r,1000));}
  assert.equal(model?.ready,true,JSON.stringify(model)+' '+log);assert.equal(model.path,path.join(root,'桌面端/resources/bundled-model'));
  const evidence={version,freshData:true,manualModelConfiguration:false,modelReady:model.ready,path:model.path,device:model.device};await fs.mkdir(`artifacts/${version}`,{recursive:true});await fs.writeFile(`artifacts/${version}/bundled-model-fresh.json`,JSON.stringify(evidence,null,2));console.log(JSON.stringify(evidence));
}finally{await fs.writeFile(path.join(data,'stop.request'),String(child.pid));await new Promise(resolve=>{child.once('exit',resolve);setTimeout(()=>{child.kill();resolve()},15000).unref();});}
