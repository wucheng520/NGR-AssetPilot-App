"""Versioned, strict Arrow IPC interchange; no inference is needed for import/export."""
import json, hashlib, pathlib, math, re, os
PREPROCESS = 'qif-exif-rgb-clip224-dino224-v1'

def local_path(file):
    # Use Python's Unicode file APIs with explicit extended paths. Arrow's native
    # OSFile can otherwise fail under the host executable's Windows path policy.
    value = os.path.abspath(os.fspath(file))
    if os.name == 'nt' and not value.startswith('\\\\?\\'):
        value = ('\\\\?\\UNC\\' + value[2:]) if value.startswith('\\\\') else '\\\\?\\' + value
    return pathlib.Path(value)


def space(manifest):
    # Canonical JSON must agree with the Node implementation (manifest file digest is passed in).
    return manifest

def schema(model_space):
    import pyarrow as pa
    return pa.schema([pa.field('hash',pa.string()),pa.field('clip',pa.list_(pa.float32(),512)),pa.field('dino',pa.list_(pa.float32(),384))], metadata={b'protocol':b'1',b'space':model_space.encode(),b'preprocess':PREPROCESS.encode()})

def validate(row):
    if not re.fullmatch('[a-f0-9]{64}',row['hash']): raise ValueError('Invalid image hash')
    for name,dim in [('clip',512),('dino',384)]:
        v=row[name]
        if len(v)!=dim or not all(math.isfinite(x) for x in v): raise ValueError('Invalid vector dimensions or values')
        norm=sum(float(x)*float(x) for x in v)**.5
        if not .99 < norm < 1.01: raise ValueError('Vector is not normalized')

def write(file,row,model_space):
    import pyarrow as pa
    validate(row)
    table=pa.Table.from_pylist([row],schema=schema(model_space))
    file=local_path(file);file.parent.mkdir(parents=True,exist_ok=True)
    out=pa.BufferOutputStream()
    with pa.ipc.new_file(out,table.schema) as writer: writer.write_table(table)
    file.write_bytes(out.getvalue().to_pybytes())
    return {'hash':row['hash'],'sha256':hashlib.sha256(file.read_bytes()).hexdigest(),'size':file.stat().st_size,'space':model_space,'preprocess':PREPROCESS,'protocol':1}

def read(file,sha256,model_space,image_hash):
    import pyarrow as pa
    data=local_path(file).read_bytes()
    if len(data)>32768 or hashlib.sha256(data).hexdigest()!=sha256: raise ValueError('Feature checksum mismatch')
    table=pa.ipc.open_file(pa.BufferReader(data)).read_all()
    if not table.schema.equals(schema(model_space),check_metadata=True) or table.num_rows!=1: raise ValueError('Incompatible feature schema/version')
    row=table.to_pylist()[0];validate(row)
    if row['hash']!=image_hash: raise ValueError('Feature image hash mismatch')
    return row

def add(engine,rows):
    import pyarrow as pa
    rows=[r for r in rows if r['hash'] not in engine.indexed]
    if rows:
        for row in rows: validate(row)
        if engine.table is None:
            engine.table=engine.db.create_table('images',data=pa.Table.from_pylist(rows,schema=schema('local').remove_metadata()))
        else: engine.table.add(rows)
        engine.indexed.update(r['hash'] for r in rows)
    return len(rows)

def execute(engine,op,args):
    if op=='feature_import':
        rows=[read(f['path'],f['sha256'],args['space'],f['hash']) for f in args['files']]
        with engine.db_lock: count=add(engine,rows)
        engine.import_count+=count
        return {'imported':count,'indexed':len(engine.indexed)}
    if op=='feature_encode':
        if hashlib.sha256(local_path(args['image']).read_bytes()).hexdigest()!=args['hash']: raise ValueError('Image checksum mismatch')
        a,b=engine.encode(image=args['image']);engine.asset_encodes+=1
        return write(args['output'],{'hash':args['hash'],'clip':a,'dino':b},args['space'])
    if op=='feature_export':
        with engine.db_lock:
            if engine.table is None:return {'files':[]}
            allowed=list(set(args['hashes'])); rows=[]
            if not all(re.fullmatch('[a-f0-9]{64}',h) for h in allowed): raise ValueError('Invalid image hash')
            for start in range(0,len(allowed),256):
                batch=allowed[start:start+256]
                rows.extend(engine.table.search().where('hash IN ('+','.join("'"+h+"'" for h in batch)+')').limit(len(batch)).to_list())
        files=[]
        for row in rows:
            file=str(pathlib.Path(args['directory'])/(row['hash']+'.arrow'))
            files.append({**write(file,row,args['space']),'path':file})
        return {'files':files}
    raise ValueError('Unknown feature operation')
