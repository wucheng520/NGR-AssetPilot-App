"""Assemble a movable Windows team bundle; never overwrite a prior delivery."""
import pathlib,json,shutil,subprocess,os
ROOT=pathlib.Path(__file__).resolve().parents[1]
version=json.loads((ROOT/'package.json').read_text())['version']
out=ROOT/'release'/version/'团队便携版'
if out.exists():raise RuntimeError('Existing delivery preserved: '+str(out))
desktop=ROOT/'release'/version/'win-unpacked'
if not (desktop/'快速找界面.exe').is_file():raise RuntimeError('Build Electron first')
server=out/'服务端';server.mkdir(parents=True)
for folder in ['server','desktop','worker','shared','dist']:
    shutil.copytree(ROOT/folder,server/folder,ignore=shutil.ignore_patterns('__pycache__','*.pyc'))
shutil.copytree(ROOT/'demo/library',server/'demo/library')
for name in ['package.json','package-lock.json','README.md','THIRD_PARTY_NOTICES.md']:
    shutil.copy2(ROOT/name,server/name)
subprocess.run([shutil.which('npm.cmd'),'ci','--omit=dev','--ignore-scripts','--registry=https://registry.npmmirror.com'],cwd=server,check=True)
(server/'bin').mkdir();node=pathlib.Path(shutil.which('node.exe'));shutil.copy2(node,server/'bin/node.exe')
for name in ['LICENSE','LICENSE.txt']:
    if (node.parent/name).exists():shutil.copy2(node.parent/name,server/'bin'/name)
if not any((server/'bin'/name).exists() for name in ['LICENSE','LICENSE.txt']):
    node_version=subprocess.check_output([str(node),'--version'],text=True).strip();shutil.copy2(ROOT/'licenses'/('node-'+node_version+'-LICENSE'),server/'bin/LICENSE')
print('Copying desktop and portable Python runtime',flush=True)
shutil.copytree(desktop,out/'桌面端')
for name in ['启动团队服务器.ps1','启动团队服务器.cmd','停止团队服务器.ps1','停止团队服务器.cmd','README.md','THIRD_PARTY_NOTICES.md']:
    shutil.copy2(ROOT/name,out/name)
shutil.copytree(ROOT/'docs',out/'docs')
(out/'打开团队工作台.url').write_text('[InternetShortcut]\nURL=http://localhost:5678\n',encoding='utf-8')
print('Team bundle ready:',out,flush=True)
