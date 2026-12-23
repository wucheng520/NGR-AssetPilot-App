import {execFile} from 'node:child_process';import {promisify} from 'node:util';import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
const run=promisify(execFile),temp=await fs.mkdtemp(path.join(os.tmpdir(),'qif-rtx-slim-'));
if(!/^[\x00-\x7f]*$/.test(temp))throw Error('An ASCII test runtime path is required');
const common=['-B','-I',path.resolve('tests/slim-rtx-worker.py'),'--model',path.resolve('.local/rtx-model'),'--fixtures',path.resolve('demo'),'--cache',temp];
for(const [name,folder] of [['before','.local/rtx-worker'],['after','.local/rtx-worker-slim']]){
 const link=path.join(temp,name);await fs.symlink(path.resolve(folder),link,'junction');
 const args=[...common,'--report',path.resolve(`artifacts/0.6.2/runtime-${name}.json`)];if(name==='after')args.push('--baseline',path.resolve('artifacts/0.6.2/runtime-before.json'));
 const r=await run(path.join(link,'python.exe'),args,{windowsHide:true,timeout:300000,maxBuffer:1000000});console.log(r.stdout);
}
