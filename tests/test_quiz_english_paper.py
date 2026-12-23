import copy
import pytest
from pages_crypto import PackageError
from quiz_english_paper import update_originals

def fixture():
    qs=[dict(id='fixture-'+str(i),number=i,kind='translation',prompt='old phrasing',instruction='old',sampleAnswer='old',explanation='old') for i in range(457)]
    rows=[dict(id=q['id'], level='B',status='verified',question=dict(prompt='Synthetic?',instruction='Choose.',kind='multiple',choices=['x','y'],answer=0,explanation='Synthetic rationale.')) for q in qs]
    rows[3]=dict(id=qs[3]['id'],level=None,status='hold',reason='Unconfirmed key.')
    b={'banks':{'english-tw26-exercises.json':{'sections':[{'collection':'テストゼミ','questions':qs}]}}}
    return qs,rows,b

def test_change_original_without_copying_prior_grading_fields():
    qs,rows,b=fixture();update_originals(b,rows)
    assert qs[0]['id']=='fixture-0' and qs[0]['originalHistoryKey']!='fixture-0' and qs[0]['sourcePages']=='難易度 B'
    assert qs[0]['applied'] and qs[0]['answer']==0 and 'sampleAnswer' not in qs[0]
    assert qs[3]['englishOriginalArchive'] and qs[3]['englishOriginalLevel'] is None and 'Unconfirmed' in qs[3]['prompt']
    assert qs[3]['sampleAnswer']!='old'
@pytest.mark.parametrize('corrupt',['duplicate','drop','badanswer'])
def test_unknown_or_incomplete_supplement_rejected(corrupt):
    qs,rows,b=fixture()
    if corrupt=='duplicate':rows[1]['id']=rows[0]['id']
    if corrupt=='drop':rows.pop()
    if corrupt=='badanswer':rows[0]['question']['answer']=6
    with pytest.raises(PackageError):update_originals(b,rows)
