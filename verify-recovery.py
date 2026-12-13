import json,sys,subprocess as sp
def git(*args):return sp.check_output(['git',*args]).decode().strip()
tip=sys.argv[1]
rows=json.loads(git('show',tip+':results-49109783393.json'))
parent='96864e7de47eaf8ed1207dfa113fe333eceeda5a'
print('tip',git('rev-parse',tip),len(rows))
for r in rows:
    print(r['index'],r['atlas'],r['mode'],r.get('errorSeen'),r.get('injected'),r.get('before',{}).get('edited'),r.get('after',{}).get('edited'),r['writes'],r.get('failure'))
    path='sample-'+str(r['index'])+'.json'
    for c in ([r['other']] if 'other' in r else [])+r.get('history',[]):
        assert git('rev-parse',c+'^')==parent
        assert git('diff','--name-only',parent,c)==path
        parent=c
    if 'blob' not in r:continue
    assert git('rev-parse',tip+':'+path)==r['blob']
    doc=json.loads(git('show',tip+':'+path))
    if r['mode']=='concurrent':assert doc['parallel']=='keep'
    if r['atlas']:assert doc['padding'][0]==('z' if r['mode']=='repeat' else 'y')
    else:
        assert len(doc['scores'])==1 and doc['scores'][0]['date']=='2026-01-03'
        if r['mode']=='repeat':
            a,b=[json.loads(git('show',c+':'+path)) for c in r['history']]
            assert a['scores'][0]['id']==b['scores'][0]['id'] and a['scores']!=b['scores']
assert git('rev-parse',tip+'^')==parent
