import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import crypto from 'node:crypto';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {execFile} from 'node:child_process';import {promisify} from 'node:util';
const require=createRequire(import.meta.url),{AI}=require('../desktop/ai.cjs'),{GitFeatures}=require('../desktop/git-features.cjs');
const root=path.resolve('.'),temp=await fs.mkdtemp(path.join(os.tmpdir(),'qif-git-features-')),project=path.join(temp,'A'),clone=path.join(temp,'B'),model=path.resolve('.local/rtx-model'),python=path.resolve('.local/rtx-worker/python.exe'),manifest=JSON.parse(await fs.readFile(path.join(model,'manifest.json'),'utf8'));await fs.mkdir(project);
const image=path.resolve('demo/queries/00-crop.jpg'),hash=crypto.createHash('sha256').update(await fs.readFile(image)).digest('hex'),entries=[{hash,path:image}];
const run=promisify(execFile);const git=async(cwd,...args)=>run('git',['-c','user.name=Fixture','-c','user.email=fixture@example.invalid',...args],{cwd,windowsHide:true});
let a,b;
try{
 a=new AI({packaged:false,root,resources:root,python});await a.load(model,path.join(temp,'cacheA'));await a.call('index',{entries});
 for(let i=0;i<120;i++){if((await a.call('index_status',{hashes:[hash]})).done===1)break;await new Promise(r=>setTimeout(r,250));}
 const share=new GitFeatures(project,path.join(temp,'cacheA'),a,manifest);const published=await share.sync(entries);assert.equal(published.sharedFeatures,1);const before=await a.call('status');assert.equal(before.assetEncodes,1);a.close();a=null;
 await git(project,'init');await git(project,'add','.');await git(project,'commit','-m','recognized image features');await git(temp,'clone',project,clone);
 b=new AI({packaged:false,root,resources:root,python});await b.load(model,path.join(temp,'cacheB'));
 const incoming=new GitFeatures(clone,path.join(temp,'cacheB'),b,manifest);await incoming.sync(entries);await b.call('index',{entries});
 for(let i=0;i<30;i++){if((await b.call('index_status',{hashes:[hash]})).done===1)break;await new Promise(r=>setTimeout(r,100));}
 const after=await b.call('status');assert.equal(after.assetEncodes,0);assert.equal(after.imported,1);
 const result={actualGitClone:true,publishedFeatures:1,assetEncodesA:before.assetEncodes,assetEncodesB:after.assetEncodes,importedB:after.imported,pythonWithoutTorch:true,fixtureOnly:true};await fs.writeFile('artifacts/0.6.0/git-feature-reuse.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}finally{a?.close();b?.close();}
