import test from 'node:test';import assert from 'node:assert/strict';import {buildImageSearchRows} from '../src/dossier.ts';
const folder=(id,parent='',name=id)=>({id,folderId:parent,name,engines:['Engine_'+id]});
const image=(id,owner)=>({id,folderId:owner,type:'image',name:id+'.png'});
test('direct owner grouping excludes ancestors and descendants while including unhit siblings',()=>{
 const folders=[folder('parent'),folder('child','parent'),folder('grandchild','child')],assets=[image('best','child'),image('other','child'),image('deep','grandchild')];
 const rows=buildImageSearchRows({folders,matchedAssets:[assets[0]],availableAssets:assets});assert.deepEqual(rows.map(r=>r.id),['child']);assert.deepEqual(rows[0].assets.map(a=>a.id),['best','other']);assert.equal(rows[0].sourcePath,'parent / child');assert.deepEqual(rows[0].matchedAssetIds,['best']);assert.deepEqual(rows[0].groups[0].engines,['Engine_child']);
});
test('parent own hits produce separate rows, same folder hits merge, best match order is preserved',()=>{
 const folders=[folder('parent'),folder('child','parent')],assets=[image('parent-hit','parent'),image('low','child'),image('best','child'),image('other','child')];
 const rows=buildImageSearchRows({folders,matchedAssets:[assets[2],assets[0],assets[1],assets[2]],availableAssets:assets});assert.deepEqual(rows.map(r=>r.id),['child','parent']);assert.deepEqual(rows[0].assets.map(a=>a.id),['best','low','other']);assert.equal(rows[1].assets.length,1);assert.equal(rows[0].matchedAssetIds.length,2);
});
test('same named owners retain their IDs and paths; root images use unfiled row',()=>{
 const folders=[folder('p1'),folder('p2'),folder('c1','p1','同名'),folder('c2','p2','同名')],assets=[image('x','c1'),image('y','c2'),image('root','')];const rows=buildImageSearchRows({folders,matchedAssets:assets,availableAssets:assets});assert.deepEqual(rows.map(r=>r.id),['c1','c2','dossier-unfiled']);assert.equal(rows[0].sourcePath,'p1 / 同名');assert.equal(rows[1].sourcePath,'p2 / 同名');assert.equal(rows[2].name,'未分类素材');
});
test('deleted parents, deleted assets, unavailable owners and cycles cannot enter results',()=>{
 const folders=[{...folder('deleted'),deleted:true},folder('hidden','deleted'),folder('ok'),folder('cycleA','cycleB'),folder('cycleB','cycleA')],assets=[image('hidden','hidden'),{...image('deleted-image','ok'),deleted:true},image('missing','unavailable'),image('cycle','cycleA')];assert.deepEqual(buildImageSearchRows({folders,matchedAssets:assets,availableAssets:assets}),[]);assert.deepEqual(buildImageSearchRows({folders,matchedAssets:[],availableAssets:[image('unhit','ok')]}),[]);
});
test('legacy logical system folder keeps its own metadata without inventing a directory',()=>{
 const f={...folder('system_old'),system:{payload:{gm:[],screens:[{id:'screen',name:'界面',engines:['ScreenUI'],images:[]}]}}},asset=image('sys_image','system_old');const rows=buildImageSearchRows({folders:[f],matchedAssets:[asset],availableAssets:[asset]});assert.equal(rows[0].id,'system_old');assert.equal(rows[0].groups[1].screenId,'screen');
});
