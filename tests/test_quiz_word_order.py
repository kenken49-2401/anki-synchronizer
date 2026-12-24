from copy import deepcopy
import unittest
from quiz_word_order import convert_order, candidate_orders

class WordOrderTests(unittest.TestCase):
    def fixture(self):
        return dict(id='tw26-9-3a-4order-1',originalSeminar=True,kind='multiple',
                    prompt='[book, found, I, the].',instruction='3番目の語を選べ。',
                    choices=['book','found','I','the'],answer=3,
                    explanation='I found the book.',sourcePages='難易度 B',
                    originalHistoryKey='stable-key')
    def test_converts_and_preserves_key(self):
        q=self.fixture()
        assert convert_order(q,'I found the book.')
        assert q['chunks']==['I','found','the','book']
        assert q['answerFields']==[{'label':'語順','answer':'I found the book','language':'en'}]
        assert q['originalHistoryKey']=='stable-key'
        assert 'choices' not in q and 'answer' not in q and 'sampleAnswer' not in q
    def test_conflicting_original_position_keeps_existing(self):
        q=self.fixture();q['answer']=1;before=deepcopy(q)
        assert not convert_order(q,'I found the book.')
        assert q==before
    def test_repeated_words_and_phrases(self):
        assert candidate_orders(['a','a','saw','man with','I','dog'],'I saw a man with a dog')=={('I','saw','a','man with','a','dog')}
    def test_multiple_orders_fail_closed(self):
        q=self.fixture();q['explanation']='I found the book. Found I the book.'
        assert not convert_order(q,'I found the book.')
    def test_archived_untouched(self):
        q=self.fixture();q['englishOriginalArchive']=True;before=deepcopy(q)
        assert not convert_order(q,'I found the book.') and q==before
