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

class ConstrainedTests(unittest.TestCase):
    def special(self,chips, mode, steps):
        from quiz_word_order import _special,_finger
        q=dict(id='fixture',prompt='Complete: ('+', '.join(chips)+').',explanation='Source checked.',sourcePages='B', originalHistoryKey='key')
        assert _special(q,(mode,' '.join(map(_finger,chips)),steps))
        return q
    def test_add_keeps_missing_word_hidden_and_marks_its_slot(self):
        q=self.special(['bank','walked','we'],'add','2 1 +to/toward 0')
        assert q['chunks']==['bank','walked','we']
        a,b=q['answerFields']
        assert a['answer']=='we walked to bank' and a['aliases']==['we walked toward bank']
        assert b['answer']=='we walked □ bank' and q['orderRules']['size']==4
    def test_inflected_answer_and_underlying_word_order_verified(self):
        q=self.special(['work','I','have'],'edit','1 2 0:worked')
        assert q['answerFields'][0]['answer']=='I have worked'
        assert q['answerFields'][1]['answer']=='I have work'
        assert 'worked' not in q['chunks'] and '「I」' in q['instruction']
    def test_superfluous_word_stays_in_pool(self):
        q=self.special(['hungry','we','are','an'],'omit','1 2 0')
        assert len(q['chunks'])==4 and q['orderRules']['size']==3
        assert q['answerFields'][0]['answer']=='we are hungry'
    def test_decline_on_missing_source_token(self):
        from quiz_word_order import _special,_finger
        q={'prompt':'[I, we, you]', 'explanation':'anything'}
        before=deepcopy(q)
        assert not _special(q,('edit',' '.join(map(_finger,['I','am','you'])),'0 1 2'))
        assert q==before
    def test_native_hook_only_changes_reorder_dispatch(self):
        from quiz_word_order import patch_order_ui
        a='let h=x.structure?m(s.drafts.get(p)):x.chunks?R(x,p,go):N();'
        b=patch_order_ui(a)
        assert 'globalThis.quizConstrainedOrder(x,p,go,s.drafts)' in b and 'R(x,p,go)' in b
        with self.assertRaises(ValueError):patch_order_ui('let x=1')
