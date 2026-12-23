import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';
test('worker retains handles only for the fixed Windows runtime DLL directory',async()=>{
  const code=String.raw`
import ast,pathlib,types,tempfile,json,sys
tree=ast.parse(pathlib.Path(sys.argv[1]).read_text(encoding='utf8'))
nodes=[n for n in tree.body if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='_runtime_dll_handles' for t in n.targets) or isinstance(n,ast.If) and 'add_dll_directory' in ast.unparse(n.test)]
assert len(nodes)==2
module=compile(ast.Module(body=nodes,type_ignores=[]),'worker-runtime-dlls','exec')
with tempfile.TemporaryDirectory(prefix='qif-dll-unit-') as temporary:
    prefix=pathlib.Path(temporary)/'short-prefix'
    expected=prefix/'Lib'/'site-packages'/'tensorrt_rtx_libs'
    expected.mkdir(parents=True)
    calls=[];token=object()
    def add(directory):calls.append(directory);return token
    context={'os':types.SimpleNamespace(name='nt',add_dll_directory=add),'sys':types.SimpleNamespace(prefix=str(prefix)),'pathlib':pathlib}
    exec(module,context)
    assert calls==[str(expected)]
    assert context['_runtime_dll_handles']==[token]
    calls.clear();context['os'].name='posix';exec(module,context)
    assert calls==[] and context['_runtime_dll_handles']==[]
    context['os'].name='nt';context['sys'].prefix=str(prefix/'missing');exec(module,context)
    assert calls==[] and context['_runtime_dll_handles']==[]
print(json.dumps({'fixedDirectory':True,'handleRetained':True,'missingDirectorySkipped':True,'nonWindowsSkipped':True}))
`;
  const {stdout}=await promisify(execFile)(process.env.QUICK_UI_PYTHON || 'python',['-B','-c',code,path.resolve('worker/main.py')],{windowsHide:true,timeout:10000});
  assert.equal(JSON.parse(stdout).handleRetained,true);
});
