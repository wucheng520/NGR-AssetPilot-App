import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),run=promisify(execFile);
const {Library,createLibrary}=require('../desktop/library.cjs');
const {Catalog}=require('../desktop/catalog.cjs');
const {readRevisions}=require('../desktop/revision-cache.cjs');
test('real Git clone opens a catalog-only project without empty revisions or assets directories',async t=>{
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'qif-git-empty-'));let library;
  t.after(async()=>{library?.close();await fs.rm(temp,{recursive:true,force:true,maxRetries:3,retryDelay:100});});
  const source=path.join(temp,'source'),clone=path.join(temp,'clone');await createLibrary(source,'Catalog only');
  const catalog=new Catalog(source);await catalog.scan();await catalog.save({id:'folder-only',kind:'folder',name:'工程文件夹',folderId:'',engines:['UI_Git_Only'],gm:[]},[],'test');
  const image=path.join(temp,'original.png');await fs.writeFile(image,Buffer.from('immutable fixture bytes'));await catalog.importFile(image,'folder-only','test');
  await run('git',['init',source]);await run('git',['-C',source,'add','.']);await run('git',['-C',source,'-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-m','catalog only']);await run('git',['clone',source,clone]);
  assert.equal(await fs.stat(path.join(clone,'revisions')).catch(e=>{if(e.code==='ENOENT')return null;throw e;}),null);
  assert.equal(await fs.stat(path.join(clone,'assets')).catch(e=>{if(e.code==='ENOENT')return null;throw e;}),null);
  library=await new Library(clone,path.join(temp,'cache')).open();assert.equal(library.manifest.name,'Catalog only');assert.equal(library.snapshot.records.length,0);
  const clonedCatalog=new Catalog(clone);await clonedCatalog.scan();assert.equal(clonedCatalog.snapshot.records.length,2);assert.ok(clonedCatalog.snapshot.records.some(row=>row.payload.name==='original.png'));
});
test('revision directory ENOENT is empty while other filesystem errors remain visible',async t=>{
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'qif-revision-errors-'));t.after(()=>fs.rm(temp,{recursive:true,force:true}));
  assert.deepEqual(await readRevisions(path.join(temp,'missing'),new Map(),()=>{}),{records:[],warnings:[],names:[]});
  const file=path.join(temp,'not-a-directory');await fs.writeFile(file,'x');await assert.rejects(readRevisions(file,new Map(),()=>{}),e=>e.code!=='ENOENT');
});
