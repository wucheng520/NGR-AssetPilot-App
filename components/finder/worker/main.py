"""Local JSON-lines inference worker. Never downloads models at runtime."""
import os
os.environ.update(HF_HUB_OFFLINE='1',TRANSFORMERS_OFFLINE='1',HF_HUB_DISABLE_TELEMETRY='1',TOKENIZERS_PARALLELISM='false')
import sys,json,hashlib,pathlib,threading,time,traceback,queue
# Keep the verified short junction prefix. NVIDIA's package resolves __file__ back
# to the long installation path, so register its fixed dependency folder explicitly.
_runtime_dll_handles=[]
if os.name=='nt' and hasattr(os,'add_dll_directory'):
    _rtx_dll_directory=pathlib.Path(sys.prefix)/'Lib'/'site-packages'/'tensorrt_rtx_libs'
    if _rtx_dll_directory.is_dir():
        _runtime_dll_handles.append(os.add_dll_directory(str(_rtx_dll_directory)))
sys.path.insert(0,str(pathlib.Path(__file__).absolute().parent))
sys.stdout.reconfigure(encoding='utf8');sys.stdin.reconfigure(encoding='utf8');sys.stderr.reconfigure(encoding='utf8')
write_lock=threading.Lock()
def emit(obj):
    with write_lock: print(json.dumps(obj,ensure_ascii=False),flush=True)
class Engine:
    def __init__(self):
        self.asset_encodes=0;self.query_encodes=0;self.import_count=0;self.foreground=threading.Event()
        self.clip=None;self.dino=None;self.model_id=None;self.db=None;self.table=None;self.stop=threading.Event();self.index_thread=None;self.infer_lock=threading.Lock();self.db_lock=threading.Lock();self.indexed=set();self.device='cpu';self.total=0;self.done=0
    def load(self,root,cache):
        self.pause(join=True)
        import torch, lancedb
        from transformers import ChineseCLIPModel,ChineseCLIPProcessor,AutoModel,AutoImageProcessor
        root=pathlib.Path(root);manifest=json.loads((root/'manifest.json').read_text(encoding='utf8'))
        emit({'event':'progress','phase':'验证模型文件','done':0,'total':1})
        for model in manifest['models']:
            for f in model['files']:
                p=(root/f['path']).resolve()
                if not p.is_relative_to(root.resolve()) or not p.is_file() or p.stat().st_size!=f['size']:raise RuntimeError('模型文件缺失或长度不符：'+f['path'])
                h=hashlib.sha256()
                with p.open('rb') as source:
                    for block in iter(lambda:source.read(4*1024*1024),b''):h.update(block)
                if h.hexdigest()!=f['sha256']:raise RuntimeError('模型文件校验失败：'+f['path'])
        self.device='cuda' if torch.cuda.is_available() else 'cpu';torch.set_num_threads(min(8,os.cpu_count() or 4))
        emit({'event':'progress','phase':'加载本地 AI · '+self.device,'done':0,'total':1})
        self.clip=ChineseCLIPModel.from_pretrained(root/'chinese-clip',local_files_only=True).eval().to(self.device)
        self.cp=ChineseCLIPProcessor.from_pretrained(root/'chinese-clip',local_files_only=True)
        self.dino=AutoModel.from_pretrained(root/'dinov2',local_files_only=True,trust_remote_code=False).eval().to(self.device)
        self.dp=AutoImageProcessor.from_pretrained(root/'dinov2',local_files_only=True,use_fast=False)
        self.model_id=manifest['id'];self.cache=pathlib.Path(cache)/self.model_id;self.cache.mkdir(parents=True,exist_ok=True)
        self.db=lancedb.connect(str(self.cache))
        self.table=self.db.open_table('images') if 'images' in self.db.table_names() else None
        self.indexed=set(self.table.to_arrow().column('hash').to_pylist()) if self.table else set()
        return {'ready':True,'device':self.device,'modelId':self.model_id,'indexed':len(self.indexed)}
    def select_index(self,cache=None):
        if self.clip is None:raise RuntimeError('AI 模型尚未加载')
        self.pause(join=True)
        if self.index_thread and self.index_thread.is_alive():
            raise RuntimeError('旧索引仍在停止，请重试')
        db=table=None
        indexed=set()
        if cache is not None:
            import lancedb
            location=pathlib.Path(cache)/self.model_id
            if self.index_revision:location=location/self.index_revision
            location.mkdir(parents=True,exist_ok=True)
            db=lancedb.connect(str(location))
            table=db.open_table('images') if 'images' in db.table_names() else None
            indexed=set(table.to_arrow().column('hash').to_pylist()) if table else set()
        with self.db_lock:
            self.db,self.table,self.indexed=db,table,indexed
            self.done=self.total=0
        return {'indexed':len(indexed)}
    def encode(self,image=None,text=None):
        import torch
        with self.infer_lock,torch.inference_mode():
            if text is not None:
                inp=self.cp(text=[text],padding=True,truncation=True,max_length=52,return_tensors='pt').to(self.device)
                feat=self.clip.get_text_features(**inp);return (feat/feat.norm(dim=-1,keepdim=True)).float().cpu().numpy()[0].tolist(),None
            from PIL import Image,ImageOps
            if not isinstance(image,Image.Image):image=Image.open(image)
            image=ImageOps.exif_transpose(image).convert('RGB')
            inp=self.cp(images=image,return_tensors='pt').to(self.device);a=self.clip.get_image_features(**inp);a=a/a.norm(dim=-1,keepdim=True)
            inp=self.dp(images=image,return_tensors='pt').to(self.device);b=self.dino(**inp).last_hidden_state[:,0];b=b/b.norm(dim=-1,keepdim=True)
            return a.float().cpu().numpy()[0].tolist(),b.float().cpu().numpy()[0].tolist()
    def index(self,entries):
        if self.clip is None:raise RuntimeError('请先选择完整的模型包')
        if self.db is None:raise RuntimeError('请先打开资料库索引')
        if self.index_thread and self.index_thread.is_alive():return {'running':True,'alreadyRunning':True}
        items={e['hash']:e['path'] for e in entries};self.stop.clear();self.total=len(items);self.done=sum(h in self.indexed for h in items)
        def run():
            errors=0
            try:
                for h,p in items.items():
                    if self.stop.is_set():break
                    if h in self.indexed:continue
                    try:
                        if hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()!=h:raise RuntimeError('图片校验不符，等待同步完成')
                        while self.foreground.is_set() and not self.stop.is_set():time.sleep(.05)
                        if self.stop.is_set():break
                        a,b=self.encode(image=p)
                        if self.stop.is_set():break
                        self.asset_encodes+=1
                        with self.db_lock:
                            import pyarrow as pa
                            row=[{'hash':h,'clip':a,'dino':b}]
                            if self.table is None:
                                schema=pa.schema([pa.field('hash',pa.string()),pa.field('clip',pa.list_(pa.float32(),512)),pa.field('dino',pa.list_(pa.float32(),384))])
                                self.table=self.db.create_table('images',data=pa.Table.from_pylist(row,schema=schema))
                            else:self.table.add(row)
                            self.indexed.add(h)
                        self.done+=1
                    except Exception as e:errors+=1;emit({'event':'index-error','hash':h,'message':str(e)})
                    emit({'event':'progress','phase':'建立图片索引','done':self.done,'total':self.total,'errors':errors})
            finally:emit({'event':'progress','phase':'已暂停' if self.stop.is_set() else ('索引完成' if not errors else '部分图片待重试'),'done':self.done,'total':self.total,'errors':errors})
        self.index_thread=threading.Thread(target=run,daemon=True);self.index_thread.start();return {'running':True,'done':self.done,'total':self.total}
    def pause(self,join=False):
        self.stop.set()
        if join and self.index_thread:self.index_thread.join(timeout=60)
        return {'paused':True}
    def query(self,text=None,image=None,allowed=None):
        if self.clip is None:raise RuntimeError('AI 模型尚未加载')
        if self.table is None:return {'matches':[],'ms':0,'empty':True}
        self.foreground.set()
        try:
            start=time.perf_counter();a,b=self.encode(image=image,text=text);self.query_encodes+=1
        finally:self.foreground.clear()
        allowed=set(allowed or []);ranks={};raw={}
        with self.db_lock:
            for column,vector,weight in [('clip',a,1),('dino',b,1.2)]:
                if vector is None:continue
                # Oversample for historical/deleted items, then filter to current assets.
                results=self.table.search(vector,vector_column_name=column).distance_type('cosine').limit(min(max(len(self.indexed),100),100000)).select(['hash','_distance']).to_list()
                kept=[r for r in results if r['hash'] in allowed][:100]
                for rank,r in enumerate(kept):
                    h=r['hash'];ranks[h]=ranks.get(h,0)+weight/(60+rank+1);raw.setdefault(h,{})[column]=1-r['_distance']
        return {'matches':[{'hash':h,'score':score,'similarities':raw[h]} for h,score in sorted(ranks.items(),key=lambda x:-x[1])[:100]],'ms':round((time.perf_counter()-start)*1000),'device':self.device}
engine=Engine()
def main():
    global engine
    emit({'event':'ready'})
    for line in sys.stdin:
        req={}
        try:
            req=json.loads(line);op=req['op'];args=req.get('args',{})
            if op=='load':
                manifest=json.loads((pathlib.Path(args['root'])/'manifest.json').read_text(encoding='utf8'))
                if manifest.get('backend')=='tensorrt-rtx' and engine.__class__.__name__!='RTXEngine':
                    engine.pause(join=True)
                    from rtx_backend import make_engine
                    engine=make_engine(Engine,emit)
                result=engine.load(**args)
                engine.index_revision=(hashlib.sha256((pathlib.Path(args['root'])/'manifest.json').read_bytes()).hexdigest()[:20]
                    if manifest.get('backend')=='tensorrt-rtx' else None)
            elif op=='select_index':result=engine.select_index(**args)
            elif op=='index':result=engine.index(**args)
            elif op=='query':result=engine.query(**args)
            elif op=='embed':
                if not engine.clip: raise RuntimeError('AI 模型尚未加载')
                data=text=None
                if 'text' in args:
                    text=args['text']
                else:
                    import base64, io
                    from PIL import Image
                    data=Image.open(io.BytesIO(base64.b64decode(args['imageBase64'],validate=True)))
                    if data.width*data.height>50_000_000: raise ValueError('图片超过 5000 万像素')
                foreground=not args.get('background',False)
                if foreground:engine.foreground.set()
                try:
                    clip,dino=engine.encode(image=data,text=text)
                finally:
                    if foreground:engine.foreground.clear()
                    if data is not None:data.close()
                result={'clip':clip,'dino':dino}
            elif op=='pause':result=engine.pause()
            elif op=='status':result={'ready':engine.clip is not None,'device':engine.device,'indexed':len(engine.indexed),'assetEncodes':engine.asset_encodes,'queryEncodes':engine.query_encodes,'imported':engine.import_count}
            elif op=='index_status':
                hashes=set(args.get('hashes',[]))
                with engine.db_lock:result={'done':len(hashes.intersection(engine.indexed)),'total':len(hashes)}
            elif op.startswith('feature_'):
                import features
                if op=='feature_open':
                    import lancedb
                    engine.db=lancedb.connect(str(pathlib.Path(args['cache'])/args['modelId']))
                    engine.table=engine.db.open_table('images') if 'images' in engine.db.table_names() else None
                    engine.indexed=set(engine.table.to_arrow().column('hash').to_pylist()) if engine.table else set()
                    result={'indexed':len(engine.indexed)}
                else:result=features.execute(engine,op,args)
            elif op=='quit':engine.pause(join=True);break
            else:raise ValueError('未知操作')
            emit({'id':req['id'],'result':result})
        except Exception as e:emit({'id':req.get('id'),'error':str(e)});traceback.print_exc(file=sys.stderr)
if __name__=='__main__':main()
