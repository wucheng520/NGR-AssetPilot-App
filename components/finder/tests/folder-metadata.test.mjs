import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
const {Catalog}=createRequire(import.meta.url)('../desktop/catalog.cjs');
test('folder metadata survives restart, conflict, delete and historical restore',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'folder-metadata-')),c=new Catalog(root);await c.scan();
 const payload={id:'folder-test',kind:'folder',name:'背包',folderId:'',engines:['UI_Bag'],uiFigma:'https://www.figma.com/design/example',stitchFigma:'',gm:[{id:'gm-one',name:'打开',description:'调试',command:'open\nset 2'}]};
 const first=await c.save(payload);const second=await c.save({...payload,engines:['UI_Changed']},[first.id]);
 await assert.rejects(c.save({...payload,gm:[]},[first.id]),/已被修改/);
 const reopened=new Catalog(root);await reopened.scan();assert.deepEqual(reopened.snapshot.records[0].payload.engines,['UI_Changed']);
 await reopened.save(first.payload,reopened.snapshot.records[0].heads,'测试');await reopened.scan();assert.deepEqual(reopened.snapshot.records[0].payload.gm,payload.gm);assert.deepEqual(reopened.snapshot.records[0].payload.engines,payload.engines);
 const row=reopened.snapshot.records[0];const deleted=await reopened.save({...row.payload,deleted:true},row.heads);await reopened.save({...row.payload,deleted:false},[deleted.id]);
 await assert.rejects(reopened.save({...payload,uiFigma:'javascript:alert(1)'},reopened.snapshot.records[0].heads));
});
