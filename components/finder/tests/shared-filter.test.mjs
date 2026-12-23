import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{Store}=require('../server/store.cjs'),{Projects}=require('../server/projects.cjs'),S=require('../server/shared-storage.cjs');
test('共享搜索排除已删除的系统图片覆盖记录',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'nas-current-')),store=new Store(path.join(root,'local')),projects=new Projects(store,path.resolve('.'));
  try{
    const user=await store.createUser({username:'test-user',name:'验证',password:'test-password',admin:true});const nas=path.join(root,'NAS');await S.create(nas,'测试');const row=await projects.register(nas,user),p=await projects.open(row.id);p.shared.features.paused=true;
    const bytes=await require('sharp')({create:{width:32,height:32,channels:3,background:'#357ace'}}).png().toBuffer(),im=await p.library.addImage(bytes,'效果图');
    await p.library.save({id:'sys-test',name:'测试系统',aliases:[],category:'',tags:[],description:'',gm:[],screens:[{id:'screen',name:'界面',engines:[],uiFigma:'',stitchFigma:'',images:[im],coverId:im.id,gm:[]}],deleted:false},[],user.name,user.id);
    p.shared.features.ai.state.ready=true;p.shared.features.query=async args=>({matches:args.allowed.includes(im.hash)?[{hash:im.hash,score:1}]:[]});
    assert.equal((await projects.search(row.id,{image:bytes.toString('base64')})).results.length,1);
    await p.catalog.save({id:'sys_'+im.id,kind:'asset',name:im.name,deleted:true},[],user.name);
    assert.equal((await projects.entries(p)).length,0);
    const result=await projects.search(row.id,{image:bytes.toString('base64')});assert.equal(result.error,'');assert.equal(result.assetMatches.length,0);assert.equal(result.results.length,0);
  }finally{await projects.close();store.close();}
});
