"""Bundle official embeddable Python and runtime-only wheels for TensorRT-RTX."""
import pathlib,subprocess,sys,zipfile,shutil,json,hashlib,importlib.metadata as md,argparse
from packaging.requirements import Requirement
ROOT=pathlib.Path(__file__).resolve().parents[1]
# The desktop uses only local LanceDB tables and Arrow IPC, never to_lance(),
# directory namespaces, Arrow Flight servers or Substrait plans. Keep the
# original libraries unmodified, and record this application-specific subset.
EXCLUDED={'pylance':'Only used by optional to_lance/directory-namespace APIs, not exposed by this desktop'}
DEV_DIRS={'tests','test','benchmarks','examples','include','cmake','__pycache__'}
DEV_SUFFIXES={'.pyc','.lib','.pdb','.h','.hpp','.hxx','.cuh','.pxd','.pxi','.pyx','.cpp','.cc','.c'}
def excluded_file(rel):
    if any(part.lower() in DEV_DIRS for part in rel.parts) or rel.suffix.lower() in DEV_SUFFIXES:return True
    if rel.parts[0]=='pyarrow' and (rel.name in {'arrow_flight.dll','arrow_substrait.dll','flight.py','substrait.py'} or rel.name.startswith(('_flight.','_substrait.'))):return True
    return False
def main():
    p=argparse.ArgumentParser();p.add_argument('--output',default='.local/rtx-worker');a=p.parse_args();dest=pathlib.Path(a.output).resolve()
    if dest.exists():raise RuntimeError('Use a fresh runtime directory')
    archive=ROOT/'.local/python-3.12.10-embed-amd64.zip'
    if not archive.exists():subprocess.run(['curl.exe','--fail','-L','--retry','3','-o',str(archive),'https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip'],check=True)
    with zipfile.ZipFile(archive) as z:
        if z.testzip():raise RuntimeError('Python archive CRC failed')
        z.extractall(dest)
    (dest/'python312._pth').write_text('python312.zip\n.\nLib/site-packages\nimport site\n',encoding='utf8')
    site=dest/'Lib/site-packages';site.mkdir(parents=True)
    queue=['tensorrt-rtx','cuda-bindings','lancedb','Pillow','numpy','tokenizers'];seen=set();packages=[];excluded=[];omitted_bytes=0;omitted_files=0
    while queue:
        name=queue.pop();dist=md.distribution(name);normalized=dist.metadata['Name'].lower().replace('_','-')
        if normalized in seen:continue
        if normalized in ['torch','transformers']:raise RuntimeError('Training framework leaked into runtime')
        seen.add(normalized)
        if normalized in EXCLUDED:
            excluded.append({'name':dist.metadata['Name'],'version':dist.version,'reason':EXCLUDED[normalized]});continue
        print('Bundling',dist.metadata['Name'],dist.version,flush=True);source_root=pathlib.Path(dist.locate_file('')).resolve()
        for entry in dist.files or []:
            source=pathlib.Path(dist.locate_file(entry)).resolve()
            if not source.is_relative_to(source_root) or not source.is_file():continue
            rel=source.relative_to(source_root)
            if excluded_file(rel):omitted_bytes+=source.stat().st_size;omitted_files+=1;continue
            target=site/rel;target.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(source,target)
        packages.append({'name':dist.metadata['Name'],'version':dist.version})
        for raw in dist.requires or []:
            req=Requirement(raw)
            if req.marker is None or req.marker.evaluate({'extra':''}):queue.append(req.name)
    for name in ['main.py','features.py','rtx_backend.py']:shutil.copy2(ROOT/'worker'/name,dest/name)
    manifest={'python':'3.12.10','backend':'tensorrt-rtx','profile':'desktop-local-ipc','packages':packages,'excludedPackages':excluded,'omittedDevelopmentAndOptionalFiles':{'files':omitted_files,'bytes':omitted_bytes},'pythonArchiveSHA256':hashlib.file_digest(archive.open('rb'),'sha256').hexdigest()}
    manifest['windowsDllSearch']='Fixed sys.prefix/Lib/site-packages/tensorrt_rtx_libs; retained add_dll_directory handle; no PATH changes'
    manifest['workerCodeSHA256']={name:hashlib.sha256((dest/name).read_bytes()).hexdigest() for name in ['main.py','features.py','rtx_backend.py']}
    (dest/'runtime-manifest.json').write_text(json.dumps(manifest,indent=2),encoding='utf8')
    subprocess.run([str(dest/'python.exe'),'-B','-I','-c','import tensorrt_rtx,lancedb,tokenizers; from cuda.bindings import driver; print(tensorrt_rtx.__version__,driver.cuInit(0))'],check=True)
    print('Runtime bytes',sum(f.stat().st_size for f in dest.rglob('*') if f.is_file()),flush=True)
if __name__=='__main__':main()
