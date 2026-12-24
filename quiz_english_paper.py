"""Build original-paper practice items only from the authenticated supplement.

Keep question IDs used in comments, old results and personal paper marks. A
separate versioned key is for practice on the original rather than adaptations.
"""
from copy import deepcopy
from pages_crypto import PackageError
from quiz_word_order import IDS, convert_order

EXTRA_STORE = frozenset(['tw26-11-2b-interview-1','tw26-11-3b-translation-1',
                         *(f'tw26-12-3b-1c-{n}' for n in (1,2,3))])
PURPOSE=b'quiz-english-paper-v1'
FIELDS={'kind','language','prompt','instruction','sampleAnswer','choices','choiceLabels','answer','explanation','figure','originalFigurePng','choiceSet'}
BASE={'id','number'}

def update_originals(bank, rows):
    if rows is None:
        return
    sections=bank["banks"]["english-tw26-exercises.json"]["sections"]
    allitems=[q for s in sections if s['collection']=='テストゼミ' for q in s['questions']]
    expected={q['id'] for q in allitems}
    data={r['id']:r for r in rows}
    if len(rows)!=457 or len(data)!=457 or set(data)!=expected:
        raise PackageError('English source coverage mismatch')
    converted=[]; unresolved=[]
    for q in allitems:
        key=q['id']; r=data[key]; previous_sample=q.get('sampleAnswer'); previous_note=q.get('explanation','')
        if any(k not in FIELDS|BASE for k in q):
            raise PackageError('Unknown English source field')
        level=r['level']
        if level not in (None,'A','B','C','D'):raise PackageError('Invalid English difficulty')
        badge='難易度 '+(level or '保留')
        reason=r.get('reason','')
        ready=r['status']=='verified'
        if ready:
            v=deepcopy(r['question'])
            if not set(v)<=FIELDS or not v.get('prompt') or not v.get('instruction') or not v.get('explanation'):
                raise PackageError('Invalid English original fields')
            if v.get('kind')=='translation':
                if not v.get('sampleAnswer') or 'choices' in v: raise PackageError('Invalid original self-check')
            elif v.get('kind')=='multiple':
                if type(v.get('answer')) is not int or not 0<=v['answer']<len(v['choices']) or len(v['choices'])<2:raise PackageError('Invalid original choice')
            elif v.get('kind')=='multi':
                g=v['choiceSet']
                if not g['answers'] or not set(g['answers'])<=set(g['choices']):raise PackageError('Invalid multiple-selection original')
            else:raise PackageError('Unsupported original response')
            qcopy={k:q[k] for k in BASE};q.clear();q.update(qcopy,**v)
            q['originalHistoryKey']=key+'-paper-original-v1'
            q['originalSeminar']=True
        else:
            if not reason:raise PackageError('Unidentified hold reason')
            # The archived previous wording is a record, not an available substitute for a missing original.
            q['prompt']='【原題の出題保留】'+reason
            for field in ('choices','choiceLabels','answer','sampleAnswer'):q.pop(field,None)
            q.update(kind='translation',sampleAnswer='出題保留',explanation='確認できるまで採点・演習の対象外です。')
            q['originalHistoryKey']=key+'-paper-hold-v1'
        q['englishOriginalArchive']=bool(not ready or key in EXTRA_STORE or r.get('archive'))
        q['englishOriginalLevel']=level
        q['sourcePages']=badge
        q['instruction']=badge+' ｜ '+(q.get('instruction','') if ready else '原題を確認できるまで保管')
        q['explanation']+='\n\n'+badge+('（'+r['benchmark']+'）' if r.get('benchmark') else '')+('\n保管理由：'+reason if reason else '')
        # Ordinary practice feedback for English multiple choice does not normally display explanations.
        if ready:q['applied']=True
        if ready and key in IDS and not q.get('englishOriginalArchive'):
            (converted if convert_order(q,previous_sample, previous_note) else unresolved).append(key)
    print(f'English word-order: converted {len(converted)}; unresolved {len(unresolved)}: '+','.join(unresolved))
