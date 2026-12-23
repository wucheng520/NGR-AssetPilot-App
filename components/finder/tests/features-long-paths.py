"""Actual Arrow round-trip under long Windows paths, without GPU/model inference."""
import sys,pathlib,tempfile,threading,json,hashlib,types
sys.path.insert(0,str(pathlib.Path(sys.argv[1] if len(sys.argv)>1 else 'worker').resolve()))
import features
import pyarrow as pa
root=pathlib.Path(tempfile.mkdtemp(prefix='qif-feature-long-'))
folder=root/('host-cache-'+'a'*110)/('b'*36)/'feature-stage'/('c'*64)
file=folder/('d'*64+'.arrow')
row={'hash':'d'*64,'clip':[1.0]+[0.0]*511,'dino':[1.0]+[0.0]*383}
class Table:
 def __init__(self,rows):self.rows=rows
 def search(self):return self
 def where(self,*args):return self
 def limit(self,*args):return self
 def to_list(self):return self.rows
 def add(self,rows):self.rows.extend(rows)
engine=types.SimpleNamespace(table=Table([row]),db_lock=threading.RLock(),indexed=set(),import_count=0)
old=pa.OSFile
pa.OSFile=lambda *a,**k:(_ for _ in ()).throw(AssertionError('native path-dependent OSFile must not be used'))
try:
 meta=features.write(file,row,'c'*64)
 assert features.read(file,meta['sha256'],'c'*64,'d'*64)==row
 exported=features.execute(engine,'feature_export',{'space':'c'*64,'hashes':['d'*64],'directory':str(folder)})
 target=types.SimpleNamespace(table=Table([]),db_lock=threading.RLock(),indexed=set(),import_count=0)
 result=features.execute(target,'feature_import',{'space':'c'*64,'files':exported['files']})
 assert result['imported']==1 and target.import_count==1
 assert features.execute(target,'feature_import',{'space':'c'*64,'files':exported['files']})['imported']==0
 try:features.read(file,'0'*64,'c'*64,'d'*64);raise AssertionError('checksum not checked')
 except ValueError:pass
 assert pathlib.Path(features.local_path(file)).read_bytes()
 print(json.dumps({'pathLength':len(str(file)),'roundTrip':True,'exportImport':True,'deduplication':True,'corruptionRejected':True,'nativeOSFileUnused':True,'gpuInference':False}))
finally:pa.OSFile=old
