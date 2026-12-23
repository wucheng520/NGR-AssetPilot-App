import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {execFile} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';

test('media inspector forwards cancellation to an active OS child process',async t=>{
  const filename=fileURLToPath(new URL('../desktop/media.cjs',import.meta.url)),require=createRequire(filename);
  const source=await fs.readFile(filename,'utf8');let child,actualTool,actualArgs;
  // Keep the real execFile AbortSignal implementation and substitute only the executable command.
  const runChild=(file,args,options,callback)=>{
    actualTool=file;actualArgs=args;
    child=execFile(process.execPath,['-e','setInterval(()=>{},1000)'],options,callback);
    return child;
  };
  const module={exports:{}};
  const load=vm.runInNewContext('(function(require,module,exports,__filename,__dirname){'+source+'\n})',{process,console,Buffer});
  load(id=>id==='node:child_process'?{execFile:runChild}:require(id),module,module.exports,filename,path.dirname(filename));
  const controller=new AbortController(),root=path.resolve('artifacts/0.7.0/media-cancel-fixture');
  t.after(()=>{if(child&&!child.killed)child.kill();});
  const inspecting=module.exports.createInspector(root,{signal:controller.signal})('fixture.mp4','video',path.join(root,'cache'));
  // inspect starts execFile synchronously before its first await.
  assert.ok(child);await once(child,'spawn');const exited=new Promise(resolve=>child.once('exit',resolve));
  controller.abort();const result=await inspecting;await exited;
  assert.equal(actualTool,path.join(root,'media-tools','ffprobe.exe'));assert.ok(actualArgs.includes('-show_streams'));
  assert.equal(child.killed,true);assert.match(result.mediaWarning,/abort|中止/i);
});
