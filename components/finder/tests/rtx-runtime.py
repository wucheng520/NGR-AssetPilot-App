import sys,pathlib,json,tempfile,time,gc,os
os.environ.update(HF_HUB_OFFLINE='1',TRANSFORMERS_OFFLINE='1')
ROOT=pathlib.Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT/'worker'))
import numpy as np
from PIL import Image
from main import Engine
from rtx_backend import make_engine,image_input
texts=['背包系统','装备强化界面','任务列表','地图传送','商城购买道具','测试 GM UI_Inventory_Main']
images=sorted((ROOT/'demo/library/assets').glob('*'))[:10]
images+=sorted((ROOT/'demo/queries').glob('*crop*'))[:2]
temp=pathlib.Path(tempfile.mkdtemp(prefix='qif-rtx-'))
base=Engine();base.load(ROOT/'models',temp/'base');reference={};preprocess=[]
for file in images:
    reference[str(file)]=base.encode(image=str(file))
    im=Image.open(file).convert('RGB')
    for kind,processor in [('clip',base.cp),('dino',base.dp)]:
        expected=processor(images=im,return_tensors='np')['pixel_values']
        err=float(np.max(np.abs(expected-image_input(im,kind))));assert err<1e-6,(kind,err)
        preprocess.append(err)
for text in texts:reference[text]=base.encode(text=text)
base.pause(join=True);base.clip=None;base.dino=None;gc.collect()
import torch;torch.cuda.empty_cache()
events=[];rtx=make_engine(Engine,lambda e:print(e,flush=True));started=time.monotonic();loaded=rtx.load(ROOT/'.local/rtx-model',temp/'rtx');cold=time.monotonic()-started
errors=[];timings=[];actual={}
for file in images:
    started=time.monotonic();vectors=rtx.encode(image=str(file));timings.append(time.monotonic()-started);actual[str(file)]=vectors
    for label,a,b in zip(['clip','dino'],reference[str(file)],vectors):
        cosine=float(np.dot(a,b)/(np.linalg.norm(a)*np.linalg.norm(b)));maximum=float(np.max(np.abs(np.array(a)-b)))
        errors.append({'sample':file.name,'model':label,'cosine':cosine,'maxAbs':maximum});assert cosine>.9999,(file.name,label,cosine)
for text in texts:
    a=reference[text][0];b=rtx.encode(text=text)[0];cosine=float(np.dot(a,b)/(np.linalg.norm(a)*np.linalg.norm(b)));errors.append({'text':text,'cosine':cosine});assert cosine>.9999,(text,cosine)
# Compare image-to-image candidate order, including self-match.
same_top1=0;top5=[]
for file in images:
    name=str(file);base_scores=[];rtx_scores=[]
    for candidate in images:
        key=str(candidate)
        base_scores.append(float(np.dot(reference[name][0],reference[key][0])))
        rtx_scores.append(float(np.dot(actual[name][0],actual[key][0])))
    x=np.argsort(base_scores)[::-1];y=np.argsort(rtx_scores)[::-1];same_top1+=int(x[0]==y[0]);top5.append(len(set(x[:5])&set(y[:5]))/5)
result={'device':loaded,'samples':len(images),'texts':len(texts),'preprocessMaxAbs':max(preprocess),'coldLoadSeconds':cold,'imageP95Seconds':float(np.percentile(timings[1:],95)),'sameTop1':same_top1,'top5OverlapMean':float(np.mean(top5)),'comparisons':errors,'scope':'Synthetic fixture equivalence only. RTX 40/50 and real-project accuracy remain unverified.'}
assert same_top1==len(images)
out=ROOT/'artifacts/0.6.0';out.mkdir(parents=True,exist_ok=True);(out/'rtx-runtime.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf8');print(json.dumps(result,ensure_ascii=False),flush=True)
