import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import fss from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {EventEmitter} from 'node:events';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const filename=fileURLToPath(new URL('../desktop/ai.cjs',import.meta.url)),require=createRequire(filename);
const {executablePath,MAX_RUNTIME_EXECUTABLE}=require(filename);
test('Windows RTX maps deep ASCII and Unicode paths to short verified junctions',{skip:process.platform!=='win32'},async t=>{
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'qif-path-')),links=new Set();
  const saved={LOCALAPPDATA:process.env.LOCALAPPDATA,USERPROFILE:process.env.USERPROFILE};
  process.env.LOCALAPPDATA=path.join(temp,...Array(8).fill('long-isolated-localappdata'));
  t.after(async()=>{for(const link of links)await fs.unlink(link).catch(e=>{if(e.code!=='ENOENT')throw e;});for(const [key,value]of Object.entries(saved)){if(value===undefined)delete process.env[key];else process.env[key]=value;}await fs.rm(temp,{recursive:true,force:true});});
  const deep=path.join(temp,...Array(6).fill('deep-ascii-installed-extension'),'resources','worker');
  const unicode=path.join(temp,'中文运行环境','worker');
  for(const source of [deep,unicode]){
    await fs.mkdir(source,{recursive:true});const file=path.join(source,'python.exe');await fs.writeFile(file,'python fixture');await fs.writeFile(path.join(source,'main.py'),'script fixture');
    const mapped=executablePath(file);links.add(path.dirname(mapped));assert.notEqual(mapped,file);assert.ok(mapped.length<=MAX_RUNTIME_EXECUTABLE,mapped);assert.match(mapped,/^[\x00-\x7f]*$/);assert.equal(fss.realpathSync.native(path.dirname(mapped)).toLowerCase(),fss.realpathSync.native(source).toLowerCase());assert.equal(await fs.readFile(mapped,'utf8'),'python fixture');assert.equal(executablePath(file),mapped);assert.ok(!mapped.startsWith(process.env.LOCALAPPDATA));
  }
  assert.equal(executablePath('python'),'python');const short=path.join(os.tmpdir(),'qif-short','python.exe');if(short.length<=MAX_RUNTIME_EXECUTABLE)assert.equal(executablePath(short),short);
  // A pre-created mapping pointing elsewhere is rejected and never overwritten.
  const original=path.join(deep,'python.exe'),link=path.dirname(executablePath(original)),other=path.join(temp,'other');await fs.mkdir(other);await fs.unlink(link);await fs.symlink(other,link,'junction');assert.throws(()=>executablePath(original),/映射校验失败/);assert.equal(fss.realpathSync.native(link).toLowerCase(),fss.realpathSync.native(other).toLowerCase());
});
test('portable Python uses the short junction and current packaged worker source',{skip:process.platform!=='win32'},async t=>{
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'qif-script-')),worker=path.join(temp,...Array(6).fill('deep-ascii-installed-extension'),'resources','worker');await fs.mkdir(worker,{recursive:true});await fs.writeFile(path.join(worker,'python.exe'),'fixture');await fs.writeFile(path.join(worker,'main.py'),'fixture script');let launched;
  const source=await fs.readFile(filename,'utf8'),module={exports:{}};
  const spawn=(file,args)=>{launched={file,args};const child=new EventEmitter();child.stdout=new EventEmitter();child.stderr=new EventEmitter();child.stdout.setEncoding=child.stderr.setEncoding=()=>{};child.stdin={write(){}};child.kill=()=>true;return child;};
  const load=vm.runInNewContext('(function(require,module,exports,__filename,__dirname){'+source+'\n})',{process,console,Buffer,setTimeout,clearTimeout});load(id=>id==='node:child_process'?{spawn}:require(id),module,module.exports,filename,path.dirname(filename));
  const ai=new module.exports.AI({packaged:true,resources:path.dirname(worker),root:path.dirname(path.dirname(filename))});
  t.after(async()=>{ai.close();if(launched)await fs.unlink(path.dirname(launched.file));await fs.rm(temp,{recursive:true,force:true});});
  ai.start();
  assert.ok(launched.file.length<=MAX_RUNTIME_EXECUTABLE);
  assert.equal(launched.args[2],'-c');
  assert.equal(launched.args[4],path.join(path.dirname(launched.file),'main.py'));
  const expected=await fs.readFile(path.join(path.dirname(path.dirname(filename)),'worker','main.py'),'utf8');
  assert.equal(Buffer.from(launched.args[5],'base64').toString('utf8'),expected);
});
