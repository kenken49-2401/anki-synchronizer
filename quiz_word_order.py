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

def convert_order(q, adapted_answer):
    if q.get('id') not in IDS or q.get('englishOriginalArchive') or not q.get('originalSeminar'):return False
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
