import unittest
from copy import deepcopy
from quiz_explanation_updates import append_public_split_sections
from quiz_english_restore import restore, archive_public
from pages_crypto import PackageError

class PublicSplitTests(unittest.TestCase):
    def test_archive_patch_idempotent(self):
        before="const archivedCollections={kanbun:new Set(['旧漢文']),english:new Set(['鉄壁 確認テスト','英語授業演習'])};"
        after=archive_public(restore(before))
        self.assertEqual(archive_public(restore(after)),after)
        self.assertIn('"public-studies":new Set(["センター現代社会（年度別・保管）"])',after)
        self.assertNotIn('英語授業演習',after)
    def test_append_and_reject_duplicate(self):
        original={'id':'s-center-public-2019-main','questions':[{'id':'original','answer':2}]}
        bank={'banks':{'public-studies.json':{'sections':[deepcopy(original)]}}}
        q=dict(id='s-public-choice-2019-1-A',number=1,kind='true-false',sourceChoices=['2019-1-A'],choices=['正しい','誤り'],answer=1,prompt='例文',explanation='理由')
        sec=dict(id='s-public-split-1',collection='センター試験 現代社会（集中講義・分野別）',questions=[q])
        append_public_split_sections(bank,[sec]);append_public_split_sections(bank,[sec])
        self.assertEqual(bank['banks']['public-studies.json']['sections'],[original,sec])
        bad=dict(sec,id='s-public-split-2')
        with self.assertRaises(PackageError): append_public_split_sections(bank,[bad])
