import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import assert from 'node:assert/strict';import {execFile} from 'node:child_process';import {promisify} from 'node:util';import {createRequire} from 'node:module';
const run=promisify(execFile),{inspect}=createRequire(import.meta.url)('../desktop/media.cjs');
const root=await fs.mkdtemp(path.join(os.tmpdir(),'qif-slim-media-')),old=path.resolve('media-tools'),current=path.resolve('.local/media-tools-shared');
const command=(tool,args)=>run(tool,args,{windowsHide:true,timeout:120000,maxBuffer:8000000});
const videoBase=['-f','lavfi','-i','testsrc2=size=160x90:rate=12'];
const fixtures=[
 ['h264-aac.mp4','video',[...videoBase,'-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','0.6','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-shortest']],
 ['hevc.mp4','video',[...videoBase,'-t','0.6','-c:v','libx265','-x265-params','log-level=error:pools=1','-pix_fmt','yuv420p']],
 ['vp9-opus.webm','video',[...videoBase,'-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','0.6','-c:v','libvpx-vp9','-row-mt','1','-c:a','libopus','-shortest']],
 ['av1.mkv','video',[...videoBase,'-t','0.3','-c:v','libaom-av1','-cpu-used','8','-threads','2']],
 ['pcm.wav','audio',['-f','lavfi','-i','sine=frequency=440:duration=0.6','-c:a','pcm_s16le']],
 ['music.mp3','audio',['-f','lavfi','-i','sine=frequency=440:duration=0.6','-c:a','libmp3lame']],
 ['music.flac','audio',['-f','lavfi','-i','sine=frequency=440:duration=0.6','-c:a','flac']],
 ['music.ogg','audio',['-f','lavfi','-i','sine=frequency=440:duration=0.6','-c:a','libvorbis']],
 ['image.png','image',['-f','lavfi','-i','testsrc2=size=160x90','-frames:v','1']],
 ['image.jpg','image',['-f','lavfi','-i','testsrc2=size=160x90','-frames:v','1']],
 ['image.webp','image',['-f','lavfi','-i','testsrc2=size=160x90','-frames:v','1','-c:v','libwebp']],
 ['animated.gif','image',[...videoBase,'-t','0.3']],
];
const result={success:false,fixtures:[],fixtureDirectory:root};
for(const [name,type,args] of fixtures){
 const file=path.join(root,name);await command(path.join(old,'ffmpeg.exe'),['-v','error',...args,'-y',file]);
 const before=await inspect(file,type,path.join(root,'old'),{ffmpeg:path.join(old,'ffmpeg.exe'),ffprobe:path.join(old,'ffprobe.exe')});
 const after=await inspect(file,type,path.join(root,'shared'),{ffmpeg:path.join(current,'ffmpeg.exe'),ffprobe:path.join(current,'ffprobe.exe')});
 assert.ok(!before.mediaWarning,JSON.stringify(before));assert.ok(!after.mediaWarning,JSON.stringify(after));assert.deepEqual(after.metadata,before.metadata,name);
 if(type==='video'){
  assert.ok(after.previewHash);const image=await fs.readFile(path.join(root,'shared',after.previewHash+'.jpg'));assert.equal(image[0],255);assert.equal(image[1],216);
  const frame=async folder=>(await command(path.join(folder,'ffmpeg.exe'),['-v','error','-i',file,'-map','0:v:0','-frames:v','1','-f','framemd5','-'])).stdout.split('\n').filter(s=>s&&!s.startsWith('#')).join('\n');
  assert.equal(await frame(current),await frame(old),name);
 }
 result.fixtures.push({name,type,metadataEqual:true,thumbnail:!!after.previewHash,frameChecksumEqual:type==='video'});
}
result.success=true;await fs.writeFile('artifacts/0.6.2/media-regression.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));
