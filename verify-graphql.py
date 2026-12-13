"""Run from anki-synchronizer, with the data branch fetched including >= 85 commits."""
import subprocess as sp,sys,json,statistics as st,math
def git(*args):return sp.check_output(['git',*args]).decode().strip()
tip=sys.argv[1]
payload=json.loads(git('show',tip+':results-49108498529.json'))
ctrl=payload['controls']
print(git('rev-parse',tip),{k:v for k,v in ctrl.items() if k!='http'})
rows=payload['rows']
parent='cf48ce15e9e85eaec6dc0eaebc7e87ba07724ea8'
def verify(c,i):
    global parent
    assert git('rev-parse',c+'^')==parent
    path='sample-'+str(i)+'.json'
    assert git('diff','--name-only',parent,c)==path
    assert git('rev-parse',c+':'+path)==git('rev-parse',tip+':'+path)
    parent=c
    return git('rev-parse',c+':'+path)
for name,i in [('other',102),('retry',101),('restFallback',103)]:verify(ctrl[name],i)
print('rows',len(rows))
for r in rows:
    if r.get('failure'):print('FAILED',r);continue
    if r['graph']:assert r['head']==parent
    assert verify(r['commit'],r['index'])==r['blob']
    assert int(git('cat-file','-s',r['blob']))==r['bytes']
    assert sorted(x['op'] for x in r['http'])==sorted(['repo','legacy','mutation' if r['graph'] else 'PUT'])
    assert all(x['status']==200 for x in r['setup']+r['http'])
    r['head_ms']=sum(x['ms'] for x in r['setup'] if x['op']=='head')
    r['http_ms']=r['http'][-1]['ms']
    r['browser_ms']=r['put']-r['calls'][-1]['begin']
    r['pre']=r['calls'][-1]['begin']
    r['setup_ms']=r['calls'][0]['begin']
    r['combined']=r['put']+r['head_ms']
assert git('rev-parse',tip+'^')==parent
def stats(v):
    v=sorted(v)
    return [len(v),round(st.mean(v),2),round(st.median(v),2),round(v[math.ceil(.95*len(v))-1],2),sum(x<1000 for x in v),round(v[0],2)]
for atlas in (True,False):
    for graph in (False,True):
        group=[r for r in rows if r['atlas']==atlas and r['graph']==graph and not r.get('failure')]
        if not group:continue
        print('Atlas' if atlas else 'Mark','GraphQL' if graph else 'Contents',group[0]['browser'],set(r['bytes'] for r in group))
        for key in ['put','http_ms','browser_ms','pre','head_ms','combined','ui']:
            print(key,stats([r[key] for r in group]))
    pairs={}
    for r in rows:
        if r['atlas']==atlas and not r.get('failure'):pairs.setdefault(r['pair'],{})[r['graph']]=r
    d=[v[False]['put']-v[True]['put'] for v in pairs.values() if len(v)==2]
    if len(d)>1:print('paired mean, 95% t margin, wins',st.mean(d),2.093*st.stdev(d)/math.sqrt(len(d)),sum(x>0 for x in d))
