"""Local decoder adapter. Original files remain unchanged."""
import sys
from pathlib import Path
from PIL import Image
source, destination = map(Path, sys.argv[1:3])
Image.MAX_IMAGE_PIXELS = 180_000_000
if source.suffix.lower() in ('.psd', '.psb'):
    from psd_tools import PSDImage
    image = PSDImage.open(source).composite()
elif source.suffix.lower() in ('.crw','.cr2','.cr3','.arw','.srf','.sr2','.nef','.nrw','.raf','.rw2','.dng','.dcr','.k25','.kdc','.raw','.pef','.ptx','.orf','.x3f','.mef','.mos','.3fr','.fff','.erf','.cap','.iiq','.eip','.gpr','.rwl','.srw'):
    import rawpy
    with rawpy.imread(str(source)) as raw:
        image = Image.fromarray(raw.postprocess(use_camera_wb=True, half_size=True))
else:
    image = Image.open(source)
if image is None:
    raise ValueError('文件没有可用合成图')
image.thumbnail((1600,1600))
image.convert('RGBA').save(destination)
