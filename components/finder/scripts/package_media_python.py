"""Extend the existing portable inference runtime with verified media decoders.
General development dependencies are installed in the system Python first.
"""
import importlib.metadata as md, pathlib, shutil, json, subprocess
from packaging.requirements import Requirement
root=pathlib.Path(__file__).resolve().parents[1];dest=root/'worker-dist';site=dest/'Lib/site-packages'
manifest_path=dest/'runtime-manifest.json';manifest=json.loads(manifest_path.read_text());packages={p['name'].lower().replace('_','-'):p for p in manifest['packages']}
queue=['rawpy','psd-tools'];seen=set()
while queue:
    name=queue.pop();dist=md.distribution(name);key=dist.metadata['Name'].lower().replace('_','-')
    if key in seen:continue
    seen.add(key)
    if key not in packages:
        source_root=pathlib.Path(dist.locate_file('')).resolve()
        for item in dist.files or []:
            source=pathlib.Path(dist.locate_file(item)).resolve()
            if not source.is_relative_to(source_root) or not source.is_file() or '__pycache__' in source.parts or source.suffix=='.pyc':continue
            target=site/source.relative_to(source_root);target.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(source,target)
        packages[key]={'name':dist.metadata['Name'],'version':dist.version};print('Added',key,dist.version,flush=True)
    for spec in dist.requires or []:
        r=Requirement(spec)
        if r.marker is not None and not r.marker.evaluate({'extra':''}):continue
        existing=packages.get(r.name.lower().replace('_','-'))
        if existing and existing['version'] not in r.specifier:raise RuntimeError('Existing portable dependency is incompatible: '+spec)
        queue.append(r.name)
manifest['packages']=list(packages.values());manifest_path.write_text(json.dumps(manifest,ensure_ascii=False,indent=2),encoding='utf-8')
subprocess.run([str(dest/'python.exe'),'-I','-c','import rawpy,psd_tools,attrs; print("Portable RAW/PSD decoders ready")'],check=True)
