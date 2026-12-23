import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { _electron } from 'playwright-core';

// Run with the exported PNG manifest, library directory and parent folder display name.
const [manifest, library, groupName] = process.argv.slice(2);
assert.ok(manifest && library && groupName, 'Usage: node scripts/import-figma-attachments.mjs <selected.json> <library> <group>');
const stage = path.dirname(path.resolve(manifest));
const root = path.resolve(library);
await fs.access(path.join(root, 'library.json'));
const rows = JSON.parse((await fs.readFile(manifest,'utf8')).replace(/^\uFEFF/,''));
const profile=await fs.mkdtemp(path.join(stage,'profile-'));
const settings=path.join(profile,'extensions-data','quick-interface-finder','settings.json');
await fs.mkdir(path.dirname(settings),{recursive:true});
await fs.writeFile(settings,JSON.stringify({libraryPath:root,needsSyncSetup:false}));
const executablePath=path.join(process.env.LOCALAPPDATA,'Programs','NGR AssetPilot','NGR AssetPilot.exe');
const env={...process.env,NGR_E2E_USER_DATA:profile};delete env.ELECTRON_RUN_AS_NODE;
const ids=[...new Set(rows.map(row=>row.id))];
for(const row of rows){
  row.path=path.join(stage,row.name);
  row.expected=crypto.createHash('sha256').update(await fs.readFile(row.path)).digest('hex')+'.png';
  row.source='https://www.figma.com/design/'+row.key+'?node-id='+row.node.replace(':','-');
}
const read=page=>page.evaluate(async()=> (await window.quickUI.catalogList()).records);
const active=(records,id)=>records.filter(r=>r.payload.kind==='asset'&&r.payload.type==='image'&&!r.payload.deleted&&r.payload.folderId===id);
const cell=(page,id)=>page.locator('tr[data-folder-id="'+id+'"]');
async function close(app){await app.evaluate(({app})=>app.quit()).catch(()=>{});await app.close();}
async function open(){
  const app=await _electron.launch({executablePath,env});
  try {
    const host=await app.firstWindow();
    const opening=app.waitForEvent('window',{predicate:w=>w!==host});
    await host.evaluate(()=>window.ngrDesktop.finderExtension.open());
    const page=await opening; page.setDefaultTimeout(12000);
    await page.locator('.seek-shell').waitFor();
    const group=page.locator('.seek-tree-scroll').getByRole('button',{name:groupName,exact:true});
    await group.click();
    return {app,page};
  } catch(error){await close(app);throw error;}
}
async function decodeImage(locator){
  return locator.evaluate(async img=>{
    img.loading='eager';
    let timer;
    try {
      await Promise.race([
        img.decode(),
        new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('图片解码超时：'+img.alt)),10000);})
      ]);
      return img.naturalWidth;
    } finally {clearTimeout(timer);}
  },undefined,{timeout:12000});
}
const before=await open();
try {
  for(const id of ids){
    const batch=rows.filter(row=>row.id===id);
    const project=batch[0].project;
    const records=await read(before.page);
    const folder=records.find(r=>r.recordId===id);
    assert.equal(folder?.payload.name,project);
    assert.equal(folder.payload.folderId,batch[0].parent);
    assert.equal(folder.conflict,false);
    assert.equal(folder.payload.uiFigma,batch[0].url);
    const existing=active(records,id);
    const missing=batch.filter(row=>!existing.some(r=>r.payload.file===row.expected));
    if(missing.length){
      await cell(before.page,id).getByRole('button',{name:'添加图片到 '+project,exact:true}).waitFor({timeout:10000});
      await cell(before.page,id).locator('input[type=file][accept="image/*"]').setInputFiles(missing.map(row=>row.path));
      const deadline=Date.now()+60000;
      while(true){
        const latest=active(await read(before.page),id);
        if(missing.every(row=>latest.some(r=>r.payload.file===row.expected)))break;
        assert.ok(Date.now()<deadline,'Timed out importing '+project);
        await new Promise(resolve=>setTimeout(resolve,400));
      }
    }
    for(const row of batch){
      const current=active(await read(before.page),id).filter(r=>r.payload.file===row.expected);
      assert.equal(current.length,1,row.name);
      const record=current[0];
      if(!record.payload.description){
        await before.page.evaluate(({record,description})=>window.quickUI.catalogSave({payload:{...record.payload,description},parents:record.heads}),{record,description:'Figma 画板：'+row.source});
      } else assert.ok(record.payload.description.includes(row.source),row.name);
    }
    console.log(JSON.stringify({project,added:missing.length,total:active(await read(before.page),id).length}));
  }
} finally {await close(before.app);}
const after=await open();
try{
  const records=await read(after.page);
  for(const row of rows){
    const matches=active(records,row.id).filter(r=>r.payload.file===row.expected);
    assert.equal(matches.length,1,row.name);
    assert.ok(matches[0].payload.description.includes(row.source),row.name);
    const stored=await fs.readFile(path.join(root,'media',row.media,row.expected));
    assert.equal(crypto.createHash('sha256').update(stored).digest('hex')+'.png',row.expected);
    const thumb=cell(after.page,row.id).getByRole('button',{name:'打开画册：'+row.name,exact:true});
    await thumb.scrollIntoViewIfNeeded(); assert.ok(await decodeImage(thumb.locator('img'))>0,row.name);
    await thumb.click();
    const album=after.page.getByRole('dialog',{name:row.project+' · 图片画册'});
    const big=album.locator('.dossier-album-stage img');
    assert.ok(await decodeImage(big)>=1200,row.name);
    await album.getByRole('button',{name:'关闭画册'}).click();
    console.log(JSON.stringify({verified:row.name,source:row.source}));
  }
} finally {await close(after.app);}
