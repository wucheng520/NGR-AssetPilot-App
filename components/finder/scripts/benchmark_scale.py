"""Synthetic vector capacity test, explicitly NOT a retrieval-quality test."""
import pathlib,json,time,hashlib
import numpy as np,pyarrow as pa,lancedb
ROOT=pathlib.Path(__file__).resolve().parents[1];dest=ROOT/'.local'/'scale-vectors';dest.mkdir(parents=True,exist_ok=True)
rng=np.random.default_rng(7803);schema=pa.schema([pa.field('hash',pa.string()),pa.field('clip',pa.list_(pa.float32(),512)),pa.field('dino',pa.list_(pa.float32(),384))])
db=lancedb.connect(str(dest));start=time.perf_counter()
if 'scale50k' in db.table_names():table=db.open_table('scale50k')
else:
    table=None
    for start_index in range(0,50000,2500):
        a=rng.normal(size=(2500,512)).astype('float32');a/=np.linalg.norm(a,axis=1,keepdims=True)
        b=rng.normal(size=(2500,384)).astype('float32');b/=np.linalg.norm(b,axis=1,keepdims=True)
        hashes=[hashlib.sha256(f'scale-fixture-{i}'.encode()).hexdigest() for i in range(start_index,start_index+2500)]
        data=pa.Table.from_arrays([pa.array(hashes),pa.FixedSizeListArray.from_arrays(pa.array(a.ravel()),512),pa.FixedSizeListArray.from_arrays(pa.array(b.ravel()),384)],schema=schema)
        if table is None:table=db.create_table('scale50k',data=data)
        else:table.add(data)
build=time.perf_counter()-start;times=[]
for i in range(25):
    start=time.perf_counter()
    for col,n in [('clip',512),('dino',384)]:
        vec=rng.normal(size=n).astype('float32');vec/=np.linalg.norm(vec)
        rows=table.search(vec.tolist(),vector_column_name=col).distance_type('cosine').limit(50000).select(['hash','_distance']).to_list()
        assert len(rows)==50000
    times.append((time.perf_counter()-start)*1000)
report={'synthetic':True,'vectors':table.count_rows(),'dimensions':[512,384],'systemsRepresented':5000,'buildSeconds':build,'dualQueryP95Ms':sorted(times)[23],'dualQueryMeanMs':sum(times)/len(times),'boundary':'Synthetic vector capacity only. Excludes 50k image encoding and real-project image accuracy.'}
(ROOT/'artifacts/scale-vectors.json').write_text(json.dumps(report,indent=2),encoding='utf8');print(json.dumps(report,indent=2))
