"""Download pinned upstream artifacts through HF mirror; verify upstream hashes.
No tokens, no unsafe remote code, no TLS verification bypass.
"""
import concurrent.futures, hashlib, json, pathlib, subprocess, urllib.request
ROOT=pathlib.Path(__file__).resolve().parents[1]
DEST=ROOT/'models'
OPENER=urllib.request.build_opener(urllib.request.ProxyHandler({}))
def get(url):
    with OPENER.open(url,timeout=40) as r: return r.read()
def download(repo,folder):
    meta=json.loads(get('https://hf-mirror.com/api/models/'+repo+'?blobs=true'))
    revision=meta['sha']; dest=DEST/folder; dest.mkdir(parents=True,exist_ok=True)
    has_safe=any(x['rfilename']=='model.safetensors' for x in meta['siblings'])
    allowed={'config.json','preprocessor_config.json','tokenizer_config.json','special_tokens_map.json','vocab.txt','tokenizer.json','README.md','model.safetensors' if has_safe else 'pytorch_model.bin'}
    files=[]
    for item in meta['siblings']:
        name=item['rfilename']
        if name not in allowed: continue
        target=dest/name; expected=item.get('lfs',{}).get('sha256')
        def valid():
            if not target.exists() or target.stat().st_size!=item['size']:return False
            data=target.read_bytes()
            return hashlib.sha256(data).hexdigest()==expected if expected else hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()==item['blobId']
        if not valid():
            tmp=target.with_suffix(target.suffix+'.download')
            print('Downloading',repo,name,flush=True)
            url=f'https://hf-mirror.com/{repo}/resolve/{revision}/{name}?download=true'
            subprocess.run(['curl.exe','--noproxy','*','--fail','-L','--retry','3','--connect-timeout','30','--max-time','1800','-sS','-o',str(tmp),url],check=True)
            tmp.replace(target)
        if not valid():raise RuntimeError('Upstream checksum mismatch: '+str(target))
        files.append({'path':folder+'/'+name,'size':target.stat().st_size,'sha256':hashlib.sha256(target.read_bytes()).hexdigest()})
    return {'name':folder,'repository':repo,'revision':revision,'files':files}
def main():
    DEST.mkdir(exist_ok=True)
    with concurrent.futures.ThreadPoolExecutor(2) as pool:
        models=list(pool.map(lambda p:download(*p),[('OFA-Sys/chinese-clip-vit-base-patch16','chinese-clip'),('facebook/dinov2-small','dinov2')]))
    licenses=[('Chinese-CLIP-LICENSE.txt','https://raw.githubusercontent.com/OFA-Sys/Chinese-CLIP/master/MIT-LICENSE.txt'),('DINOv2-LICENSE.txt','https://raw.githubusercontent.com/facebookresearch/dinov2/main/LICENSE')]
    for name,url in licenses:
        data=get(url)
        (DEST/name).write_bytes(data)
    manifest={'format':1,'id':hashlib.sha256(json.dumps(models,sort_keys=True).encode()).hexdigest()[:16],'models':models}
    (DEST/'manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2),encoding='utf8')
    print('Verified model pack:',manifest['id'],flush=True)
if __name__=='__main__':main()
