"""Add held-out simulated gameplay captures; never edit source fixture images."""
import pathlib,json,random
from PIL import Image,ImageDraw,ImageEnhance
from generate_demo import draw_ui,font
ROOT=pathlib.Path(__file__).resolve().parents[1];base=ROOT/'demo';manifest=json.loads((base/'queries.json').read_text(encoding='utf8'))
manifest=[q for q in manifest if q['type']!='gameplay']
for i in range(30):
    rng=random.Random(18000+i);bg=Image.new('RGB',(1280,720),(29,45,57));d=ImageDraw.Draw(bg)
    for j in range(20):
        x=rng.randint(0,1280);y=rng.randint(100,700);d.polygon([(x,y-180),(x-180,y+100),(x+250,y+100)],fill=(24+j,46+j,53+j))
    ui=draw_ui(i,i%2,seed=23000+i).resize((1000,562));ui=ImageEnhance.Color(ui).enhance(.8);bg.paste(ui,(140,72));d=ImageDraw.Draw(bg)
    d.rounded_rectangle((18,18,260,58),radius=5,fill=(20,25,36));d.text((30,28),'冒险等级 60   生命 12890',font=font(16),fill=(216,225,234))
    d.rectangle((935,118,1118,152),fill=(20,32,48));d.text((948,123),'金币 '+str(rng.randint(3000,89000)),font=font(16),fill=(219,192,116))
    if i%3==0:d.rounded_rectangle((850,520,1250,670),radius=8,fill=(30,44,63));d.text((875,552),'获得物品 × 3',font=font(22),fill=(210,227,240))
    file=f'{i:02d}-gameplay.jpg';bg.save(base/'queries'/file,quality=76)
    manifest.append({'path':file,'expectedSystem':f'demo-{i:02d}','type':'gameplay','split':'calibration' if i<6 else 'acceptance'})
(base/'queries.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2),encoding='utf8');print('100 queries including 30 simulated gameplay captures.')
