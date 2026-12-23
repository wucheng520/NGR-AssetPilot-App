"""Build a small compatible 0.5.x update. Runtime and user data are never included."""
import pathlib,shutil,json,hashlib,zipfile,argparse
parser=argparse.ArgumentParser()
parser.add_argument('--stage-only',action='store_true')
parser.add_argument('--finalize',action='store_true')
args=parser.parse_args()
if args.stage_only and args.finalize:parser.error('Choose stage-only or finalize')
ROOT=pathlib.Path(__file__).resolve().parents[1]
VERSION=json.loads((ROOT/'package.json').read_text(encoding='utf8'))['version']
OUT=ROOT/'release'/VERSION
UPDATE=OUT/(VERSION+'更新包')
payload=UPDATE/'payload'
if args.finalize:
    if not (UPDATE/'manifest.json').is_file():raise RuntimeError('Stage the update first')
else:
    if UPDATE.exists():raise RuntimeError('Update staging exists; preserve the previous result')
    payload.mkdir(parents=True)
    server=payload/'服务端'
    for folder in ['server','desktop','shared','worker','dist']:
        shutil.copytree(ROOT/folder,server/folder,ignore=shutil.ignore_patterns('__pycache__','*.pyc'))
    for name in ['package.json','package-lock.json','README.md','THIRD_PARTY_NOTICES.md']:
        shutil.copy2(ROOT/name,server/name)
    for name in ['sanitize-filename','truncate-utf8-bytes','utf8-byte-length']:
        shutil.copytree(ROOT/'node_modules'/name,server/'node_modules'/name)
    desktop=payload/'桌面端/resources';desktop.mkdir(parents=True)
    built=ROOT/'.local'/(VERSION+'-desktop-build')/'win-unpacked/resources'
    (desktop/'worker').mkdir(exist_ok=True)
    for source in (ROOT/'worker').glob('*.py'): shutil.copy2(source,desktop/'worker'/source.name)
    shutil.copy2(built/'app.asar',desktop/'app.asar')
    shutil.copy2(built.parent/'快速找界面.exe',payload/'桌面端/快速找界面.exe')
    if (built/'app.asar.unpacked').exists():shutil.copytree(built/'app.asar.unpacked',desktop/'app.asar.unpacked')
    shutil.copytree(ROOT/'.local/bundled-model',desktop/'bundled-model')
for name in ['README.md','THIRD_PARTY_NOTICES.md']:shutil.copy2(ROOT/name,payload/name)
if (ROOT/'desktop/update-source.json').exists():shutil.copy2(ROOT/'desktop/update-source.json',payload/'更新源.json')
(payload/'docs').mkdir(exist_ok=True)
shutil.copy2(ROOT/'docs'/(VERSION+'验证报告.md'),payload/'docs'/(VERSION+'验证报告.md'))
(UPDATE/'更新程序.ps1').write_text((ROOT/'scripts/apply_readable_update.ps1').read_text(encoding='utf-8-sig'),encoding='utf-8-sig')
(UPDATE/'更新程序.cmd').write_text('@echo off\r\nchcp 65001 >nul\r\npowershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0更新程序.ps1"\r\npause\r\n',encoding='utf8')
(UPDATE/'使用说明.txt').write_text('适用于已有的 0.5.x 团队便携版。先关闭桌面端，双击更新程序.cmd，填写原团队便携版目录。\n更新前校验全部文件，并保留备份。本版包含内置模型，原件、历史、自定义模型和账号保留。\n默认浅色主题，设置 → 外观可切换深色；设置 → 项目与存储可查看、打开当前工作区。沿用现有 NAS 项目及素材目录。\n',encoding='utf8')
sha=lambda p:hashlib.file_digest(p.open('rb'),'sha256').hexdigest()
entries=[{'path':p.relative_to(payload).as_posix(),'sha256':sha(p)} for p in sorted(payload.rglob('*')) if p.is_file()]
(UPDATE/'manifest.json').write_text(json.dumps({'version':VERSION,'files':entries},ensure_ascii=False,indent=2),encoding='utf8')
if args.stage_only:
    print(json.dumps({'staged':str(UPDATE),'files':len(entries)},ensure_ascii=False))
    raise SystemExit(0)
target=OUT/('快速找界面-'+VERSION+'-增量更新.zip')
if target.exists():raise RuntimeError('Existing archive preserved')
with zipfile.ZipFile(target,'w',zipfile.ZIP_DEFLATED,compresslevel=6) as z:
    for p in sorted(UPDATE.rglob('*')):
        if p.is_file():z.write(p,pathlib.Path(VERSION+'更新包')/p.relative_to(UPDATE))
with zipfile.ZipFile(target) as z:assert z.testzip() is None
result={'file':target.name,'bytes':target.stat().st_size,'sha256':sha(target),'crcVerified':True,'files':len(entries)}
(OUT/'增量包校验.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf8')
print(json.dumps(result,ensure_ascii=False))
