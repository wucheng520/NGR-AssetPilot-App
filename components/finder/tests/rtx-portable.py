"""Run with the distributed Python, without system packages or networking."""
import sys,pathlib,json,tempfile,time,socket,hashlib,importlib.util
for name in ['torch','transformers','onnx']:assert importlib.util.find_spec(name) is None,name
original_connect=socket.socket.connect
def offline_connect(self,address):
    if isinstance(address,tuple) and address[0] in ['127.0.0.1','::1','localhost']:return original_connect(self,address)
    raise AssertionError('External network access forbidden')
socket.socket.connect=offline_connect
from main import Engine
from rtx_backend import make_engine
import features
model=pathlib.Path(sys.argv[1]);image=pathlib.Path(sys.argv[2]);output=pathlib.Path(sys.argv[3]);tmp=pathlib.Path(tempfile.mkdtemp(prefix='qif-rtx-portable-'))
manifest=json.loads((model/'manifest.json').read_text(encoding='utf8'));space=hashlib.sha256((json.dumps(manifest,ensure_ascii=False,separators=(',',':'))+'\n'+features.PREPROCESS).encode()).hexdigest()
h=hashlib.sha256(image.read_bytes()).hexdigest();entry={'hash':h,'path':str(image)}
a=make_engine(Engine,lambda e:print(e,flush=True));a.load(model,tmp/'A');a.index([entry]);a.index_thread.join(120);assert not a.index_thread.is_alive();assert a.asset_encodes==1
export=features.execute(a,'feature_export',{'space':space,'hashes':[h],'directory':str(tmp/'features')});assert len(export['files'])==1
for s in a.sessions.values():s.close()
b=make_engine(Engine,lambda e:print(e,flush=True));loaded=b.load(model,tmp/'B')
features.execute(b,'feature_import',{'space':space,'files':export['files']});b.index([entry]);b.index_thread.join(120);assert b.asset_encodes==0
q=b.query(image=str(image),allowed=[h]);assert q['matches'][0]['hash']==h
t=b.query(text='背包系统',allowed=[h]);assert t['matches'][0]['hash']==h
assert b.query_encodes==2
assert 'torch' not in sys.modules and 'transformers' not in sys.modules
result={'python':sys.executable,'modelId':loaded['modelId'],'backend':loaded['backend'],'offline':True,'torchAbsent':True,'assetEncodesA':a.asset_encodes,'assetEncodesB':b.asset_encodes,'importedB':b.import_count,'queryEncodesB':b.query_encodes,'imageQueryMs':q['ms'],'textQueryMs':t['ms'],'fixtureOnly':True}
output.parent.mkdir(parents=True,exist_ok=True);output.write_text(json.dumps(result,indent=2),encoding='utf8');print(json.dumps(result),flush=True)
for s in b.sessions.values():s.close()
