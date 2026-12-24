import subprocess
import pytest
from pages_crypto import PackageError
from quiz_comment_hooks import patch_catalog

@pytest.mark.parametrize('source', [
    '''function count(q) { return globalThis.quizExamCredit.count(q, state(q)); }
function catalogProgress(questions, title) { const unique = [...new Map(questions.map(q => [q.id,q])).values()];const result=el('small',null,'catalog-progress');return result; }''',
    '''function a(e){return globalThis.quizExamCredit.count(e,t(e))}function b(e,n){let s=[...new Map(e.map(r=>[r.id,r])).values()],l=i("small",null,"catalog-progress");return l}'''
])
def test_catalog_hook_recognizes_readable_and_compact_forms(source):
    result = patch_catalog(source)
    assert result.count('globalThis.quizQuestionCatalog(') == 1
    subprocess.run(['node','--check','--input-type=module'],input=result,text=True,check=True)

def test_catalog_hook_rejects_unrecognized_program():
    with pytest.raises(PackageError):
        patch_catalog('function q(){return "catalog-progress"}')
