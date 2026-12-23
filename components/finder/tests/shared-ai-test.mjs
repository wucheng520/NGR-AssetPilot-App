// Runs real CUDA/CPU models, in two independent Python workers. No production library is touched.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {Store}=require('../server/store.cjs'),{Projects}=require('../server/projects.cjs'),S=require('../server/shared-storage.cjs');
const root=path.resolve('.local','nas-ai-'+Date.now());await fs.mkdir(root,{recursive:true});
const stores=[new Store(path.join(root,'a')),new Store(path.join(root,'b'))],projects=stores.map(s=>new Projects(s,path.resolve('.')));
const users=[];for(const s of stores)users.push(await s.createUser({username:'test-user',name:'隔离验证',password:'isolated-password',admin:true}));
const result={root};
try{
  const source=await projects[0].create('原项目',users[0]);const original=await projects[0].open(source.id);
  const png=await require('sharp')({create:{width:128,height:128,channels:3,background:'#386ac1'}}).png().toBuffer();
  const originalFile=path.join(root,'image.png');await fs.writeFile(originalFile,png);
  const item=await original.catalog.importFile(originalFile,'','AI test');
  projects[0].store.db.prepare('INSERT OR REPLACE INTO config VALUES(?,?)').run('modelPath',path.resolve('models'));
  await projects[0].loadModels();await projects[0].ai.call('index',{entries:[{hash:item.file.split('.')[0],path:original.catalog.filePath(item.file)}]});
  for(let i=0;i<60;i++){if((await projects[0].ai.call('status')).indexed>=1)break;await new Promise(r=>setTimeout(r,500));}
  assert.equal((await projects[0].ai.call('status')).assetEncodes,1);
  console.log('A 已识别，开始迁移');
  const nas=path.join(root,'NAS'),migrated=await projects[0].migrate(source.id,nas,users[0]);
  assert.equal((await original.catalog.scan()).records.length,1,'原项目保留');
  const pA=await projects[0].open(migrated.id);pA.shared.features.paused=true;
  projects[0].ai.close();
  await projects[1].register(nas,users[1]);const pB=await projects[1].open(migrated.id);pB.shared.features.paused=true;
  await pB.shared.features.load();await pB.shared.features.tick();
  let state=await pB.shared.features.ai.call('status');
  assert.equal(state.assetEncodes,0,'B 已有素材编码次数必须为零');assert.equal(state.imported,1);
  const query=await projects[1].search(migrated.id,{image:png.toString('base64')});
  assert.equal(query.error,'');assert.ok(query.assetMatches.length);
  state=await pB.shared.features.ai.call('status');assert.equal(state.queryEncodes,1);result.bFirst=state;
  console.log('B 直接导入：',state);
  // Clearing only the local query database is represented by loading a fresh cache root.
  const fB=pB.shared.features;fB.paused=true;await fB.running;
  await fB.ai.load(fB.model,path.join(root,'fresh-query-cache'));
  fB.imported.clear();await fB.syncFeatures();
  const rebuilt=await fB.ai.call('status');assert.equal(rebuilt.assetEncodes,0);assert.equal(rebuilt.indexed,1);result.rebuilt=rebuilt;
  await pA.shared.features.load();await pA.shared.features.running;pA.shared.features.paused=true;
  const second=path.join(root,'new.png');await fs.writeFile(second,await require('sharp')({create:{width:128,height:128,channels:3,background:'#42a570'}}).png().toBuffer());
  await pA.catalog.importFile(second,'','新增图');await pB.shared.sync(true);
  fB.paused=false;pA.shared.features.paused=false;
  await Promise.all([fB.tick(),pA.shared.features.tick()]);
  await fB.syncFeatures();await pA.shared.features.syncFeatures();
  const aState=await pA.shared.features.ai.call('status'),bState=await fB.ai.call('status');
  assert.equal(aState.assetEncodes+bState.assetEncodes,1,'两台电脑只编码一张新增图');assert.equal(bState.indexed,2);
  result.newImage={a:aState,b:bState};
  fB.paused=true;pA.shared.features.paused=true;
  await projects[1].file(pB,'media',item.file);
  await fs.rename(nas,nas+'-offline');await pB.shared.sync(true);
  const offline=await projects[1].search(migrated.id,{image:png.toString('base64')});assert.equal(offline.error,'');assert.ok(offline.assetMatches.length);assert.equal(pB.shared.state.writable,false);
  await assert.rejects(pB.catalog.save({id:'blocked',kind:'folder',name:'blocked'},[]),/只读/);
  assert.ok(await fs.readFile(await projects[1].file(pB,'media',item.file)));
  result.offlineQuery=true;
  await fs.rename(nas+'-offline',nas);await pB.shared.sync(true);assert.equal(pB.shared.state.writable,true);
  // A tampered Arrow file must not be added to a fresh LanceDB.
  const space=fB.space,featureRoot=path.join(nas,'features',space),name=(await fs.readdir(featureRoot)).find(n=>n.endsWith('.json'));
  const meta=JSON.parse(await fs.readFile(path.join(featureRoot,name),'utf8'));
  const bad=path.join(root,'corrupt.arrow');await fs.writeFile(bad,'broken');
  await assert.rejects(fB.ai.call('feature_import',{space,files:[{path:bad,sha256:meta.sha256,hash:meta.hash}]}),/checksum/);
  await assert.rejects(fB.ai.call('feature_import',{space:'wrong-version',files:[{path:path.join(featureRoot,meta.file),sha256:meta.sha256,hash:meta.hash}]}),/Incompatible/);
  result.corruptAndIncompatibleRejected=true;
  await fs.mkdir('artifacts',{recursive:true});await fs.writeFile('artifacts/nas-ai-results.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
}finally{await Promise.all(projects.map(p=>p.close()));stores.forEach(s=>s.close());}
