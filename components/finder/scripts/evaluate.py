import sys,pathlib,json,time,statistics,os
ROOT=pathlib.Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT/'worker'))
from main import Engine
def main():
    engine=Engine();start=time.perf_counter();state=engine.load(str(ROOT/'models'),str(ROOT/'.local'/'evaluation'));load_seconds=time.perf_counter()-start
    entries=[];owners={}
    for f in (ROOT/'demo/library/revisions').glob('*.json'):
        r=json.loads(f.read_text(encoding='utf8'))
        for screen in r['payload']['screens']:
            for img in screen['images']:
                entries.append({'hash':img['hash'],'path':str(ROOT/'demo/library/assets'/(img['hash']+'.'+img['ext']))});owners[img['hash']]=r['recordId']
    start=time.perf_counter();engine.index(entries);engine.index_thread.join();index_seconds=time.perf_counter()-start
    queries=json.loads((ROOT/'demo/queries.json').read_text(encoding='utf8'));rows=[]
    for q in queries:
        result=engine.query(image=str(ROOT/'demo/queries'/q['path']),allowed=list(owners))
        systems=[]
        for match in result['matches']:
            system=owners[match['hash']]
            if system not in systems:systems.append(system)
        rows.append({**q,'top5':systems[:5],'hit':q['expectedSystem'] in systems[:5] if q['expectedSystem'] else None,'ms':result['ms'],'best':result['matches'][0] if result['matches'] else None})
        print(q['path'],rows[-1]['hit'],result['ms'],flush=True)
    positive=[r for r in rows if r['split']=='acceptance' and r['expectedSystem']];times=sorted(r['ms'] for r in positive)
    report={'fixtureOnly':True,'hardware':state,'loadSeconds':load_seconds,'indexSeconds':index_seconds,'positiveCount':len(positive),'top5HitRate':sum(r['hit'] for r in positive)/len(positive),'p95Ms':times[int((len(times)-1)*.95)],'byType':{kind:sum(r['hit'] for r in positive if r['type']==kind)/sum(r['type']==kind for r in positive) for kind in {r['type'] for r in positive}},'negativePolicy':'Always candidates, not asserted as exact identity. Negative queries reported without claiming correct rejection.','queries':rows}
    out=ROOT/'artifacts';out.mkdir(exist_ok=True);(out/'ai-evaluation.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf8');print(json.dumps({k:v for k,v in report.items() if k!='queries'},ensure_ascii=False,indent=2))
if __name__=='__main__':main()
