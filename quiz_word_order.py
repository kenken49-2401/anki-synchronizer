"""Turn verified word-order originals into an objectively graded chip exercise.

Never infer words or answer order missing from existing source material.
"""
import re
from collections import Counter

IDS={'tw26-9-3a-4order-1'} | {f'tw26-{r}-2b-{i}' for r in ('9-3b','11-2b','11-3b','12-2b','12-3b') for i in range(1,6)}
TOKEN=re.compile(r"[A-Za-z0-9]+(?:['’\-][A-Za-z0-9]+)*")
def words(text):
    return tuple(t.lower().replace('’',"'") for t in TOKEN.findall(text or ''))

def candidate_orders(chunks,text):
    keys=[words(x) for x in chunks]
    line=words(text)
    size=sum(map(len,keys))
    if not size or not all(keys):return set()
    if len(chunks)>18:return set()
    groups=Counter(keys)
    names={k:v for k,v in zip(keys,chunks)}
    out=set()
    def walk(tail, remaining, result):
        if not tail:
            if not remaining:out.add(tuple(result))
            return
        for k in tuple(remaining):
            if tail[:len(k)]!=k:continue
            remaining[k]-=1
            if not remaining[k]:del remaining[k]
            walk(tail[len(k):],remaining,result+[names[k]])
            remaining[k]+=1
    for i in range(len(line)-size+1):
        walk(line[i:i+size],groups.copy(),[])
    return out

def original_position(instruction):
    m=re.search(r'([0-9０-９一二三四五六七八九]+)\s*番目',instruction)
    if not m:return None
    n=m[1].translate(str.maketrans('０１２３４５６７８９一二三四五六七八九','0123456789123456789'))
    return int(n)-1

def convert_order(q, adapted_answer, prior_note=""):
    if q.get('id') not in IDS or q.get('englishOriginalArchive') or not q.get('originalSeminar'):return False
    if q['id'] in SPECIAL:return _special(q,SPECIAL[q['id']],prior_note)
    prompt=q.get('prompt','')
    instruction=q.get('instruction','')
    matches=list(re.finditer(r'[\[［【（(]([^\]］】）)]+)[\]］】）)]',prompt))
    options=q.get('choices')
    # The original exercise's exact printed token boundaries take precedence.
    word_list=None; mark=None
    for m in matches:
        pieces=[x.strip() for x in re.split(r'[,，/／]',m[1])]
        if len(pieces)>=3 and all(words(x) and not re.search(r'[^\x20-\x7e’]',x) for x in pieces):
            if options and Counter(map(words,pieces))!=Counter(map(words,options)):continue
            word_list=pieces;mark=m;break
    if word_list is None and options and len(options)>=3 and all(words(x) and not re.search(r'[^\x20-\x7e’]',x) for x in options):
        word_list=list(options)
    if word_list is None:return False
    pos=original_position(instruction)
    answer=q.get('answer')
    def consistent(seq):
        if not isinstance(answer,int) or not options:return True
        if pos is None:return False
        return 0<=pos<len(seq) and 0<=answer<len(options) and words(seq[pos])==words(options[answer])
    # First use the actual source explanation; also look at the earlier
    # authenticated model answer. The original selected-position key must agree.
    sources=[q.get('explanation',''),q.get('sampleAnswer',''),adapted_answer or '']
    orders=set()
    for src in sources:
        orders.update(o for o in candidate_orders(word_list,src) if consistent(o))
    if len(orders)!=1:return False
    chosen=next(iter(orders))
    old_prompt=prompt
    if mark is not None:prompt=prompt[:mark.start()]+'［語句を並べ替え］'+prompt[mark.end():]
    else:prompt=prompt+'\n［語句を並べ替え］'
    for field in ('choices','choiceLabels','answer','sampleAnswer','choiceSet'):q.pop(field,None)
    q.update(kind='english-order',prompt=prompt,chunks=list(chosen),
             answerFields=[{'label':'語順','answer':' '.join(chosen),'language':'en'}],
             instruction=(q.get('sourcePages') or '語順整序')+' ｜ 語句をタップして英文を完成。すべて選ぶと自動採点します。選んだ語句を押すと戻せます。')
    # Keep the original question text and source solution in the explanation
    # rather than changing historical IDs, credit or stored result records.
    q['explanation']='正しい語順：'+' '.join(chosen)+'\n\n'+q['explanation']+'\n\n元の出題：'+old_prompt
    return True

# Source-checked special conditions. Fingerprints verify original printed token
# boundaries at build time; only permutations and individual altered or added
# forms are stored here. The private print questions remain in the protected bank.
SPECIAL = {
    'tw26-9-3b-2b-1': ('add', 'c9a8dc336964 1785cfc3bc6a 0d7925903f3e 663ea1bfffe5 663ea1bfffe5', '1 3 2 4 0 +for'),
    'tw26-9-3b-2b-2': ('add', 'd67e2e944994 166a154ba973 64879f7d6b96 85574fa07dae b9776d7ddf45', '1 +against 4 2 3 0'),
    'tw26-9-3b-2b-4': ('add', '6e55652b22a9 d5d6db2134c0 b1d6b91b67c2 b9776d7ddf45 89fc0f6aa492 e02a753f0c06', '5 +better 4 1 2 3 0'),
    'tw26-9-3b-2b-5': ('add', 'a4a00c840fc3 9e78b43ea00e 319b44c570a4 16b974583155 b9776d7ddf45 b9776d7ddf45', '4 3 0 5 1 +means/suggests 2'),
    'tw26-11-3b-2b-1': ('edit', 'a324d4e0cb6d ed142ddaa38e 93e065866311 193c45b52819 cab2644828bc cba06b5736fa a6b46dd0d1ae 8e7fc0236af4 dc2fc19d8fce 1eb79602411e', '6 8 7 5 2 4 9 3 0 1:disappeared'),
    'tw26-11-3b-2b-2': ('edit', '180366dd3b2c 46599c5bb5c3 d7f8d3e72469 df7682099c96 0895a532e404 a11ae06469c6 de7d1b721a1e de7d1b721a1e 2744ccd10c75 154d763b6a25 b9776d7ddf45 bb0347a468d9', '6 1:am 0 7 3 2 5 10 9 11 4 8'),
    'tw26-11-3b-2b-3': ('edit', '5ef5ef0364b6 82e05dae00a8 3fa405a8301a 6f5a5c61ccdb a4c3ed04a95a df7682099c96 64e8937abc6d 8e7fc0236af4 b9776d7ddf45 bc16f5825a9d 4d040d3f6466', '5 1 7 8 6 9 2 0 10 3 4'),
    'tw26-11-3b-2b-4': ('edit', 'a6278590a4ba adf5a890f0ae c5fc2700317a f3cca575ff7e 0b2c00ce4871 089857f9c407 282c0b38bfd0 c0f21d451463 a6b46dd0d1ae 6120d7ff00ac 15eaa75240ae 0695b563acde', '8 5 6 1 4 3 10 2 11 9 7:selling 0'),
    'tw26-11-3b-2b-5': ('edit', 'f502f2c0dca7 193c45b52819 354cbfc81426 354cbfc81426 6ca7ea2feefc 1c48f6310f1c 176473d73133 b8d31e852725 2cda85e504e1 48d492d08e9d 8e7fc0236af4', '8 1:had 0 4:keeping 2 5 7 3 9 10 6'),
    'tw26-12-2b-2b-3': ('omit', '3c01eba119e0 4f0a1f5aef53 7383711c1b05 dc2fc19d8fce 663ea1bfffe5 663ea1bfffe5 dc7c811b9561', '2 6 1 4 3 5'),
    'tw26-12-3b-2b-1': ('add', '46599c5bb5c3 372f7e2fd2d0 8e7fc0236af4 663ea1bfffe5 fa51fd49abf6 f83916135509 b9776d7ddf45 254bb97b57f1', '2 4 7 6 +way/person 1 5 3 0'),
    'tw26-12-3b-2b-5': ('omit', 'ca978112ca1b 28391d3bc64e cdc299378871 f9b0078b5df5 c6323a211701 1785cfc3bc6a f7ecefe85890 e74a03b075ba', '5 3 1 0 7 4 6'),
}

def _finger(text):
    from hashlib import sha256
    return sha256(' '.join(words(text)).encode()).hexdigest()[:12]

def _find_printed_groups(text):
    for m in re.finditer(r'[\[［【（(]([^\]］】）)]+)[\]］】）)]',text):
        pieces=[t.strip() for t in re.split(r'[,，/／、;；｜|]',m[1])]
        if len(pieces)>=3:yield pieces,m

def _special(q, recipe, prior_note=''):
    from itertools import product
    mode, keys, steps=recipe
    keys=keys.split()
    prompt=q['prompt']
    # Try exactly matching bracketed word banks first, then the original
    # alternatives or an explicit vocabulary line in the verified prompt.
    groups=list(_find_printed_groups(prompt))
    opts=q.get('choices')
    if isinstance(opts,list):groups.append((opts,None))
    groups.extend((p,None) for p,_ in _find_printed_groups(prior_note))
    want=Counter(keys)
    pool=None; mark=None
    for pieces,m in groups:
        if Counter(_finger(t) for t in pieces)!=want:continue
        spell={_finger(t):t for t in pieces}
        pool=[spell[k].strip() for k in keys];mark=m;break
    if pool is None:
        # Some photo transcriptions use whitespace-separated or labelled chips.
        # Require EVERY previously verified word/phrase with multiplicity in the
        # same original prompt. Never substitute an adaptation or invent a word.
        for text in [prompt,prior_note.partition('【原題｜')[2]]:
            matches={}
            counts=Counter()
            for segment in re.findall(r"[A-Za-z0-9'’\-]+(?:[ \t]+[A-Za-z0-9'’\-]+)*",text):
                tokens=segment.split()
                for start in range(len(tokens)):
                    for end in range(start+1,min(start+5,len(tokens))+1):
                        s=' '.join(tokens[start:end]);h=_finger(s)
                        if h in want:matches[h]=s;counts[h]+=1
            if all(counts[h]>=cnt for h,cnt in want.items()):
                pool=[matches[h] for h in keys];break
    if pool is None:return False
    pool=[v.replace('’', chr(39)).replace('‘', chr(39)) for v in pool]
    blocks=[];inds=[];basis=[]
    for step in steps.split():
        if step.startswith('+'):blocks.append(step[1:].split('/'));basis.append('□');continue
        i,_,change=step.partition(':');idx=int(i);inds.append(idx);basis.append(pool[idx])
        blocks.append(change.split('/') if change else [pool[idx]])
    variants=[' '.join(x) for x in product(*blocks)]
    assert len(inds)==len(set(inds))
    assert len(inds)==len(pool)-(mode=='omit')
    if mark is not None:prompt=prompt[:mark.start()]+'［語句を並べ替え］'+prompt[mark.end():]
    original=q['prompt']
    for f in ('answer','choices','choiceLabels','choiceSet','sampleAnswer'):q.pop(f,None)
    instruction={'add':'不足の1語は自分で入力し、語群と一緒に順番に追加。','omit':'不要な1語を残して語句を順にタップ。','edit':'指定の「'+pool[inds[0]]+'」で開始。語形を変えるときは「語形を変えて追加」を使う。'}[mode]
    q.update(kind='english-order',prompt=prompt,chunks=pool,orderRules={'mode':mode,'size':len(blocks)},
             answerFields=[{'label':'語順','answer':variants[0],'aliases':variants[1:],'format':'phrase','language':'en'},
                           {'label':'選択した元の語句','answer':' '.join(basis),'format':'phrase','language':'en'}],
             instruction=(q.get('sourcePages') or '語順整序')+' ｜ '+instruction+' 完成時に自動採点。')
    q['explanation']='正しい語順：'+' ／ '.join(variants)+'\n\n'+q['explanation']+'\n\n元の出題：'+original
    return True

def patch_order_ui(source):
    # Only the native reorder form gets a conditional dispatch. The caller's
    # real submit callback/drafts are passed through; storage and sync stay native.
    ident=r'[$A-Za-z_][$A-Za-z_0-9]*'
    p=rf'(?P<q>{ident})\.chunks\s*\?\s*(?P<fn>{ident})\(\s*(?P=q)\s*,\s*(?P<pos>{ident})\s*,\s*(?P<submit>{ident})\s*\)'
    hits=list(re.finditer(p,source))
    if len(hits)!=1:raise ValueError('Word-order dispatch anchor count: '+str(len(hits)))
    m=hits[0];prefix=source[max(0,m.start()-2000):m.start()]
    sources=re.findall(rf'({ident})\.drafts\.get\(\s*{re.escape(m["pos"])}\s*\)',prefix)
    if len(set(sources))!=1:raise ValueError('Word-order session anchor mismatch')
    q,pos,submit=m['q'],m['pos'],m['submit']
    new=f'{q}.chunks?({q}.orderRules?globalThis.quizConstrainedOrder({q},{pos},{submit},{sources[-1]}.drafts):{m["fn"]}({q},{pos},{submit}))'
    return source[:m.start()]+new+source[m.end():]
