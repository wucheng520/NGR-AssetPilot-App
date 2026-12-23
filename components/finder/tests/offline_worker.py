"""Verify bundled runtime and local inference with socket connects denied in this process."""
import pathlib,importlib.util,socket,json,time
ROOT=pathlib.Path(__file__).resolve().parents[1]
runtime=ROOT/'release/win-unpacked/resources/worker/main.py'
if not runtime.exists():runtime=ROOT/'worker-dist/main.py'
original_connect=socket.socket.connect
attempts=[]
def guarded(self,address):
    if isinstance(address,tuple) and address[0] in ('127.0.0.1','::1','localhost'):return original_connect(self,address)
    attempts.append(str(address));raise RuntimeError('External network denied by offline acceptance test')
socket.socket.connect=guarded
spec=importlib.util.spec_from_file_location('offline_engine',runtime);module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
engine=module.Engine();start=time.perf_counter();status=engine.load(str(ROOT/'models'),str(ROOT/'.local/offline-worker'))
image=next((ROOT/'demo/library/assets').glob('*.png'));engine.index([{'hash':image.stem,'path':str(image)}]);engine.index_thread.join();query=engine.query(image=str(image),allowed=[image.stem]);assert query['matches'][0]['hash']==image.stem
semantic=engine.query(text='游戏背包界面',allowed=[image.stem]);assert semantic['matches']
assert not attempts,attempts
report={'success':True,'network':'Non-loopback Python socket connects denied; loopback allowed for Windows asyncio. Not a host firewall test.','externalAttempts':attempts,'bundledRuntime':True,'device':status['device'],'imageQueryMs':query['ms'],'textQueryMs':semantic['ms'],'totalSeconds':time.perf_counter()-start}
(ROOT/'artifacts/offline-runtime.json').write_text(json.dumps(report,indent=2),encoding='utf8');print(json.dumps(report,indent=2))
