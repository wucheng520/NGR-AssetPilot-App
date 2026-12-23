"""NVIDIA TensorRT-RTX encoder backend. No torch/transformers import at runtime.
Uses the official CUDA driver bindings and TensorRT-RTX native Python API.
"""
import pathlib,json,hashlib,threading,os
import numpy as np
from PIL import Image,ImageOps

def checked(result):
    if int(result[0])!=0:raise RuntimeError('NVIDIA CUDA 调用失败：'+str(result[0]))
    return result[1] if len(result)==2 else result[1:]

class Session:
    def __init__(self,file,cache):
        import tensorrt_rtx as trt
        from cuda.bindings import driver as cu
        self.cu=cu;self.trt=trt;self.alloc=[];self.outputs={};self.inputs={}
        checked(cu.cuInit(0));self.primary=checked(cu.cuDevicePrimaryCtxRetain(0));checked(cu.cuCtxSetCurrent(self.primary))
        self.stream=checked(cu.cuStreamCreate(cu.CUstream_flags.CU_STREAM_DEFAULT))
        self.logger=trt.Logger(trt.Logger.ERROR);self.runtime=trt.Runtime(self.logger)
        self.engine=self.runtime.deserialize_cuda_engine(pathlib.Path(file).read_bytes())
        if self.engine is None:raise RuntimeError('RTX 模型与当前显卡、驱动或运行库不兼容')
        self.config=self.engine.create_runtime_config();self.cache=self.config.create_runtime_cache();self.cache_file=pathlib.Path(cache)
        if self.cache_file.exists():
            try:self.cache.deserialize(self.cache_file.read_bytes())
            except Exception:pass
        self.config.set_runtime_cache(self.cache)
        self.context=self.engine.create_execution_context(self.config)
        if self.context is None:raise RuntimeError('无法在 NVIDIA 显卡上创建推理上下文')
        for i in range(self.engine.num_io_tensors):
            name=self.engine.get_tensor_name(i);shape=tuple(self.context.get_tensor_shape(name));dtype=trt.nptype(self.engine.get_tensor_dtype(name))
            if any(s<=0 for s in shape):raise RuntimeError('RTX 模型尺寸尚未固定')
            host=np.empty(shape,dtype=dtype);device=checked(cu.cuMemAlloc(host.nbytes));self.alloc.append(device)
            if not self.context.set_tensor_address(name,int(device)):raise RuntimeError('无法绑定 RTX 推理缓冲区')
            target=self.inputs if self.engine.get_tensor_mode(name)==trt.TensorIOMode.INPUT else self.outputs
            target[name]=(host,device)
    def run(self,values):
        cu=self.cu;checked(cu.cuCtxSetCurrent(self.primary))
        for name,(host,device) in self.inputs.items():
            np.copyto(host,values[name],casting='same_kind');checked(cu.cuMemcpyHtoD(device,host.ctypes.data,host.nbytes))
        if not self.context.execute_async_v3(stream_handle=int(self.stream)):raise RuntimeError('RTX 推理执行失败')
        checked(cu.cuStreamSynchronize(self.stream))
        output=[]
        for host,device in self.outputs.values():
            checked(cu.cuMemcpyDtoH(host.ctypes.data,device,host.nbytes));output.append(host.copy())
        self.cache_file.parent.mkdir(parents=True,exist_ok=True)
        if not self.cache_file.exists():
            try:
                tmp=self.cache_file.with_suffix('.tmp');tmp.write_bytes(bytes(self.cache.serialize()));os.replace(tmp,self.cache_file)
            except Exception:pass
        return output[0]
    def close(self):
        if getattr(self,'closed',False):return
        self.closed=True
        checked(self.cu.cuCtxSetCurrent(self.primary))
        self.context=None;self.engine=None;self.runtime=None
        for d in self.alloc:self.cu.cuMemFree(d)
        self.alloc=[];self.cu.cuStreamDestroy(self.stream);self.cu.cuDevicePrimaryCtxRelease(0)

def image_input(image,kind):
    image=ImageOps.exif_transpose(image).convert('RGB')
    if kind=='clip':
        image=image.resize((224,224),Image.Resampling.BICUBIC);mean=[.48145466,.4578275,.40821073];std=[.26862954,.26130258,.27577711]
    else:
        w,h=image.size
        size=(256,int(256*h/w)) if w<h else (int(256*w/h),256)
        image=image.resize(size,Image.Resampling.BICUBIC);w,h=image.size
        left=(w-224)//2;top=(h-224)//2;image=image.crop((left,top,left+224,top+224));mean=[.485,.456,.406];std=[.229,.224,.225]
    pixels=np.asarray(image).astype(np.float32)/np.float32(255)
    pixels=(pixels-np.array(mean,dtype=np.float32))/np.array(std,dtype=np.float32)
    return np.ascontiguousarray(pixels.transpose(2,0,1)[None])

def make_engine(Base,emit):
    class RTXEngine(Base):
        def load(self,root,cache):
            self.pause(join=True)
            for session in getattr(self,'sessions',{}).values():session.close()
            self.clip=None
            import lancedb,tensorrt_rtx as trt
            from tokenizers import BertWordPieceTokenizer
            root=pathlib.Path(root);manifest=json.loads((root/'manifest.json').read_text(encoding='utf8'))
            if manifest.get('backend')!='tensorrt-rtx':raise RuntimeError('此推理运行时需要 TensorRT for RTX 模型包')
            if manifest.get('runtimeVersion')!=trt.__version__:raise RuntimeError('RTX 模型包与推理运行库版本不一致')
            for item in manifest['engines']:
                file=(root/item['file']).resolve()
                if not file.is_relative_to(root.resolve()) or file.stat().st_size!=item['size']:raise RuntimeError('RTX 模型文件缺失或长度不符')
                with file.open('rb') as src:
                    if hashlib.file_digest(src,'sha256').hexdigest()!=item['sha256']:raise RuntimeError('RTX 模型校验失败')
            self.model_id=manifest['id'];revision=hashlib.sha256((root/'manifest.json').read_bytes()).hexdigest()[:20]
            self.cache=pathlib.Path(cache)/self.model_id/revision;self.cache.mkdir(parents=True,exist_ok=True)
            self.sessions={}
            for item in manifest['engines']:
                emit({'event':'progress','phase':'准备 RTX 显卡缓存 · '+item['name'],'done':len(self.sessions),'total':3})
                self.sessions[item['name']]=Session(root/item['file'],self.cache/'gpu'/str(trt.__version__)/(item['name']+'.cache'))
            self.tokenizer=BertWordPieceTokenizer(str(root/'chinese-clip/vocab.txt'),lowercase=True)
            self.tokenizer.enable_truncation(max_length=52);self.tokenizer.enable_padding(length=52,pad_id=0,pad_token='[PAD]')
            self.db=lancedb.connect(str(self.cache));self.table=self.db.open_table('images') if 'images' in self.db.table_names() else None
            self.indexed=set(self.table.to_arrow().column('hash').to_pylist()) if self.table else set()
            self.device='cuda';self.clip=True;self.dino=True
            return {'ready':True,'device':'cuda','backend':'TensorRT for RTX','runtimeVersion':trt.__version__,'modelId':self.model_id,'indexed':len(self.indexed)}
        def encode(self,image=None,text=None):
            with self.infer_lock:
                if text is not None:
                    token=self.tokenizer.encode(text)
                    values={name:np.array([v],dtype=np.int64) for name,v in [('input_ids',token.ids),('attention_mask',token.attention_mask),('token_type_ids',token.type_ids)]}
                    y=self.sessions['clip-text'].run(values)[0].astype(np.float32);return (y/np.linalg.norm(y)).tolist(),None
                if not isinstance(image,Image.Image):image=Image.open(image)
                vectors=[self.sessions[name].run({'pixel_values':image_input(image,kind)})[0].astype(np.float32) for name,kind in [('clip-image','clip'),('dino-image','dino')]]
                return tuple((v/np.linalg.norm(v)).tolist() for v in vectors)
    return RTXEngine()
