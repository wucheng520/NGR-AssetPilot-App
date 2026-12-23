import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {packageRelease,publishFileWithoutOverwrite} from '../scripts/package_release.mjs';
const require=createRequire(import.meta.url),asar=require('@electron/asar'),yauzl=require('yauzl');
const pkg=JSON.parse(await fs.readFile(new URL('../package.json',import.meta.url),'utf8'));
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
async function fixture(t,version=pkg.version){
 const temporary=await fs.mkdtemp(path.join(os.tmpdir(),'qif-dual-packaging-'));
 t.after(async()=>{assert.equal(path.dirname(temporary),path.resolve(os.tmpdir()));assert.ok(path.basename(temporary).startsWith('qif-dual-packaging-'));await fs.rm(temporary,{recursive:true,force:true,maxRetries:3});});
 const build=path.join(temporary,'build'),app=path.join(build,'win-unpacked'),resources=path.join(app,'resources'),source=path.join(temporary,'asar-source'),output=path.join(temporary,'delivery');
 await fs.mkdir(resources,{recursive:true});await fs.mkdir(source);await fs.writeFile(path.join(source,'package.json'),JSON.stringify({name:pkg.name,version,main:'index.cjs'}));await fs.writeFile(path.join(source,'index.cjs'),'module.exports = {};');await asar.createPackage(source,path.join(resources,'app.asar'));
 for(const [name,bytes] of Object.entries({'快速找界面.exe':'synthetic EXE - never executed','chrome_100_percent.pak':'synthetic Electron resource','resources/使用说明.md':'扩展导入；独立APP解压运行','resources/第三方组件说明.md':'fixture license'})){
  const file=path.join(app,name);await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,bytes);
 }
 return {temporary,build,app,resources,output};
}
async function unzip(zip){
 return new Promise((resolve,reject)=>yauzl.open(zip,{lazyEntries:true},(error,archive)=>{
  if(error)return reject(error);const files=new Map();archive.on('error',reject);archive.on('end',()=>resolve(files));
  archive.on('entry',entry=>{
   if(entry.fileName.endsWith('/'))return archive.readEntry();
   archive.openReadStream(entry,(error,stream)=>{if(error)return reject(error);const chunks=[];stream.on('error',reject);stream.on('data',chunk=>chunks.push(chunk));stream.on('end',()=>{files.set(entry.fileName,Buffer.concat(chunks));archive.readEntry();});});
  });archive.readEntry();
 }));
}

test('one prepared build produces two CRC-verified editions with identical shared resources',async t=>{
 const f=await fixture(t),release=await packageRelease({outputDir:f.output,buildDir:f.build,reuseBuild:true});
 assert.equal(release.kind,'dual-edition-release');assert.equal(release.models,'separate-download-or-import');assert.equal(release.notAutoUpdateManifest,true);assert.equal(release.artifacts.length,2);
 const extension=release.artifacts.find(item=>item.edition==='extension'),app=release.artifacts.find(item=>item.edition==='standalone-base');
 assert.equal(extension.noBundledElectron,true);assert.equal(app.bundledElectron,true);assert.equal(app.bundledModels,false);
 const extended=await unzip(path.join(f.output,extension.zip)),standalone=await unzip(path.join(f.output,app.zip)),prefix=`quick-interface-finder-${pkg.version}`;
 const manifest=JSON.parse(extended.get(`${prefix}/extension.json`).toString());
 for(const file of manifest.files){const first=extended.get(`${prefix}/${file.path}`),second=standalone.get(`${prefix}-app/${file.path}`);assert.deepEqual(first,second,file.path);assert.equal(hash(second),file.sha256);}
 assert.ok(standalone.has(`${prefix}-app/快速找界面.exe`));assert.ok(standalone.has(`${prefix}-app/chrome_100_percent.pak`));assert.ok(![...extended.keys()].some(name=>name.endsWith('/快速找界面.exe')));
 for(const artifact of release.artifacts){assert.equal(artifact.crcVerified,true);assert.equal(hash(await fs.readFile(path.join(f.output,artifact.zip))),artifact.sha256);}
 assert.equal((await fs.readFile(path.join(f.output,'SHA256SUMS.txt'),'utf8')).trim().split('\n').length,2);
 assert.match(await fs.readFile(path.join(f.output,'版本选择.md'),'utf8'),/不是内置更新器/);
 assert.ok(!(await fs.readdir(f.output)).some(name=>name.startsWith('.packaging-')||name.endsWith('.lock')));
});

test('existing release is rejected before touching its files or invoking a build',async t=>{
 const f=await fixture(t);await fs.mkdir(f.output);const file=path.join(f.output,`quick-interface-finder-${pkg.version}-extension.zip`);await fs.writeFile(file,'preserve approved release');
 await assert.rejects(packageRelease({outputDir:f.output,buildDir:path.join(f.temporary,'missing-build')}),/现有交付包保留/);
 assert.equal(await fs.readFile(file,'utf8'),'preserve approved release');assert.deepEqual(await fs.readdir(f.output),[path.basename(file)]);
});

test('wrong-version reused build is not published',async t=>{
 const f=await fixture(t,'99.99.99');await assert.rejects(packageRelease({outputDir:f.output,buildDir:f.build,reuseBuild:true}),/构建产物版本/);
 assert.ok(!(await fs.readdir(f.output)).includes('release-manifest.json'));assert.ok(!(await fs.readdir(f.output)).some(name=>name.endsWith('.zip')));
});

test('models and profile data cannot enter the standalone app archive',async t=>{
 const f=await fixture(t);await fs.mkdir(path.join(f.app,'profile'));await fs.writeFile(path.join(f.app,'profile','settings.json'),'synthetic private setting');
 await assert.rejects(packageRelease({outputDir:f.output,buildDir:f.build,reuseBuild:true}),/混入模型或用户数据/);
 assert.ok(!(await fs.readdir(f.output)).includes('release-manifest.json'));assert.ok(!(await fs.readdir(f.output)).some(name=>name.endsWith('.zip')));
});

test('a full app cannot silently bundle a separate model directory',async t=>{
 const f=await fixture(t);await fs.mkdir(path.join(f.app,'models'));await fs.writeFile(path.join(f.app,'models','pytorch_model.bin'),'synthetic model, not a weight');
 await assert.rejects(packageRelease({outputDir:f.output,buildDir:f.build,reuseBuild:true}),/混入模型或用户数据/);
 assert.ok(!(await fs.readdir(f.output)).includes('release-manifest.json'));
});

test('publishing never replaces a file created after preflight',async t=>{
 const f=await fixture(t),source=path.join(f.temporary,'source.json'),target=path.join(f.temporary,'existing.json');await fs.writeFile(source,'new catalogue');await fs.writeFile(target,'approved old catalogue');
 await assert.rejects(publishFileWithoutOverwrite(source,target));
 assert.equal(await fs.readFile(target,'utf8'),'approved old catalogue');assert.equal(await fs.readFile(source,'utf8'),'new catalogue');
});
