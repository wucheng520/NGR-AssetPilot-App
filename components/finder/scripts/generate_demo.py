"""Original synthetic game UI fixtures. No customer artwork or real links."""
from PIL import Image,ImageDraw,ImageFont,ImageEnhance,ImageFilter
import argparse,io,pathlib,random,json,hashlib,uuid,math
ROOT=pathlib.Path(__file__).resolve().parents[1];BASE=ROOT/'demo';LIB=BASE/'library';ASSETS=LIB/'assets';REV=LIB/'revisions'
FONT='C:/Windows/Fonts/msyh.ttc'
def font(n):return ImageFont.truetype(FONT,n)
names=[('背包系统','Inventory','养成','道具,网格'),('角色装备','Equipment','养成','角色,装备'),('世界地图','WorldMap','探索','地图,传送'),('任务追踪','Quest','探索','列表,任务'),('技能天赋','Talent','养成','技能,树状'),('好友社交','Friend','社交','列表,好友'),('邮件系统','Mail','社交','列表,奖励'),('商城兑换','Shop','商业化','卡片,购买'),('战斗 HUD','BattleHUD','战斗','HUD,血条'),('成就收集','Achievement','探索','成就,进度'),('公会大厅','Guild','社交','成员,公会'),('活动日历','Event','活动','日历,活动'),('锻造工坊','Forge','养成','武器,材料'),('料理制作','Cooking','生活','食谱,制作'),('钓鱼图鉴','Fishing','生活','图鉴,收集'),('家园建造','Housing','生活','建造,家具'),('坐骑管理','Mount','养成','坐骑,属性'),('宠物伙伴','Pet','养成','宠物,列表'),('战令通行证','BattlePass','商业化','奖励,进度'),('排行榜','Ranking','社交','榜单,排名'),('队伍招募','Team','社交','组队,职业'),('副本挑战','Dungeon','战斗','关卡,挑战'),('竞技对决','Arena','战斗','竞技,匹配'),('商店交易','Trade','生活','交易,道具'),('系统设置','Settings','设置','滑杆,设置'),('拍照模式','Photo','设置','镜头,滤镜'),('外观衣橱','Wardrobe','养成','角色,时装'),('登录选角','Login','设置','角色,登录'),('剧情对话','Dialog','探索','对话,剧情'),('每日签到','CheckIn','活动','奖励,签到')]
COLORS=[(90,157,181),(188,147,91),(112,156,126),(139,132,187),(186,119,133),(96,167,162)]
SCREEN_NAMES=('主界面','详情弹窗','分类浏览','快速筛选','搜索结果','收藏列表','预览面板','操作确认','处理结果','进度概览','历史记录','资源不足','空状态','首次引导','快捷操作','批量选择','排序设置','权限提示','网络异常','功能说明')
HOUSING_SCREENS=('主界面','详情弹窗','家园总览','建造模式','地块选择','家具目录','家具预览','摆放确认','建造完成','升级进度','施工记录','建材不足','空房间','建造引导','快捷建造','批量回收','家具排序','访客权限','连接异常','家园图鉴')
FOLDER_GROUPS=('总览与导航','浏览与操作','进度与记录','引导与批量操作','设置与帮助')

def screen_name(idx,variant):
    return (HOUSING_SCREENS if names[idx][1]=='Housing' else SCREEN_NAMES)[variant]

def draw_ui(idx,variant=0,seed=None):
    rng=random.Random(seed if seed is not None else idx*191+variant);w,h=960,540;accent=COLORS[idx%6]
    img=Image.new('RGB',(w,h),(17+idx%9,25+idx%6,36+idx%13));d=ImageDraw.Draw(img)
    # Different environments / motifs give each virtual system a visual identity.
    for y in range(h):d.line((0,y,w,y),fill=(int(17+y*.015),int(25+y*.016),int(38+y*.02)))
    for i in range(18):
        x=rng.randint(100,950);y=rng.randint(0,520);r=rng.randint(10,80);d.ellipse((x-r,y-r,x+r,y+r),outline=tuple(int(v*.2) for v in accent),width=1)
    d.rectangle((0,0,w,70),fill=(22,31,44));d.line((32,70,928,70),fill=accent,width=2)
    title=names[idx][0]+(' · '+screen_name(idx,variant) if variant>1 else ' · 详情' if variant else '')
    d.text((36,18),title,font=font(28),fill=(225,231,236));d.text((755,28),'PROJECT A / DEMO',font=font(12),fill=(115,135,157));d.text((918,20),'×',font=font(26),fill=accent)
    d.text((34,504),'虚构测试素材 · 不对应真实游戏工程',font=font(12),fill=(93,113,137))
    def box(rect,fill=(32,44,59),outline=(55,72,91),radius=8):d.rounded_rectangle(rect,radius=radius,fill=fill,outline=outline,width=1)
    def icon(x,y,size,k):
        c=tuple(min(240,int(a*(.72+rng.random()*.38))) for a in accent)
        if k%5==0:d.polygon([(x+size/2,y),(x+size,y+size/2),(x+size/2,y+size),(x,y+size/2)],fill=c)
        elif k%5==1:d.ellipse((x,y,x+size,y+size),outline=c,width=6);d.ellipse((x+size*.35,y+size*.35,x+size*.65,y+size*.65),fill=c)
        elif k%5==2:d.polygon([(x+size*.4,y),(x+size*.65,y),(x+size*.65,y+size*.7),(x+size,y+size*.75),(x+size*.5,y+size),(x,y+size*.75),(x+size*.4,y+size*.7)],fill=c)
        elif k%5==3:d.rounded_rectangle((x,y,x+size,y+size),radius=5,fill=c);d.line((x+5,y+size*.5,x+size-5,y+size*.5),fill=(30,42,58),width=4)
        else:d.polygon([(x+size*.5,y),(x+size,y+size),(x,y+size)],outline=c,width=5)
    typ=idx%10
    if typ==0: # inventory / guild / team
        box((30,90,190,480));
        for i,t in enumerate(['全部','武器','材料','任务','收藏']):
            if i==variant:box((40,105+i*61,180,152+i*61),fill=tuple(int(a*.35) for a in accent),outline=accent)
            d.text((65,116+i*61),t,font=font(17),fill=(190,202,215))
        for r in range(4):
            for c in range(6):
                x=214+c*118;y=95+r*96;box((x,y,x+102,y+83));icon(x+29,y+12,42,idx+r*6+c);d.text((x+74,y+62),str(1+r*c+variant),font=font(11),fill=accent)
    elif typ in (1,6): # central character
        box((30,90,280,480));box((660,90,930,480));cx=470+variant*12;d.ellipse((cx-35,105,cx+35,175),fill=accent);d.polygon([(cx-28,177),(cx+28,177),(cx+95,365),(cx+38,363),(cx+28,462),(cx-35,462),(cx-35,366),(cx-97,365)],fill=tuple(int(v*.7) for v in accent))
        for j in range(5):d.text((52,115+j*65),['生命值','攻击力','防御力','元素精通','暴击率'][j],font=font(16),fill=(154,174,198));d.text((180,115+j*65),str(140+idx*62+j*57+variant*8),font=font(18),fill=accent)
        for j in range(4):box((680,108+j*88,910,180+j*88));icon(695,122+j*88,43,idx+j);d.text((757,128+j*88),['晨曦之刃','流光徽记','远行者','星辉之证'][j],font=font(17),fill=(210,218,230))
    elif typ==2: # map
        for n in range(7):
            pts=[(rng.randint(50,900),rng.randint(95,470)) for _ in range(9)];d.polygon(pts,fill=(35+n*3,58+n*3,61+n*4),outline=(80,100,100))
        for n in range(15):
            x=rng.randint(70,890);y=rng.randint(110,430);d.ellipse((x-5,y-5,x+5,y+5),fill=accent);d.text((x+10,y-8),['风息原野','晨曦港','遗落之森','远古遗迹'][n%4],font=font(13),fill=(205,219,215))
        box((690,373,919,472),fill=(23,39,50));d.text((712,390),'探索进度  '+str(37+idx)+'%',font=font(19),fill=accent);d.text((712,430),'前往传送点  →',font=font(15),fill=(210,220,230))
    elif typ in (3,9): # list / rewards
        for j in range(5):
            y=92+j*78;box((35,y,925,y+64));icon(51,y+12,38,j+idx);d.text((113,y+9),['穿越迷雾的旅人','寻找失落的碎片','来自远方的问候','星海中的回响','最后一盏灯'][j],font=font(19),fill=(211,223,233));d.text((114,y+38),'阶段 '+str(j+1)+'  /  '+names[idx][0],font=font(12),fill=(111,134,159));box((780,y+16,904,y+49),fill=tuple(int(a*.3) for a in accent),outline=accent);d.text((800,y+22),'查看详情',font=font(14),fill=accent)
    elif typ==4: # graph/settings
        if idx==24:
            for j,t in enumerate(['主音量','音乐音量','画面亮度','镜头灵敏度','特效质量']):
                y=110+j*71;d.text((58,y),t,font=font(18),fill=(204,215,230));d.line((300,y+15,870,y+15),fill=(47,64,83),width=8);end=420+((idx*15+j*83)%400);d.line((300,y+15,end,y+15),fill=accent,width=8);d.ellipse((end-10,y+5,end+10,y+25),fill=(210,222,233))
        else:
            nodes=[(480,135),(260,245),(700,245),(120,400),(380,400),(590,400),(835,400)]
            for a,b in [(0,1),(0,2),(1,3),(1,4),(2,5),(2,6)]:d.line((*nodes[a],*nodes[b]),fill=accent,width=3)
            for j,(x,y) in enumerate(nodes):box((x-38,y-38,x+38,y+38),outline=accent);icon(x-20,y-20,40,j+idx)
    elif typ==5: # collection
        for j in range(4):
            x=35+j*230;box((x,95,x+210,477));icon(x+50,150,110,j+idx);d.text((x+25,300),['浮光','苍穹','月影','寒霜'][j]+' · '+str(idx+1),font=font(25),fill=accent);d.text((x+25,348),'收藏进度  '+str(j+1)+' / 8',font=font(15),fill=(136,157,182));box((x+20,410,x+190,452),fill=tuple(int(a*.35) for a in accent));d.text((x+70,420),'查看',font=font(16),fill=(215,228,239))
    elif typ==7: # cards
        for r in range(2):
            for c in range(4):
                x=34+c*231;y=92+r*198;box((x,y,x+213,y+182));icon(x+77,y+20,60,idx+c+r*4);d.text((x+25,y+101),['旅行补给','星辉礼盒','冒险助力','远行装备'][c],font=font(20),fill=(200,215,233));d.text((x+28,y+145),str(120+c*80+r*30)+'  ◇',font=font(16),fill=accent)
    elif typ==8:
        if idx==28:
            d.ellipse((390,100,550,300),fill=tuple(int(a*.5) for a in accent));box((45,335,915,482),fill=(24,33,48),outline=accent);d.text((75,351),'旅途中的陌生人',font=font(20),fill=accent);d.text((75,399),'你是否也在寻找那片遗失的星空？',font=font(25),fill=(215,226,239));d.text((750,448),'继续  ▷',font=font(14),fill=(132,154,178))
        else:
            for j in range(10):
                x=rng.randint(50,900);y=rng.randint(90,430);d.polygon([(x,y),(x+65,y-70),(x+100,y+60)],fill=(26,46+j*2,58+j*3))
            d.rounded_rectangle((280,105,680,128),radius=7,fill=(102,45,54));d.rounded_rectangle((282,107,570+variant*20,126),radius=6,fill=accent);d.text((415,78),'世界守卫 Lv.80',font=font(16),fill=(217,226,233));
            for j in range(5):d.ellipse((585+j*65,403,635+j*65,453),outline=accent,width=3);icon(598+j*65,416,24,j+idx)
            d.text((50,415),'12450 / 18000',font=font(17),fill=accent);d.line((50,450,310,450),fill=accent,width=10)
    if variant==1:box((610,300,930,485),fill=(24,35,51),outline=accent);d.text((633,319),'详细信息',font=font(23),fill=accent);d.text((633,365),'当前等级  '+str(idx+5),font=font(16),fill=(194,209,229));d.text((633,402),'下一阶段解锁新的能力',font=font(14),fill=(127,151,181));d.text((633,447),'确认   →',font=font(16),fill=accent)
    if variant>1:
        layouts=((40,97,355,478),(585,97,920,478),(235,164,725,438),(65,329,895,478))
        x,y,right,bottom=layouts[variant%len(layouts)]
        box((x,y,right,bottom),fill=(24,35,51),outline=accent)
        d.text((x+20,y+15),screen_name(idx,variant),font=font(23),fill=accent)
        d.line((x+20,y+55,right-20,y+55),fill=accent)
        labels=('筛选项目','可用资源','当前状态','已选项目','操作记录','下一步')
        for row in range(min(4,(bottom-y-100)//38)):
            top=y+67+row*38
            box((x+20,top,right-20,top+30))
            d.text((x+30,top+5),labels[(variant+row)%len(labels)],font=font(14),fill=(194,209,229))
            d.text((right-66,top+5),str(rng.randint(1,99)),font=font(14),fill=accent)
        d.text((right-90,bottom-33),f'{variant+1:02d} / 20',font=font(13),fill=accent)
    return img
def dump(p,obj):p.write_text(json.dumps(obj,ensure_ascii=False,separators=(',',':')),encoding='utf8')

def write_revision(directory,revision_id,payload,stamp):
    revision={'format':1,'id':revision_id,'recordId':payload['id'],'parents':[],'editor':'演示资料','device':'demo-generator','createdAt':stamp,'payload':payload}
    revision['checksum']=hashlib.sha256(json.dumps(revision,ensure_ascii=False,separators=(',',':')).encode()).hexdigest()
    dump(directory/(revision_id+'.json'),revision)

def write_screen_folders(directory,system_id,screens,stamp):
    for index,group in enumerate(FOLDER_GROUPS):
        group_id=f'{system_id}-group-{index+1:02d}'
        write_revision(directory,'rev-'+group_id,{'id':group_id,'kind':'folder','name':f'{index+1:02d} {group}','folderId':'system_'+system_id},stamp)
        for screen in screens[index*4:index*4+4]:
            folder_id=screen['id']+'-folder'
            write_revision(directory,'rev-'+folder_id,{'id':folder_id,'kind':'folder','name':screen['name'],'folderId':group_id,'engines':screen['engines']},stamp)
            picture=screen['images'][0]
            asset_id='sys_'+picture['id']
            write_revision(directory,'rev-'+asset_id,{'id':asset_id,'kind':'asset','name':picture['name'],'folderId':folder_id},stamp)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output',type=pathlib.Path,default=BASE,help='Destination containing library/ and queries/.')
    parser.add_argument('--screens-per-system',type=int,choices=(2,20),default=2)
    parser.add_argument('--on-demand',action='store_true',help='Generate browsable copies locally when requested.')
    parser.add_argument('--nested',action='store_true',help='Organize 20 screens into five categories with child folders.')
    args=parser.parse_args()
    if args.nested and args.screens_per_system!=20:
        parser.error('--nested requires --screens-per-system 20')
    base=args.output.resolve()
    LIB=base/'library'
    ASSETS=LIB/'assets'
    REV=LIB/'revisions'
    if (LIB/'library.json').exists():print('Demo exists; preserved.');return
    ASSETS.mkdir(parents=True,exist_ok=True);REV.mkdir(exist_ok=True);(base/'queries').mkdir(exist_ok=True)
    stamp='2026-10-16T12:00:00.000Z';manifest={'format':1,'id':f'demo-library-{args.screens_per_system}-screens' if args.screens_per_system>2 else 'demo-library-v1','name':'星野 · 演示资料库','demo':True,'createdAt':stamp}
    if args.on_demand:manifest['readableMedia']='on-demand'
    if args.nested:
        manifest['id']+='-nested'
        catalog=LIB/'catalog'/'revisions'
        catalog.mkdir(parents=True,exist_ok=True)
    systems=[];queries=[]
    for idx,(name,engine,category,tags) in enumerate(names):
        screens=[]
        for variant in range(args.screens_per_system):
            image=draw_ui(idx,variant)
            with io.BytesIO() as buffer:
                image.save(buffer,format='PNG')
                raw=buffer.getvalue()
            digest=hashlib.sha256(raw).hexdigest()
            (ASSETS/(digest+'.png')).write_bytes(raw)
            label=screen_name(idx,variant)
            sid=f'demo-{idx:02d}-screen-{variant}';picture={'id':sid+'-img','hash':digest,'ext':'png','name':name+('详情' if variant==1 else label)+'.png','current':True,'createdAt':stamp}
            suffix=('Main','Detail')[variant] if variant<2 else f'Screen{variant+1:02d}'
            screens.append({'id':sid,'name':label,'engines':[f'UI_{engine}_{suffix}'],'uiFigma':'','stitchFigma':'','images':[picture],'coverId':picture['id'],'gm':[]})
        payload={'id':f'demo-{idx:02d}','name':name,'aliases':[engine], 'category':category,'tags':tags.split(','),'description':f'【演示资料】{name}的界面与工程映射。图片和指令均为虚构测试内容，可新建空白资料库填写真实资料。','gm':[{'id':f'demo-gm-{idx}','name':'打开'+name,'description':'虚构示例，请替换为项目实际 GM；软件不会执行指令。','command':f'// DEMO ONLY: OpenUI {engine}'}],'screens':screens,'deleted':False}
        write_revision(REV,f'demo-revision-{idx:02d}',payload,stamp)
        if args.nested:write_screen_folders(catalog,payload['id'],screens,stamp)
        systems.append(payload)
        for qtype in ['design','crop']:
            # Different render seed changes decoration and icon shading; not a byte copy.
            q=draw_ui(idx,idx%2,seed=9000+idx)
            if qtype=='crop':q=q.crop((190,75,935,490)).resize((815,455))
            else:q=ImageEnhance.Color(q).enhance(.85);q=ImageEnhance.Brightness(q).enhance(1.08)
            file=f'{idx:02d}-{qtype}.jpg';q.save(base/'queries'/file,quality=83)
            queries.append({'path':file,'expectedSystem':payload['id'],'type':qtype,'split':'calibration' if idx<6 else 'acceptance'})
    for i in range(10):
        rng=random.Random(700+i);img=Image.new('RGB',(960,540),(50,65,50));d=ImageDraw.Draw(img)
        for j in range(15):x=rng.randint(0,900);y=rng.randint(0,450);d.ellipse((x,y,x+80,y+80),fill=tuple(rng.randint(20,230) for _ in range(3)))
        file=f'negative-{i}.jpg';img.save(base/'queries'/file);queries.append({'path':file,'expectedSystem':None,'type':'out-of-library','split':'acceptance'})
    dump(base/'queries.json',queries)
    dump(LIB/'library.json',manifest)
    count=len(systems)*args.screens_per_system
    print(f'Generated {len(systems)} systems, {count} screens, {count} images, {len(queries)} queries.')
if __name__=='__main__':main()
