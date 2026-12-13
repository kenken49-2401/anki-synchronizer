"""Run in a checkout of the synthetic data branch with its benchmark history."""
import json,statistics as st,subprocess as sp,math,sys
from collections import defaultdict
def git(*args):return sp.check_output(['git',*args]).decode().strip()
tip=sys.argv[1] if len(sys.argv)>1 else "HEAD"
rows=json.loads(git('show',tip+':results-49107066003.json'))
parent='96864e7de47eaf8ed1207dfa113fe333eceeda5a'
groups=defaultdict(list)
branches={}
for r in rows:
    key=('Atlas' if r['atlas'] else 'Mark',r['mode'],'old' if r['old'] else 'new')
    groups[key].append(r)
    if 'failure' in r:print('FAIL',key,r['index'],r['failure'])
    if 'commit' not in r:continue
    path='sample-'+str(r['index'])+'.json'
    c=r['commit']
    assert git('rev-parse',c+'^')==parent
    assert git('diff','--name-only',parent,c)==path
    assert git('rev-parse',c+':'+path)==r['blob']
    assert int(git('cat-file','-s',r['blob']))==r['bytes']
    parent=c
    branches[path]=r['blob']
assert git('rev-parse',tip+'^')==parent
for path,blob in branches.items():assert git('rev-parse',tip+':'+path)==blob
print(git('rev-parse',tip),len(rows),len(branches),rows[0]['browser'])
def mean(x):return round(st.mean(x),1) if x else None
def stats(p):
    p=sorted(p)
    return [len(p),mean(p),round(st.median(p),1),round(p[math.ceil(.95*len(p))-1],1),sum(x<1000 for x in p)]
print('app mode version n mean median p95 under1s UI first preChecks file postChecks PUT residual relayPUT setupConnect')
for k,g in sorted(groups.items()):
    ok=[r for r in g if 'put' in r and 'failure' not in r]
    if not ok:continue
    parts=defaultdict(list)
    for r in ok:
        calls=r['calls']
        assert len(calls) in (3,6) and calls[-1]['op']=='PUT'
        assert sorted(x['op'] for x in calls)==sorted(x['op'] for x in r['http'])
        def span(c):return max(x['end'] for x in c)-min(x['begin'] for x in c) if c else 0
        stages=[calls[0]['begin'],span(calls[:-4]),span(calls[2:3]) if len(calls)==6 else 0,span(calls[-3:-1]),span(calls[-1:])]
        for i,x in enumerate(stages+[r['put']-sum(stages),stages[-1]-r['http'][-1]['ms'],r.get('connect',0)]):parts[i].append(x)
    print(*k,*stats([r['put'] for r in ok]),mean([r['ui'] for r in ok]),*[mean(v) for v in parts.values()])
    if k[1]=='warm':
        print('HTTP ms',[(op,mean([h['ms'] for r in ok for h in r['http'] if h['op']==op])) for op in ('repo','legacy','file','PUT')])
    if k[1]=='cold' and k[0]=='Atlas':print('connect+save',stats([r['connect']+r['put'] for r in ok]))
print('PUT HTTP',stats([h['ms'] for r in rows for h in r['http'] if h['op']=='PUT']))
print('PUT browser',stats([c['end']-c['begin'] for r in rows for c in r.get('calls',[]) if c['op']=='PUT']))
print('statuses',set(h['status'] for r in rows for h in r['http']+r['setup']))
