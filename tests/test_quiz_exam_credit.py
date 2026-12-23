import subprocess
import pytest
from quiz_exam_credit import patch_exam_credit

COUNT = 'function c(q){return p(q,h)??{attempts:0,correct:0,lastCorrect:null}}'

def test_readable_and_minified():
    for s in (COUNT, 'function count(question) { return practiceCount(question,history) ?? { attempts: 0, correct: 0, lastCorrect: null }; }'):
        result=patch_exam_credit(s)
        assert 'globalThis.quizExamCredit.count(' in result
        subprocess.run(['node','--check','--input-type=module'],input=result,text=True,check=True)

def test_hook_requires_unique_signature():
    with pytest.raises(ValueError):
        patch_exam_credit("let x=1")
    with pytest.raises(ValueError):
        patch_exam_credit(COUNT*2)
