"""Bundle the official Windows embeddable Python with the already verified wheels.
Development uses the system Python; this runtime is only a redistributable artifact.
https://docs.python.org/3.12/using/windows.html#the-embeddable-package
"""
import pathlib,subprocess,sys,zipfile,shutil,json,hashlib,importlib.metadata as md
from packaging.requirements import Requirement
ROOT=pathlib.Path(__file__).resolve().parents[1];DEST=ROOT/'worker-dist'
if DEST.exists():raise RuntimeError('worker-dist exists; preserve or rename before a complete rebuild')
version='3.12.10';archive=ROOT/'.local'/f'python-{version}-embed-amd64.zip';archive.parent.mkdir(exist_ok=True)
if not archive.exists():subprocess.run(['curl.exe','--noproxy','*','--fail','-L','--retry','3','--max-time','180','-sS','-o',str(archive),f'https://www.python.org/ftp/python/{version}/python-{version}-embed-amd64.zip'],check=True)
with zipfile.ZipFile(archive) as z:
    if z.testzip():raise RuntimeError('Python archive CRC check failed')
    z.extractall(DEST)
(DEST/'python312._pth').write_text('python312.zip\n.\nLib/site-packages\nimport site\n',encoding='utf8')
site=DEST/'Lib/site-packages';site.mkdir(parents=True)
queue=['torch','transformers','lancedb','Pillow','numpy','safetensors','rawpy','psd-tools'];seen=set();packages=[]
while queue:
    name=queue.pop();dist=md.distribution(name);normalized=dist.metadata['Name'].lower().replace('_','-')
    if normalized in seen:continue
    seen.add(normalized);print('Bundling',dist.metadata['Name'],dist.version,flush=True)
    source_root=pathlib.Path(dist.locate_file('')).resolve()
    for entry in dist.files or []:
        source=pathlib.Path(dist.locate_file(entry)).resolve()
        if not source.is_relative_to(source_root) or not source.is_file():continue
        relative=source.relative_to(source_root)
        # Headers/static libraries are for building C++ extensions, not this inference worker.
        if '__pycache__' in relative.parts or relative.suffix.lower() in {'.pyc','.lib','.pdb','.h','.hpp','.hxx','.cuh'}:continue
        target=site/relative;target.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(source,target)
    packages.append({'name':dist.metadata['Name'],'version':dist.version})
    for raw in dist.requires or []:
        requirement=Requirement(raw)
        if requirement.marker is None or requirement.marker.evaluate({'extra':''}):queue.append(requirement.name)
shutil.copy2(ROOT/'worker/main.py',DEST/'main.py')
shutil.copy2(ROOT/'worker/features.py',DEST/'features.py')
manifest={'python':version,'pythonSource':f'https://www.python.org/ftp/python/{version}/python-{version}-embed-amd64.zip','pythonArchiveSHA256':hashlib.sha256(archive.read_bytes()).hexdigest(),'packages':packages,'workerSHA256':hashlib.sha256((DEST/'main.py').read_bytes()).hexdigest()}
(DEST/'runtime-manifest.json').write_text(json.dumps(manifest,indent=2),encoding='utf8')
subprocess.run([str(DEST/'python.exe'),'-I','-c','import torch,transformers,lancedb; print(torch.__version__, torch.cuda.is_available()); from transformers import ChineseCLIPModel, ChineseCLIPProcessor, AutoImageProcessor'],check=True)
print('Portable Python runtime validated:',DEST,flush=True)
