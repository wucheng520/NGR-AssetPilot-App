"""Export the existing encoders using PyTorch ONNX and NVIDIA TensorRT-RTX APIs.
Training/export dependencies stay on the developer PC, never in the runtime.
"""
import os
os.environ.update(HF_HUB_OFFLINE='1',TRANSFORMERS_OFFLINE='1',HF_HUB_DISABLE_TELEMETRY='1')
import pathlib,json,time,hashlib,shutil,argparse
import torch
from transformers import ChineseCLIPModel,AutoModel

class Vision(torch.nn.Module):
    def __init__(self,m):super().__init__();self.m=m
    def forward(self,pixel_values):
        y=self.m.get_image_features(pixel_values=pixel_values)
        return y/y.norm(dim=-1,keepdim=True)
class Text(torch.nn.Module):
    def __init__(self,m):super().__init__();self.m=m
    def forward(self,input_ids,attention_mask,token_type_ids):
        y=self.m.get_text_features(input_ids=input_ids,attention_mask=attention_mask,token_type_ids=token_type_ids)
        return y/y.norm(dim=-1,keepdim=True)
class Dino(torch.nn.Module):
    def __init__(self,m):super().__init__();self.m=m
    def forward(self,pixel_values):
        y=self.m(pixel_values=pixel_values).last_hidden_state[:,0]
        return y/y.norm(dim=-1,keepdim=True)

def main():
    p=argparse.ArgumentParser();p.add_argument('--source',default='models');p.add_argument('--output',default='.local/rtx-model');a=p.parse_args()
    source=pathlib.Path(a.source).resolve();dest=pathlib.Path(a.output).resolve();dest.mkdir(parents=True,exist_ok=True)
    torch.set_num_threads(8)
    clip=ChineseCLIPModel.from_pretrained(source/'chinese-clip',local_files_only=True,attn_implementation='eager').eval()
    dino=AutoModel.from_pretrained(source/'dinov2',local_files_only=True,attn_implementation='eager').eval()
    models=[('clip-image',Vision(clip),(torch.zeros(1,3,224,224),),['pixel_values']),('clip-text',Text(clip),(torch.ones(1,52,dtype=torch.int64),torch.ones(1,52,dtype=torch.int64),torch.zeros(1,52,dtype=torch.int64)),['input_ids','attention_mask','token_type_ids']),('dino-image',Dino(dino),(torch.zeros(1,3,224,224),),['pixel_values'])]
    import tensorrt_rtx as trt
    logger=trt.Logger(trt.Logger.WARNING);results=[]
    for name,model,inputs,names in models:
        onnx=dest/(name+'.onnx');engine=dest/(name+'.trt');started=time.monotonic()
        if not onnx.exists():
            print('Exporting',name,flush=True)
            with torch.inference_mode():torch.onnx.export(model,inputs,str(onnx),input_names=names,output_names=['embedding'],opset_version=17,dynamo=False)
        if not engine.exists():
            print('Building RTX engine',name,flush=True)
            builder=trt.Builder(logger);network=builder.create_network(1<<int(trt.NetworkDefinitionCreationFlag.STRONGLY_TYPED));parser=trt.OnnxParser(network,logger)
            # NVIDIA's Windows parser uses an ANSI file path; bytes also work in Chinese project paths.
            if not parser.parse(onnx.read_bytes()):raise RuntimeError('\n'.join(str(parser.get_error(i)) for i in range(parser.num_errors)))
            config=builder.create_builder_config()
            serialized=builder.build_serialized_network(network,config)
            if serialized is None:raise RuntimeError('TensorRT-RTX engine build failed: '+name)
            engine.write_bytes(bytes(serialized))
        print('Ready',name,engine.stat().st_size,'bytes',round(time.monotonic()-started,2),'s',flush=True)
        results.append({'name':name,'file':engine.name,'size':engine.stat().st_size,'sha256':hashlib.file_digest(engine.open('rb'),'sha256').hexdigest()})
    tokenizer=dest/'chinese-clip';tokenizer.mkdir(exist_ok=True)
    for f in (source/'chinese-clip').iterdir():
        if f.suffix in ['.json','.txt'] and f.name!='config.json':shutil.copy2(f,tokenizer/f.name)
    shutil.copy2(source/'dinov2/preprocessor_config.json',dest/'dino-preprocessor.json')
    for f in source.glob('*LICENSE*'):shutil.copy2(f,dest/f.name)
    original=json.loads((source/'manifest.json').read_text(encoding='utf8'))
    manifest={'format':1,'id':'rtx-fp32-'+original['id'],'backend':'tensorrt-rtx','runtimeVersion':trt.__version__,'precision':'fp32','sourceModel':original['id'],'textLength':52,'preprocess':'qif-exif-rgb-clip224-dino224-v1','engines':results,'models':[{'name':'rtx','files':[{'path':r['file'],'size':r['size'],'sha256':r['sha256']} for r in results]}]}
    (dest/'manifest.json').write_text(json.dumps(manifest,indent=2),encoding='utf8')
    print('Manifest written',dest,flush=True)
if __name__=='__main__':main()
