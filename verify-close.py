import json,statistics as st,subprocess as sp,sys,math
from collections import defaultdict
def git(*args):return sp.check_output(['git',*args]).decode().strip()
tip=sys.argv[1]
rows=json.loads(git('show',tip+':results-49109274279.json'))
parent='96864e7de47eaf8ed1207dfa113fe333eceeda5a'
print('tip',git('rev-parse',tip),len(rows),rows[0]['browser'])
groups=defaultdict(list)
seed='18bff690d044fd72b375db74de3438af376608d4'
for r in rows:
    k=('Atlas' if r['atlas'] else 'Mark','old' if r['old'] else 'new',r['mode'])
    if 'failure' in r:print('FAILED',k,r['index'],r['failure'],r.get('before'),r.get('after'))
    if 'commit' in r:
        c=r['commit']
        assert git('rev-parse',c+'^')==parent
        path='sample-'+str(r['index'])+'.json'
        assert git('diff','--name-only',parent,c)==path
        assert git('rev-parse',c+':'+path)==git('rev-parse',tip+':'+path)==r['blob']
        doc=json.loads(git('show',tip+':'+path))
        if r['atlas']:assert doc['padding'][0]=='y'
        else:assert len(doc['scores'])==1 and doc['scores'][0]['date']=='2026-01-03' and any(q['score']>0 for q in doc['scores'][0]['questions'])
        parent=c
    if 'failure' not in r:
        assert r['after']['sha']==r.get('blob',seed)
        assert r['before']['sha'] in [seed,r.get('blob')]
        groups[k].append(r)
assert git('rev-parse',tip+'^')==parent
print('commits',sum(x['writes'] for x in rows))
print('app version mode n mean median p95 max below1s before after restored writes replies-before-close displayedDates')
for k,g in sorted(groups.items()):
    p=sorted(r['ms'] for r in g)
    print(*k,len(g),round(st.mean(p),3),round(st.median(p),3),round(p[math.ceil(.95*len(g))-1],3),round(max(p),3),sum(t<1000 for t in p),sum(r['before']['edited'] for r in g),sum(r['after']['edited'] for r in g),sum(r['restored'] for r in g),sum(r['writes'] for r in g),sum(r.get('replyBeforeClose',False) for r in g),set(r.get('date') for r in g))
