"""Offline regression against the previous worker, including the SAME local database."""
import argparse,pathlib,sys,json,hashlib,socket,time,importlib.util
p=argparse.ArgumentParser();p.add_argument('--model',required=True);p.add_argument('--fixtures',required=True);p.add_argument('--cache',required=True);p.add_argument('--report',required=True);p.add_argument('--baseline');a=p.parse_args()
sys.path.insert(0,str(pathlib.Path(sys.executable).parent))
attempts=[];original=socket.socket.connect
def local_only(self,address):
    if isinstance(address,tuple) and address[0] in ['127.0.0.1','::1','localhost']:return original(self,address)
    attempts.append(str(address));raise AssertionError('External connection blocked')
socket.socket.connect=local_only
for name in ['torch','transformers','onnx']:assert importlib.util.find_spec(name) is None,name
from main import Engine
from rtx_backend import make_engine
import features,numpy as np,lancedb
fixtures=pathlib.Path(a.fixtures);files=sorted((fixtures/'library/assets').glob('*'))[:4]+sorted((fixtures/'queries').glob('*crop*'))[:2]
assert len(files)==6
entries=[{'hash':hashlib.sha256(f.read_bytes()).hexdigest(),'path':str(f.resolve())} for f in files];allowed=[e['hash'] for e in entries]
model=pathlib.Path(a.model);manifest=json.loads((model/'manifest.json').read_text(encoding='utf8'));space=hashlib.sha256((json.dumps(manifest,ensure_ascii=False,separators=(',',':'))+'\n'+features.PREPROCESS).encode()).hexdigest()
engine=make_engine(Engine,lambda e:None);loaded=engine.load(model,pathlib.Path(a.cache)/'database');engine.index(entries);engine.index_thread.join(120);assert not engine.index_thread.is_alive()
queries=[engine.query(image=str(f),allowed=allowed) for f in files]+[engine.query(text=t,allowed=allowed) for t in ['背包系统','装备强化界面','GM UI_Inventory_Main']]
vectors=[engine.encode(image=str(f)) for f in files];orders=[[m['hash'] for m in q['matches']] for q in queries]
assert not attempts,attempts
report={'success':True,'backend':loaded['backend'],'modelId':loaded['modelId'],'database':str(engine.cache),'assetEncodes':engine.asset_encodes,'queryEncodes':engine.query_encodes,'orders':orders,'vectors':vectors,'lanceImported':'lance' in sys.modules,'externalAttempts':attempts,'lancedbVersion':lancedb.__version__,'fixtureOnly':True}
exported=features.execute(engine,'feature_export',{'space':space,'hashes':allowed,'directory':str(pathlib.Path(a.cache)/'features')});assert len(exported['files'])==6
if a.baseline:
    old=json.loads(pathlib.Path(a.baseline).read_text(encoding='utf8'));assert engine.asset_encodes==0,'The previous local database must remain reusable';assert old['database']==report['database'];assert old['modelId']==loaded['modelId'];assert old['orders']==orders
    report['maxVectorDifference']=max(float(np.max(np.abs(np.array(left)-np.array(right)))) for before,after in zip(old['vectors'],vectors) for left,right in zip(before,after));assert report['maxVectorDifference']<1e-6
    assert importlib.util.find_spec('lance') is None
    assert not (pathlib.Path(sys.executable).parent/'Lib/site-packages/pyarrow/arrow_flight.dll').exists()
    assert 'lance' not in sys.modules
    # Restore Arrow features to a fresh query DB without re-encoding any image.
    engine.db=lancedb.connect(str(pathlib.Path(a.cache)/'imported-database'));engine.table=None;engine.indexed=set()
    features.execute(engine,'feature_import',{'space':space,'files':exported['files']});engine.index(entries);engine.index_thread.join(120)
    assert engine.asset_encodes==0 and engine.import_count==6
    restored=engine.query(image=str(files[0]),allowed=allowed);assert restored['matches'][0]['hash']==orders[0][0]
    assert len(engine.query(image=str(files[0]),allowed=allowed[:1])['matches'])==1
    report.update(previousDatabaseReused=True,importedFeatures=engine.import_count,noAssetReencoding=True,allowedFilter=True)
pathlib.Path(a.report).write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf8')
print(json.dumps({k:v for k,v in report.items() if k not in ['vectors','orders']},ensure_ascii=False),flush=True)
for session in engine.sessions.values():session.close()
