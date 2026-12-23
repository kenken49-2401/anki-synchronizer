import unittest
from quiz_english_restore import restore, archive_public, archive_english_translation
from quiz_explanation_updates import (
    classify_english_seminar, ENGLISH_TRANSLATION_ARCHIVE, ENGLISH_GENERAL_ARCHIVE_IDS,
    ENGLISH_GROUP_TOTALS, ENGLISH_COLLECTION_NAMES, ENGLISH_HANDOUT_GRAMMAR_IDS,
)
from pages_crypto import PackageError

class KnowledgeArchiveTests(unittest.TestCase):
    def test_examples(self):
        for qid, expected in {
            "tw26-9-2a-1a-1":"vocab",
            "tw26-11-2b-2a-2":"vocab",
            "tw26-11-2b-2a-1":"correction",
            "tw26-9-2b-sounds-1":"pronunciation",
            "tw26-11-2b-1bdef-1":"definition",
            "tw26-11-3b-2b-3":"ordering",
            "tw26-9-3b-2b-4":"ordering",
            "tw26-12-2b-2a-1":"writing",
            "tw26-9-2a-4syn-1":"synonyms",
            "tw26-12-2b-work01-1":"general",
        }.items():
            self.assertEqual(classify_english_seminar(qid),expected)
        self.assertEqual(sum(ENGLISH_GROUP_TOTALS.values()),457)
        self.assertEqual(len(ENGLISH_GENERAL_ARCHIVE_IDS),50)
        self.assertEqual(len(ENGLISH_HANDOUT_GRAMMAR_IDS),29)
        self.assertEqual(sum(ENGLISH_GROUP_TOTALS[k] for k in ('general','pronunciation','definition')),187)
        for k in ('general','pronunciation','definition'):
            self.assertEqual(ENGLISH_COLLECTION_NAMES[k],ENGLISH_TRANSLATION_ARCHIVE)
        with self.assertRaises(PackageError):
            classify_english_seminar("tw26-9-2a-nonexistent-1")

    def test_protected_program_archive_list(self):
        for old in ('"鉄壁 確認テスト","英語授業演習"', r'"\u9244\u58c1 \u78ba\u8a8d\u30c6\u30b9\u30c8","\u82f1\u8a9e\u6388\u696d\u6f14\u7fd2"'):
            source='const archived={english:new Set(['+old+'])};'
            out=archive_english_translation(archive_public(restore(source)))
            self.assertIn(ENGLISH_TRANSLATION_ARCHIVE,out)
            self.assertIn('センター現代社会（年度別・保管）',out)
            self.assertEqual(out,archive_english_translation(out))
