from copy import deepcopy
import hashlib,json,unittest
from quiz_english_originals import add_originals_to_specification
from quiz_explanation_updates import apply_explanation_updates
from pages_crypto import PackageError

class OriginalTests(unittest.TestCase):
 def setUp(self):
    self.q={'id':'tw26-11-2b-1a-1','explanation':'Existing.','prompt':'Unchanged','answer':2}
    self.data={'banks':{'english-tw26-exercises.json':{'sections':[{'questions':[self.q]}]}}}
    self.row={'id':self.q['id'],'before_sha256':hashlib.sha256(b'Existing.').hexdigest(),'text':'Existing.\n\n【原題｜Example・1】\nSelect a word.\nA. dog\nB. cat'}
 def test_only_append_idempotent(self):
    expected=dict(self.q,explanation=self.row['text'])
    spec=json.loads(add_originals_to_specification(b'[]',[self.row]))
    for _ in range(2):apply_explanation_updates(self.data,spec)
    self.assertEqual(expected,self.q)
 def test_reject_duplicate_wrong_category_missing_body_overwrite(self):
    for bad in [[self.row]*2,[dict(self.row,id='other')],[dict(self.row,text='Existing.\n\n【原題｜1】\n')],[dict(self.row,text=self.row['text'].replace('Existing.','New.'))]]:
      with self.assertRaises(PackageError):add_originals_to_specification(b'[]',bad)
 def test_refuse_changed_source(self):
    spec=json.loads(add_originals_to_specification(b'[]',[self.row]))
    self.q['explanation']='newer text'
    with self.assertRaises(PackageError):apply_explanation_updates(self.data,spec)
