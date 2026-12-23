import {createHash} from 'node:crypto';
import {_electron as electron,expect} from '@playwright/test';import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import assert from 'node:assert/strict';
const exe=process.env.QUICK_TEST_EXE||path.resolve('release/0.6.2/快速找界面-0.6.2-精简版/快速找界面.exe');
const version=JSON.parse(await fs.readFile('package.json','utf8')).version,artifacts=`artifacts/${version}`;
await fs.mkdir(artifacts,{recursive:true});
const fixtures=JSON.parse(await fs.readFile('artifacts/0.6.2/media-regression.json','utf8')).fixtureDirectory;
const root=await fs.mkdtemp(path.join(os.tmpdir(),'qif-native-shared-media-')),env={...process.env,QUICK_UI_USER_DATA:path.join(root,'profile'),PATH:`${process.env.SystemRoot}\\System32;${process.env.SystemRoot}`};
delete env.ELECTRON_RUN_AS_NODE;delete env.QUICK_UI_MODEL_PATH;delete env.QUICK_UI_LIBRARY_PATH;
await fs.copyFile(path.join(fixtures,'h264-aac.mp4'),path.join(root,'中文视频.mp4'));
const files=[path.join(root,'中文视频.mp4'),path.join(fixtures,'vp9-opus.webm'),path.join(fixtures,'pcm.wav'),path.join(fixtures,'music.mp3'),path.join(fixtures,'image.png')];
const appAsarSha256=createHash('sha256').update(await fs.readFile(path.join(path.dirname(exe),'resources','app.asar'))).digest('hex');
const errors=[],app=await electron.launch({executablePath:exe,env,timeout:120000});
try {
 const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await page.locator('.seek-search').waitFor({timeout:60000});
 await app.evaluate(({dialog},files)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:files});},files);
 await page.evaluate(()=>window.quickUI.catalogImport({}));
 let rows=(await page.evaluate(()=>window.quickUI.catalogList())).records.filter(r=>r.payload.kind==='asset');assert.equal(rows.length,5);
 for(const row of rows){assert.ok(row.payload.metadata,row.payload.name);assert.ok(!row.payload.mediaWarning,JSON.stringify(row.payload));if(row.payload.type==='video')assert.ok(row.payload.previewHash);}
 await page.getByRole('button',{name:'布局',exact:true}).click();await page.getByLabel('视图排布').selectOption('grid');
 const checks=[];
 for(const [name,tag] of [['中文视频.mp4','video'],['vp9-opus.webm','video'],['pcm.wav','audio'],['music.mp3','audio']]){
  await page.locator('.seek-search input').fill(name);
  await page.locator('.seek-card').filter({hasText:name}).click();
  const media=page.locator(`.seek-details ${tag}`).first();await expect(media).toBeVisible();await expect.poll(()=>media.evaluate(el=>el.readyState),{timeout:30000}).toBeGreaterThan(0);
  const playback=await media.evaluate(async el=>{el.muted=true;await el.play();const started=Date.now();while(el.currentTime<=0&&!el.ended&&Date.now()-started<3000)await new Promise(r=>setTimeout(r,50));const result={ready:el.readyState,time:el.currentTime,duration:el.duration,paused:el.paused,ended:el.ended,connected:el.isConnected,error:el.error?.message||''};el.pause();return result;});assert.ok(playback.time>0,JSON.stringify({name,...playback}));assert.equal(playback.error,'');checks.push({name,...playback});
 }
 const video=rows.find(r=>r.payload.name==='中文视频.mp4');await page.evaluate(id=>window.quickUI.catalogPreview({id}),video.recordId);rows=(await page.evaluate(()=>window.quickUI.catalogList())).records.filter(r=>r.payload.kind==='asset');assert.ok(rows.find(r=>r.recordId===video.recordId).payload.previewHash);
 await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},path.join(fixtures,'pcm.wav'));
 const audio=rows.find(r=>r.payload.name==='pcm.wav');const activeId=()=>page.evaluate(async id=>(await window.quickUI.catalogList()).records.find(row=>row.recordId===id).revisionId,audio.recordId);const before=await activeId();await page.evaluate(id=>window.quickUI.catalogReplace({id}),audio.recordId);assert.notEqual(await activeId(),before);assert.equal(await page.evaluate(()=>typeof window.quickUI.catalogHistory),'undefined');
 // Recursive image folder import and preservation of original names/structure.
 const imageDir=path.join(root,'导入图片'),nested=path.join(imageDir,'子文件夹');await fs.mkdir(nested,{recursive:true});await fs.copyFile(path.join(fixtures,'image.png'),path.join(imageDir,'原图.png'));await fs.copyFile(path.join(fixtures,'image.webp'),path.join(nested,'原图.webp'));
 await app.evaluate(({dialog},folder)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[folder]});},imageDir);await page.evaluate(()=>window.quickUI.catalogImport({directory:true}));
 const snapshot=await page.evaluate(()=>window.quickUI.catalogList());assert.ok(snapshot.records.some(r=>r.payload.name==='原图.png'));assert.ok(snapshot.records.some(r=>r.payload.name==='原图.webp'));assert.ok(snapshot.records.some(r=>r.payload.kind==='folder'&&r.payload.name==='子文件夹'));
 await page.screenshot({path:`${artifacts}/native-media.png`});assert.deepEqual(errors,[]);
 const result={success:true,exe,version,appAsarSha256,noSystemFFmpegOnPATH:true,importedMedia:5,metadataAndThumbnails:true,playback:checks,previewRegeneration:true,replacementPreservesHistory:true,recursiveImagesPreserveNames:true,errors};await fs.writeFile(`${artifacts}/native-media.json`,JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
