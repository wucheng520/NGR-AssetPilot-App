import test from 'node:test';import assert from 'node:assert/strict';import {build} from 'esbuild';
const result=await build({entryPoints:['src/dossierSort.ts'],bundle:true,platform:'node',format:'esm',write:false});const {compareValues,compareFolderNames,compareDossierRows,dossierValue}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
const row=(name,engines=[],assets=[])=>({id:name,name,assets,groups:[{name:'字段',engines}]});
test('natural Chinese/numeric sorting keeps missing values last in both directions',()=>{
 const values=['活动10','','活动2','活动1'];assert.deepEqual([...values].sort((a,b)=>compareValues(a,b,false)),['活动1','活动2','活动10','']);assert.deepEqual([...values].sort((a,b)=>compareValues(a,b,true)),['活动10','活动2','活动1','']);
});
test('folder names sort Chinese first and compare numbers naturally',()=>{
 const names=['商城','S10SeasonInterface','侧弹窗','S2SeasonInterface','achievementCenterUI','BattleFormationUI'];
 assert.deepEqual(names.sort(compareFolderNames),[
  '侧弹窗','商城','achievementCenterUI','BattleFormationUI','S2SeasonInterface','S10SeasonInterface',
 ]);
});
test('engineering names come from all groups; zero images is a valid numeric value',()=>{
 const rows=[row('A',['Engine10']),row('B',['Engine2']),row('C')];assert.deepEqual(rows.sort((a,b)=>compareDossierRows(a,b,{id:'engines',desc:false},()=>undefined)).map(r=>r.name),['B','A','C']);assert.equal(dossierValue(row('empty'),'images',()=>undefined),0);
});
test('image count excludes audio and similarity uses the same weighted/clamped score as badge',()=>{
 const a=row('a',[],[{id:'a1',type:'image'},{id:'audio',type:'audio'}]),b=row('b',[],[{id:'b1',type:'image'},{id:'b2',type:'image'}]),c=row('c');
 const score=a=>({a1:{clip:.2,dino:.9},b1:{clip:.8,dino:.3},b2:{clip:.9,dino:.8}}[a.id]);assert.equal(dossierValue(a,'images',score),1);assert.equal(dossierValue(b,'images',score),2);assert.deepEqual([a,c,b].sort((a,b)=>compareDossierRows(a,b,{id:'similarity',desc:true},score)).map(r=>r.name),['b','a','c']);assert.equal(dossierValue(c,'similarity',score),undefined);
});
test('equal values retain input order and sorting does not modify source records',()=>{
 const rows=[row('a',['Engine2']),row('b',['Engine2'])],before=JSON.stringify(rows);assert.deepEqual([...rows].sort((a,b)=>compareDossierRows(a,b,{id:'engines',desc:false},()=>undefined)).map(r=>r.name),['a','b']);assert.equal(JSON.stringify(rows),before);
});
