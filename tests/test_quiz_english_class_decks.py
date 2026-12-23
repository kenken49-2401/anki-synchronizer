import unittest
from copy import deepcopy
from quiz_explanation_updates import reorganize_english_class_decks
from pages_crypto import PackageError

class EnglishClassDeckTests(unittest.TestCase):
    def build(self):
        rows=[]
        for count, total, prefix in ((8,236,'words'),(14,457,'zemi'),(1,29,'grammar')):
            for i in range(count):
                sid = f's-english-tw26-t{i+1}-1' if prefix=='words' else f's-english-tw26-{i//2+1}-1{"a" if i%2==0 else "b"}' if prefix=='zemi' else 's-english-tw26-grammar09'
                size = total//count +(i < total%count)
                rows.append(dict(id=sid, collection='英語授業演習', questions=[dict(id=f'{prefix}-{i}-{j}',prompt='example',answer=j%2,explanation='original explanation') for j in range(size)]))
        return {'banks':{'english-tw26-exercises.json':{'sections':rows}}}
    def test_reorganizes_without_changing_fields_or_ids(self):
        bank=self.build(); before=deepcopy(bank); reorganize_english_class_decks(bank)
        after=deepcopy(bank); reorganize_english_class_decks(bank); self.assertEqual(after,bank)
        old=before['banks']['english-tw26-exercises.json']['sections']
        new=bank['banks']['english-tw26-exercises.json']['sections']
        self.assertEqual([s['collection'] for s in new], ['英単語テスト']*8+['テストゼミ']*14+['授業プリント'])
        for a,b in zip(old,new): self.assertEqual(dict(a,collection=b['collection']),b)
        self.assertEqual(sum(len(s['questions']) for s in new),722)
    def test_unrecognized_source_rejected(self):
        bank=self.build(); bank['banks']['english-tw26-exercises.json']['sections'][0]['id']='unknown'
        with self.assertRaises(PackageError): reorganize_english_class_decks(bank)
