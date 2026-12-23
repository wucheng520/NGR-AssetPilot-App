"""ZIP64 delivery archives with CRC verification and SHA-256 manifest."""
import pathlib,zipfile,hashlib,json,sys,time
ROOT=pathlib.Path(__file__).resolve().parents[1];VERSION=json.loads((ROOT/'package.json').read_text(encoding='utf8'))['version'];OUT=ROOT/'release'/VERSION;OUT.mkdir(exist_ok=True)
def sha(p):
    h=hashlib.sha256()
    with p.open('rb') as f:
        for block in iter(lambda:f.read(8*1024*1024),b''):h.update(block)
    return h.hexdigest()
def archive(name,files):
    target=OUT/name
    if target.exists():raise RuntimeError('Existing delivery archive preserved: '+str(target))
    print('Creating',name,flush=True);tmp=target.with_suffix('.partial')
    with zipfile.ZipFile(tmp,'w',zipfile.ZIP_DEFLATED,compresslevel=1,allowZip64=True,strict_timestamps=False) as z:
        for p,arc in files:
            if p.is_file() and '__pycache__' not in p.parts and p.suffix!='.pyc':z.write(p,arc)
    print('Verifying ZIP CRC',name,flush=True)
    with zipfile.ZipFile(tmp) as z:
        bad=z.testzip()
        if bad:raise RuntimeError('ZIP CRC failed: '+bad)
        count=len(z.infolist())
    tmp.replace(target);result={'file':target.name,'bytes':target.stat().st_size,'sha256':sha(target),'zipEntries':count,'crcVerified':True};print(json.dumps(result,ensure_ascii=False),flush=True);return result
results=[];selected=set(sys.argv[1:] or ['team','source'])
if 'team' in selected:
    src=OUT/'团队便携版';results.append(archive(f'快速找界面-{VERSION}-团队便携版-Windows-x64.zip',[(p,pathlib.Path('快速找界面团队版')/p.relative_to(src)) for p in sorted(src.rglob('*')) if not any(n in p.relative_to(src).parts for n in ['server-data','logs'])]))
if 'program' in selected:
    src=OUT/'win-unpacked';results.append(archive(f'快速找界面-{VERSION}-Windows-x64.zip',[(p,pathlib.Path('快速找界面')/p.relative_to(src)) for p in sorted(src.rglob('*'))]))
if 'models' in selected:
    src=ROOT/'models';results.append(archive('快速找界面-模型包.zip',[(p,pathlib.Path('模型包')/p.relative_to(src)) for p in sorted(src.rglob('*'))]))
if 'source' in selected:
    files=[]
    for folder in ['src','public','assets','desktop','server','shared','worker','scripts','tests','demo','artifacts','docs','licenses']:
        for p in sorted((ROOT/folder).rglob('*')):
            if p.is_file() and not p.name.endswith('failure.png') and p.name not in {'electron-ai-e2e.json','desktop-image-search.png'}:files.append((p,pathlib.Path('快速找界面源码')/p.relative_to(ROOT)))
    for name in ['README.md','THIRD_PARTY_NOTICES.md','package.json','package-lock.json','tsconfig.json','vite.config.ts','index.html','web.html','.gitignore','启动团队服务器.ps1','启动团队服务器.cmd','停止团队服务器.ps1','停止团队服务器.cmd']:
        files.append((ROOT/name,pathlib.Path('快速找界面源码')/name))
    results.append(archive(f'快速找界面-{VERSION}-源码与测试.zip',files))
manifest_path=OUT/'交付校验.json'
previous=json.loads(manifest_path.read_text(encoding='utf8')) if manifest_path.exists() else []
manifest_path.write_text(json.dumps(list({r['file']:r for r in previous+results}.values()),ensure_ascii=False,indent=2),encoding='utf8')
