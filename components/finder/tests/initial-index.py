"""Measure a fresh 60-image index with the bundled interpreter and runtime."""
import pathlib,tempfile,importlib.util,time,json
ROOT=pathlib.Path(__file__).resolve().parents[1]
source=ROOT/'release/win-unpacked/resources/worker/main.py'
spec=importlib.util.spec_from_file_location('initial_index_engine',source)
module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
cache=tempfile.mkdtemp(prefix='quick-first-index-')
engine=module.Engine();start=time.perf_counter()
state=engine.load(str(ROOT/'models'),cache)
load=time.perf_counter()-start
assert state['indexed']==0
entries=[{'hash':p.stem,'path':str(p)} for p in (ROOT/'demo/library/assets').glob('*.png')]
start=time.perf_counter();engine.index(entries);engine.index_thread.join();elapsed=time.perf_counter()-start
assert engine.done==len(entries)==60
report={'success':True,'bundledRuntime':True,'freshCache':True,'device':state['device'],'images':60,'modelLoadSeconds':load,'initialIndexSeconds':elapsed,'imagesPerSecond':60/elapsed,'boundary':'60 self-created demonstration PNGs, no existing vectors. Not 50000 distinct image encoding.'}
(ROOT/'artifacts/initial-index.json').write_text(json.dumps(report,indent=2),encoding='utf8')
print(json.dumps(report,indent=2))
