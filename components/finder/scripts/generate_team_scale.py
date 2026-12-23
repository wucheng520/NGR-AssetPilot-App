"""Synthetic load fixture only: 50,000 distinct PNG files and random unit vectors.
These vectors must never be used as retrieval accuracy evidence.
"""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from PIL import Image
import io,sys,hashlib,json
import numpy as np
import pyarrow as pa
import lancedb
root=Path(sys.argv[1]).resolve();cache=Path(sys.argv[2]).resolve()
assert '.local' in root.parts and any(p.startswith('team-scale-') for p in root.parts)
assets=root/'assets';assets.mkdir(exist_ok=True)
def make(i):
    data=io.BytesIO();Image.new('RGB',(64,36),(i%256,(i//256)%256,(i*73)%251)).save(data,format='PNG')
    raw=data.getvalue();digest=hashlib.sha256(raw).hexdigest();file=assets/(digest+'.png')
    if not file.exists(): file.write_bytes(raw)
    return {'id':f'scale-image-{i:05d}','hash':digest,'ext':'png','name':f'合成图片-{i:05d}.png','current':True,'createdAt':'2026-10-18T00:00:00.000Z'}
with ThreadPoolExecutor(max_workers=8) as pool: images=list(pool.map(make,range(50000)))
(root/'synthetic-images.json').write_text(json.dumps(images,ensure_ascii=False),encoding='utf-8')
model_id=json.loads((Path(__file__).resolve().parents[1]/'models/manifest.json').read_text())['id'];db=lancedb.connect(str(cache/model_id))
rng=np.random.default_rng(20261018)
vectors=[]
for dimensions in [512,384]:
    data=rng.normal(size=(50000,dimensions)).astype('float32');data/=np.linalg.norm(data,axis=1,keepdims=True)
    vectors.append(pa.FixedSizeListArray.from_arrays(pa.array(data.ravel()),dimensions))
table=pa.Table.from_arrays([pa.array([i['hash'] for i in images]),*vectors],names=['hash','clip','dino'])
db.create_table('images',table,mode='overwrite')
print('Synthetic fixture ready: 50,000 PNG files; random vectors, not accuracy data.',flush=True)
