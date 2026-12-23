import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import crypto from 'node:crypto';import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
const {Updater}=createRequire(import.meta.url)('../desktop/updater.cjs');
test('isolated Windows update preserves user files and rejects protected paths',async()=>{
 const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'quick-install-')),target=path.join(tmp,'程序目录'),pack=path.join(tmp,'更新包');await fs.mkdir(path.join(target,'服务端/server'),{recursive:true});await fs.mkdir(path.join(target,'服务端/server-data'),{recursive:true});await fs.mkdir(path.join(pack,'payload/服务端'),{recursive:true});
 await fs.writeFile(path.join(target,'服务端/server/start.cjs'),'// isolated fixture');await fs.writeFile(path.join(target,'服务端/package.json'),JSON.stringify({version:'0.5.3'}));await fs.writeFile(path.join(target,'服务端/server-data/keep.txt'),'用户原始资料');const bytes=Buffer.from(JSON.stringify({version:'0.5.4'}));await fs.writeFile(path.join(pack,'payload/服务端/package.json'),bytes);const manifest={version:'0.5.4',files:[{path:'服务端/package.json',sha256:crypto.createHash('sha256').update(bytes).digest('hex')}]};await fs.writeFile(path.join(pack,'manifest.json'),JSON.stringify(manifest));
 const env={...process.env};delete env.PSModulePath;const args=['-NoProfile','-ExecutionPolicy','Bypass','-File',path.resolve('scripts/apply_readable_update.ps1'),'-Target',target,'-PackageRoot',pack,'-NoStart'];execFileSync('powershell.exe',args,{windowsHide:true,env});assert.equal(JSON.parse(await fs.readFile(path.join(target,'服务端/package.json'))).version,'0.5.4');assert.equal(await fs.readFile(path.join(target,'服务端/server-data/keep.txt'),'utf8'),'用户原始资料');assert.equal((await fs.readdir(path.join(target,'升级备份'))).length,1);
 manifest.files[0].path='服务端/server-data/keep.txt';await fs.writeFile(path.join(pack,'manifest.json'),JSON.stringify(manifest));assert.throws(()=>execFileSync('powershell.exe',args,{windowsHide:true,stdio:'pipe',env}));assert.equal(await fs.readFile(path.join(target,'服务端/server-data/keep.txt'),'utf8'),'用户原始资料');
 await fs.writeFile(path.join(pack,'manifest.json'),JSON.stringify({...manifest,files:[{path:'服务端/package.json',sha256:crypto.createHash('sha256').update(bytes).digest('hex')}]}));await fs.writeFile(path.join(target,'启动团队服务器.ps1'),'param([switch]$NoOpen)\nWrite-Output "fixture restarted"');
 const updater=new Updater({root:target,cache:path.join(tmp,'updater-cache'),current:'0.5.3',script:path.resolve('desktop/apply-update.ps1')});await updater.ready;updater.staged=pack;updater.state.phase='ready';updater.state.release={version:'0.5.4'};await updater.install();let result;for(let i=0;i<40;i++){result=(await updater.status()).lastInstall;if(result)break;await new Promise(r=>setTimeout(r,500));}assert.equal(result?.ok,true,JSON.stringify(result));assert.equal(result.version,'0.5.4');
});


test('desktop installer requests returning to the executable',async()=>{
 const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'quick-desktop-restart-')),target=path.join(tmp,'program'),cache=path.join(tmp,'cache'),script=path.join(tmp,'trusted.ps1');
 await fs.mkdir(path.join(target,'服务端/server'),{recursive:true});await fs.writeFile(path.join(target,'服务端/server/start.cjs'),'// fixture');
 await fs.writeFile(script,"param($Target,$PackageRoot,[switch]$RestartDesktop)\nif (-not $RestartDesktop) { throw 'Desktop restart was not requested' }; Set-Content -LiteralPath (Join-Path $PSScriptRoot 'restart-requested.txt') -Value 'yes'");
 const updater=new Updater({root:target,cache,current:'0.5.5',script,restartDesktop:true});await updater.ready;updater.staged=tmp;updater.state.phase='ready';updater.state.release={version:'0.5.6'};await updater.install();
 let result;for(let n=0;n<40;n++){result=(await updater.status()).lastInstall;if(result)break;await new Promise(r=>setTimeout(r,500));}
 assert.equal(result?.ok,true,JSON.stringify(result));assert.equal((await fs.readFile(path.join(cache,'restart-requested.txt'),'utf8')).trim(),'yes');
});
