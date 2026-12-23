import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {createWriteStream} from 'node:fs';
import {ZipArchive} from 'archiver';
const require=createRequire(import.meta.url);
const {ModelManager,validate,RUNTIME}=require('../desktop/model-manager.cjs');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
async function fixture(t) {
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'qif-model-manager-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const source=path.join(root,'source');await fs.mkdir(path.join(source,'chinese-clip'),{recursive:true});
 const helpers=['chinese-clip/vocab.txt','chinese-clip/preprocessor_config.json','dino-preprocessor.json','Chinese-CLIP-LICENSE.txt','DINOv2-LICENSE.txt'];
 for(const file of helpers)await fs.writeFile(path.join(source,file),'fixture');
 const engines=[];for(const name of ['clip-image','clip-text','dino-image']){const bytes=Buffer.from('test fixture '+name);await fs.writeFile(path.join(source,name+'.trt'),bytes);engines.push({name,file:name+'.trt',size:bytes.length,sha256:hash(bytes)});}
 const manifest={format:1,id:'fixture-rtx',runtimeVersion:RUNTIME,backend:'tensorrt-rtx',precision:'fp32',preprocess:'qif-exif-rgb-clip224-dino224-v1',textLength:52,engines,models:[{name:'rtx',files:engines.map(e=>({path:e.file,...e}))}]};await fs.writeFile(path.join(source,'manifest.json'),JSON.stringify(manifest));
 let selected='old-model';const manager=new ModelManager({root:path.join(root,'installed'),onInstalled:async dir=>{selected=dir;}});
 return {root,source,manifest,manager,selected:()=>selected};
}
async function zip(folder,out,extra) {
 const archive=new ZipArchive({zlib:{level:1}}),stream=createWriteStream(out);
 const done=new Promise((res,rej)=>{stream.on('close',res);stream.on('error',rej);archive.on('error',rej);});
 archive.pipe(stream);archive.directory(folder,false);if(extra)archive.append('bad',{name:extra});await archive.finalize();await done;return fs.readFile(out);
}
test('valid import is copied, activated atomically, identical manifest retained',async t=>{
 const f=await fixture(t);const original=await fs.readFile(path.join(f.source,'manifest.json'));
 assert.equal(f.manager.import(f.source).busy,true);assert.equal(f.selected(),'old-model');
 assert.throws(()=>f.manager.import(f.source),/已有模型任务/);await f.manager.work;
 assert.equal(f.manager.state.phase,'ready');assert.notEqual(f.selected(),f.source);assert.deepEqual(await fs.readFile(path.join(f.selected(),'manifest.json')),original);
 const selected=f.selected();f.manager.import(f.source);await f.manager.work;assert.equal(f.selected(),selected);
 await fs.writeFile(path.join(selected,'clip-image.trt'),'damaged');f.manager.import(f.source);await f.manager.work;assert.equal(f.manager.state.phase,'ready');await validate(selected);
 assert.ok((await fs.readdir(f.manager.root)).some(n=>n.includes('.damaged-')));
});
test('incomplete / incompatible / corrupt / path injection packs retain original',async t=>{
 for(const kind of ['incomplete','version','corrupt','path','backend','extra'])await t.test(kind,async t=>{
  const f=await fixture(t);
  if(kind==='incomplete')await fs.unlink(path.join(f.source,'chinese-clip/vocab.txt'));
  if(kind==='corrupt')await fs.writeFile(path.join(f.source,'clip-image.trt'),'corrupted');
  if(kind==='version')f.manifest.runtimeVersion='999';
  if(kind==='backend')f.manifest.backend='pytorch';
  if(kind==='path')f.manifest.engines[0].file='../escape.trt';
  if(kind==='extra')await fs.writeFile(path.join(f.source,'script.exe'),'bad');
  await fs.writeFile(path.join(f.source,'manifest.json'),JSON.stringify(f.manifest));
  f.manager.import(f.source);await f.manager.work;assert.equal(f.manager.state.phase,'error');assert.equal(f.selected(),'old-model');assert.ok(f.manager.state.error);assert.equal((await fs.readdir(f.manager.root)).length,0);
 });
});
test('ZIP import, cancellation, invalid ZIP and unsafe archive retain original',async t=>{
 const f=await fixture(t),file=path.join(f.root,'pack.zip');await zip(f.source,file);
 f.manager.import(file,true);f.manager.cancel();await f.manager.work;assert.equal(f.manager.state.phase,'cancelled');assert.equal(f.selected(),'old-model');
 f.manager.import(file,true);await f.manager.work;assert.equal(f.manager.state.phase,'ready');
 const selected=f.selected();await fs.writeFile(file,'not a zip');f.manager.import(file,true);await f.manager.work;assert.equal(f.manager.state.phase,'error');assert.equal(f.selected(),selected);
 await zip(f.source,file,'outside.exe');f.manager.import(file,true);await f.manager.work;assert.equal(f.manager.state.phase,'error');assert.equal(f.selected(),selected);
});
test('download, range resume, 200 restart, checksum failure, retry and URL restriction',async t=>{
 const f=await fixture(t),bytes=await zip(f.source,path.join(f.root,'pack.zip'));
 const source={repository:'example/models',url:'https://github.com/example/models/releases/download/rtx/models.zip',bytes:bytes.length,sha256:hash(bytes)};
 for(const mode of ['normal','resume','restart','bad-hash','bad-range','disconnect'])await t.test(mode,async t=>{
  const root=path.join(f.root,mode);await fs.mkdir(root);let selected='old';let range;
  const manager=new ModelManager({root,source,onInstalled:async p=>{selected=p;},fetcher:async(url,options)=>{
   range=options.headers.Range;
   if(mode==='disconnect')throw Error('network disconnected');
   if(mode==='bad-hash')return new Response(Buffer.alloc(bytes.length));
   if(mode==='resume')return new Response(bytes.subarray(123),{status:206,headers:{'Content-Range':`bytes 123-${bytes.length-1}/${bytes.length}`}});
   if(mode==='bad-range')return new Response(bytes.subarray(123),{status:206,headers:{'Content-Range':`bytes 0-${bytes.length-1}/${bytes.length}`}});
   return new Response(bytes);
  }});
  if(['resume','restart','bad-range','disconnect'].includes(mode))await fs.writeFile(path.join(root,source.sha256+'.zip.part'),bytes.subarray(0,123));
  manager.download();await manager.work;
  if(['bad-hash','bad-range','disconnect'].includes(mode)){assert.equal(manager.state.phase,'error');assert.equal(selected,'old');if(mode==='bad-hash')assert.equal(await fs.stat(path.join(root,source.sha256+'.zip.part')).catch(()=>null),null);}
  else {assert.equal(manager.state.phase,'ready',manager.state.error);await validate(selected);assert.equal(await fs.stat(path.join(root,source.sha256+'.zip.part')).catch(()=>null),null);}
  if(['resume','restart'].includes(mode))assert.equal(range,'bytes=123-');
 });
 assert.throws(()=>new ModelManager({root:f.root,source:{...source,url:'http://evil/pack.zip'}}).download(),/下载地址/);
});
test('interrupted download keeps partial bytes and resumes on next manager instance',async t=>{
 const f=await fixture(t),bytes=await zip(f.source,path.join(f.root,'resume.zip')),root=path.join(f.root,'download-cache');
 const source={repository:'example/models',url:'https://github.com/example/models/releases/download/rtx/models.zip',bytes:bytes.length,sha256:hash(bytes)};
 let selected='old';
 const first=new ModelManager({root,source,onInstalled:async p=>{selected=p;},fetcher:async()=>new Response(new ReadableStream({start(controller){controller.enqueue(bytes.subarray(0,123));setTimeout(()=>controller.error(Error('connection reset')),30);}}))});
 first.download();await first.work;assert.equal(first.state.phase,'error');assert.equal(selected,'old');assert.equal((await fs.stat(path.join(root,source.sha256+'.zip.part'))).size,123);
 const second=new ModelManager({root,source,onInstalled:async p=>{selected=p;},fetcher:async(url,options)=>{assert.equal(options.headers.Range,'bytes=123-');return new Response(bytes.subarray(123),{status:206,headers:{'Content-Range':`bytes 123-${bytes.length-1}/${bytes.length}`}});}});
 second.download();await second.work;assert.equal(second.state.phase,'ready',second.state.error);await validate(selected);
});

test('uninstall removes a managed copy, preserves the import source and rolls back a failed deactivation', async t => {
  const f = await fixture(t);
  f.manager.import(f.source);
  await f.manager.work;
  const installed = f.selected();
  await assert.rejects(f.manager.uninstall(f.source, async () => assert.fail('must not deactivate external models')), /不是.*安装/);
  await assert.rejects(f.manager.uninstall(installed, async () => { throw Error('save failed'); }), /save failed/);
  await validate(installed);
  await f.manager.uninstall(installed, async () => {});
  await assert.rejects(fs.stat(installed), { code: 'ENOENT' });
  await validate(f.source);
  assert.equal(f.manager.status().busy, false);
});
