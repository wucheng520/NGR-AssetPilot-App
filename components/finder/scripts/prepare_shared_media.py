"""Stage the upstream same-version shared FFmpeg build, without changing global PATH."""
import pathlib,hashlib,subprocess,shutil,tempfile,json,argparse
ROOT=pathlib.Path(__file__).resolve().parents[1]
URL='https://www.gyan.dev/ffmpeg/builds/packages/ffmpeg-8.1.2-full_build-shared.7z'
SHA='cba748035c21ce1431d0823c7a3a711f38616f89f87a265dceddf9b7f6749d2d'
def digest(file):
    with file.open('rb') as stream:return hashlib.file_digest(stream,'sha256').hexdigest()
def main():
    p=argparse.ArgumentParser();p.add_argument('--output',default='.local/media-tools-shared');a=p.parse_args();dest=pathlib.Path(a.output).resolve()
    if dest.exists():raise RuntimeError('Use a fresh output directory')
    archive=ROOT/'.local/ffmpeg-8.1.2-full_build-shared.7z';archive.parent.mkdir(exist_ok=True)
    if not archive.exists():subprocess.run(['curl.exe','--fail','-L','--retry','3','-o',str(archive),URL],check=True)
    if digest(archive)!=SHA:raise RuntimeError('Upstream FFmpeg checksum mismatch')
    seven=shutil.which('7z') or str(ROOT/'.local/slim-0.5.8-components/tools/7za.exe')
    with tempfile.TemporaryDirectory(prefix='ffmpeg-shared-',dir=archive.parent) as stage:
        subprocess.run([seven,'x','-y','-bb0','-bso0','-bsp0',str(archive),'-o'+stage],check=True)
        source=pathlib.Path(stage)/'ffmpeg-8.1.2-full_build-shared';dest.mkdir(parents=True)
        for file in (source/'bin').iterdir():
            if file.name in ['ffmpeg.exe','ffprobe.exe'] or file.suffix=='.dll':shutil.copy2(file,dest/file.name)
        for name in ['LICENSE','README.txt']:shutil.copy2(source/name,dest/name)
    manifest={'version':'8.1.2-full_build-shared','url':URL,'archiveSHA256':SHA,'files':[{'path:f.name,'bytes':f.stat().st_size,'sha256':digest(f)} for f in sorted(dest.iterdir())]}
    (dest/'distribution-manifest.json').write_text(json.dumps(manifest,indent=2),encoding='utf8')
    for name in ['ffmpeg','ffprobe']:subprocess.run([str(dest/(name+'.exe')),'-version'],check=True,stdout=subprocess.DEVNULL)
    print('Media bytes',sum(f.stat().st_size for f in dest.iterdir()))
if __name__=='__main__':main()
