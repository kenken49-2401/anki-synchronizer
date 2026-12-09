"""Exercise the two local Pages sites together with synthetic encrypted cards."""
import base64
from datetime import datetime, timedelta, timezone
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import re
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from threading import Thread

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / '.venv/lib/python3.12/site-packages')]

from playwright.sync_api import expect, sync_playwright

from pages_crypto import decrypt
import pages_site
from test_pages import PASSWORD, PNG, snapshot


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


def fixture():
    raw = snapshot()
    now = datetime.now(timezone.utc)
    raw['synced_at'] = now.isoformat()
    raw['source'].update(kind='ankiweb', profile='Synthetic', timezone='UTC')
    first = raw['cards'][0]
    first.update(id=101, note_id=88, front='SYNTHETIC_CARD_101<img src="molecule.png" onerror="window.syntheticRan=true"><script>window.syntheticRan=true</script>',
                 back='<math href="https://invalid.example"><mfrac><mi>x</mi><mn>2</mn></mfrac></math>',
                 review_version='a' * 64, queue=2, due_date=(now - timedelta(days=1)).date().isoformat())
    raw['cards'] = [
        first, {**first, 'id': 102, 'front': 'Reverse question', 'back': 'Reverse answer', 'queue': 0, 'review_version': 'b' * 64},
        {**first, 'id': 103, 'front': 'Cloze […]', 'back': 'Cloze answer', 'queue': 0, 'review_version': 'c' * 64},
        {**first, 'id': 104, 'front': '', 'back': 'Unsupported front', 'queue': 0, 'review_version': 'd' * 64},
        {**first, 'id': 105, 'front': 'Buried', 'back': 'Buried answer', 'queue': -2},
    ]
    raw['reviews'] = [{'id': 1, 'card_id': 101, 'ease': 3, 'time_ms': 1000, 'type': 1}]
    raw['media'] = {'molecule.png': {'mime': 'image/png', 'data': base64.b64encode(PNG).decode()}}
    return raw


def check_deck_tree(page):
    tree = page.get_by_role('group', name='出題デッキ')
    organic = tree.get_by_role('button', name='化学 / 有機', exact=True)
    inorganic = tree.get_by_role('button', name='化学 / 無機', exact=True)
    chemistry = tree.locator('summary[aria-label="化学の子デッキ"]')
    expect(organic).to_be_hidden()
    chemistry.click()
    expect(organic).to_be_visible()
    expect(tree.get_by_role('button', name='すべてのデッキ')).to_have_attribute('aria-pressed', 'true')
    chemistry.click()
    expect(organic).to_be_hidden()
    chemistry.click()
    inorganic.click()
    expect(inorganic).to_have_attribute('aria-pressed', 'true')
    expect(page.get_by_text('Reverse question', exact=True)).to_be_visible()
    organic.click()
    expect(page.get_by_text('SYNTHETIC_CARD_101', exact=True)).to_be_visible()
    tree.get_by_role('button', name='化学を選択', exact=True).click()
    expect(page.get_by_text('SYNTHETIC_CARD_101', exact=True)).to_be_visible()
    tree.get_by_label('子デッキも含める').uncheck()
    expect(page.get_by_text('Cloze […]', exact=True)).to_be_visible()

    tree.locator('summary[aria-label="生物の子デッキ"]').click()
    expect(tree.get_by_role('button', name='生物を選択')).to_have_count(0)
    tree.locator('summary[aria-label="生物 / 分類の子デッキ"]').click()
    expect(tree.get_by_role('button', name='生物 / 分類 / 有機', exact=True)).to_be_visible()
    expect(organic).to_be_visible()
    assert page.evaluate('innerWidth === 360 && document.documentElement.scrollWidth === innerWidth')

    page.get_by_role('link', name='成績', exact=True).click()
    page.get_by_role('link', name='Ankiの成績', exact=True).click()
    page.get_by_text('カード別の成績').click()
    results = page.get_by_role('group', name='成績のデッキ')
    results.locator('summary[aria-label="化学の子デッキ"]').click()
    results.get_by_role('button', name='化学 / 無機', exact=True).click()
    expect(page.get_by_text('化学::無機 · Reverse question', exact=False)).to_be_visible()
    expect(page.get_by_text('化学::有機 · SYNTHETIC_CARD_101', exact=False)).to_have_count(0)
    assert page.evaluate('innerWidth === 360 && document.documentElement.scrollWidth === innerWidth')


def exercise(url, site, raw, deck_tree_only=False):
    accepted = []
    uncertain = [False]
    errors = []
    with sync_playwright() as p:
        chromium = os.environ.get('ANKI_QUIZ_CHROMIUM')
        browser = p.chromium.launch(executable_path=chromium, args=['--no-sandbox'])
        context = browser.new_context(viewport={'width': 360, 'height': 800}, is_mobile=True, has_touch=True)

        def mock_github(route):
            headers = {
                'access-control-allow-origin': '*',
                'access-control-allow-methods': 'GET, POST, OPTIONS',
                'access-control-allow-headers': 'authorization, content-type, x-github-api-version, accept',
            }
            request = route.request
            if request.method == 'OPTIONS':
                route.fulfill(status=204, headers=headers)
            elif request.url.endswith('/user') and request.method == 'GET':
                route.fulfill(status=200, headers=headers, json={'login': 'kenken49-2401'})
            elif request.url.endswith('/issues') and request.method == 'POST':
                body = json.loads(request.post_data)['body']
                assert 'SYNTHETIC_CARD' not in body and 'card_id' not in body
                accepted.append(decrypt(json.loads(body.splitlines()[2]), PASSWORD))
                if uncertain[0]:
                    route.abort()
                else:
                    route.fulfill(status=201, headers=headers, json={'number': len(accepted)})
            else:
                raise AssertionError('Unexpected outbound request')

        def quiz_bank(route):
            file_name = route.request.url.split('?', 1)[0].rsplit('/', 1)[-1]
            if file_name == 'explanations.json':
                route.fulfill(json={})
                return
            route.fulfill(json={'sections': [{
                'id': 'synthetic-bank', 'title': 'Synthetic bank', 'questions': [{
                    'id': 'synthetic-' + file_name, 'kind': 'multiple', 'prompt': 'Pick A.',
                    'choices': ['A', 'B'], 'answer': 0,
                }],
            }]})

        context.route(re.compile(r'/review-test-app/(questions|chemistry|physics|mathematics|politics-economics|public-studies|explanations)\.json(?:\?|$)'), quiz_bank)
        context.route('https://api.github.com/**', mock_github)
        page = context.new_page()
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(url + '/review-test-app/')
        expect(page.get_by_role('button', name='練習を始める', exact=True)).to_be_enabled()
        expect(page.get_by_role('heading', name='一問一答クイズ', exact=True)).to_be_visible()
        page.get_by_role('button', name='練習を始める', exact=True).click()
        page.locator('button.choice').first.click()
        expect(page.locator('.feedback')).to_be_visible()
        ordinary_before = page.evaluate("localStorage.getItem('review-test-app:history:v1')")
        assert ordinary_before and ordinary_before != '{}'
        page.get_by_role('link', name='問題', exact=True).click()
        page.get_by_role('link', name='Ankiのデッキ', exact=True).click()
        frame = page
        expect(page.locator('#nav-home')).to_have_attribute('aria-current', 'page')
        assert not page.locator('iframe').count()
        frame.get_by_label('Anki Atlasの閲覧パスワード', exact=True).fill(PASSWORD)
        frame.get_by_role('button', name='Ankiに接続', exact=True).click()
        expect(frame.get_by_text('クイズ正答率（初期値・初回取り込み時のAnki） 100%', exact=False)).to_be_visible()
        if deck_tree_only:
            check_deck_tree(page)
            assert not accepted and not errors, errors
            assert page.evaluate("localStorage.getItem('review-test-app:history:v1')") == ordinary_before
            if screenshot := os.environ.get('ANKI_QUIZ_SCREENSHOT'):
                page.screenshot(path=screenshot, full_page=True)
            browser.close()
            return
        expect(frame.locator('.anki-quiz-side img')).to_have_attribute('src', re.compile(r'blob:.*'))
        frame.locator('.anki-quiz-side img').evaluate('(img) => img.decode()')
        assert not frame.locator('.anki-quiz-card').evaluate('() => Boolean(window.syntheticRan)')
        assert page.evaluate('document.documentElement.scrollWidth === innerWidth')
        assert frame.locator('html').evaluate('(html) => html.scrollWidth === innerWidth')
        frame.get_by_role('button', name='答えを見る').click()
        expect(frame.locator('math mfrac')).to_be_visible()
        assert frame.locator('math').get_attribute('href') is None
        if screenshot := os.environ.get('ANKI_QUIZ_SCREENSHOT'):
            page.evaluate('window.scrollTo(0, 0)')
            frame.locator('html').evaluate('() => window.scrollTo(0, 0)')
            page.screenshot(path=screenshot)
        frame.get_by_role('button', name='不正解', exact=True).click()
        expect(frame.get_by_text('不正解をクイズ履歴に保存しました。')).to_be_visible()
        expect(frame.get_by_text('Reverse question', exact=True)).to_be_visible()
        expect(frame.get_by_text('Anki正答率（最新の読み込み） 未回答')).to_be_visible()
        frame.get_by_role('button', name='答えを見る').click()
        frame.get_by_role('button', name='正解', exact=True).click()
        expect(frame.get_by_text('Cloze […]', exact=True)).to_be_visible()
        frame.get_by_role('button', name='しばらく出さない').click()
        expect(frame.get_by_text('出題を休止しました。', exact=False)).to_be_visible()
        frame.get_by_role('link', name='成績', exact=True).click()
        frame.get_by_role('link', name='Ankiの成績', exact=True).click()
        expect(page.locator('#nav-stats')).to_have_attribute('aria-current', 'page')
        frame.get_by_text('出題休止中（1枚）').click()
        frame.get_by_role('button', name='出題を再開').click()
        expect(frame.get_by_text('出題休止中（0枚）')).to_be_visible()
        frame.get_by_text('前面または背面が表示できないカード（1枚）').click()
        expect(frame.get_by_text('日本語 · 図・書式付きカード · #104', exact=True)).to_be_visible()

        frame.get_by_text('Ankiへの送信設定', exact=True).click()
        frame.get_by_label('GitHubトークン', exact=False).fill('github_pat_synthetic_test_1234567890')
        frame.get_by_role('button', name='送信設定を保存').click()
        expect(frame.get_by_text('Ankiへの送信設定を保存しました。')).to_be_visible()
        frame.get_by_text('カード別の成績').click()
        frame.get_by_label('表示するカード').select_option('wrong')
        expect(frame.get_by_text('クイズ 0%（0 / 1）', exact=False)).to_be_visible()
        frame.get_by_text('クイズの回答履歴（2件）').click()
        expect(frame.locator('.anki-quiz-panel ol li').first).to_contain_text('正解 ·')
        expect(frame.locator('.anki-quiz-panel ol li').nth(1)).to_contain_text('不正解 ·')
        stored = page.evaluate('JSON.stringify(localStorage)')
        assert 'SYNTHETIC_CARD' not in stored and 'answeredAt' not in stored and 'github_pat_' not in stored
        frame.get_by_role('button', name='同期候補を確認').click()
        expect(frame.get_by_text('不正解 → Again', exact=False)).to_be_visible()
        expect(frame.get_by_text('正解 → Good', exact=False)).to_be_visible()
        assert not accepted

        raw['cards'][1]['review_version'] = 'f' * 64
        raw['synced_at'] = datetime.now(timezone.utc).isoformat()
        pages_site.build_site(pages_site.prepare_snapshot(raw), PASSWORD, site)
        frame.get_by_role('button', name='内容を確定して2件送信').click()
        expect(frame.get_by_text('同期候補を確認し直してください。', exact=False)).to_be_visible()
        assert not accepted

        uncertain[0] = True
        frame.get_by_role('button', name='同期候補を確認').click()
        frame.get_by_role('button', name='内容を確定して1件送信').click()
        expect(frame.get_by_text('送信結果を確認できません。', exact=False)).to_be_visible()
        assert len(accepted) == 1 and accepted[0]['card_id'] == 101 and accepted[0]['rating'] == 'again'
        frame.get_by_role('button', name='同期候補を確認').click()
        expect(frame.get_by_text('送信できる新しい回答はありません。', exact=False)).to_be_visible()
        assert len(accepted) == 1

        # The same version without a competing review can be accepted as Good.
        uncertain[0] = False
        raw['cards'][1]['review_version'] = 'b' * 64
        raw['synced_at'] = datetime.now(timezone.utc).isoformat()
        pages_site.build_site(pages_site.prepare_snapshot(raw), PASSWORD, site)
        frame.get_by_role('button', name='同期候補を確認').click()
        frame.get_by_role('button', name='内容を確定して1件送信').click()
        expect(frame.locator('.anki-quiz-panel').last.get_by_text('1件の送信を受け付けました。', exact=False)).to_be_visible()
        assert len(accepted) == 2 and accepted[1]['card_id'] == 102 and accepted[1]['rating'] == 'good'
        expect(frame.get_by_text('この端末の送信済み・確認待ち（現在のカード版） 2枚')).to_be_visible()
        frame.get_by_role('button', name='同期候補を確認').click()
        expect(frame.get_by_text('送信できる新しい回答はありません。', exact=False)).to_be_visible()
        assert len(accepted) == 2

        other_tab = context.new_page()
        other_tab.goto(url + '/anki-synchronizer/?embed=quiz#quiz')
        other_tab.get_by_label('パスワード', exact=True).fill(PASSWORD)
        other_tab.get_by_role('button', name='ログイン', exact=True).click()
        expect(other_tab.get_by_text('Cloze […]', exact=True)).to_be_visible()

        raw['synced_at'] = (datetime.now(timezone.utc) - timedelta(hours=2)).isoformat()
        pages_site.build_site(pages_site.prepare_snapshot(raw), PASSWORD, site)
        frame.get_by_role('button', name='同期候補を確認').click()
        expect(frame.get_by_text('公開データが変わりました。', exact=False)).to_be_visible()
        frame.get_by_role('button', name='Ankiからログアウト', exact=True).click()
        expect(frame.get_by_label('Anki Atlasの閲覧パスワード', exact=True)).to_be_visible()
        assert frame.get_by_text('SYNTHETIC_CARD_101', exact=False).count() == 0
        expect(other_tab.get_by_label('パスワード', exact=True)).to_be_visible()
        assert other_tab.get_by_text('Cloze […]', exact=True).count() == 0

        page.get_by_role('link', name='問題', exact=True).click()
        page.get_by_role('button', name='練習を始める', exact=True).click()
        expect(page).to_have_url(url + '/review-test-app/#quiz')
        assert page.evaluate("localStorage.getItem('review-test-app:history:v1')") == ordinary_before
        assert not errors, errors
        browser.close()


if __name__ == '__main__':
    quiz_repo = Path(sys.argv[1]).resolve()
    with TemporaryDirectory() as temp:
        directory = Path(temp)
        atlas_site = directory / 'anki-synchronizer'
        (directory / 'review-test-app').symlink_to(quiz_repo, target_is_directory=True)
        raw = fixture()
        deck_tree_only = '--deck-tree' in sys.argv[2:]
        if deck_tree_only:
            for card, deck in zip(raw['cards'], ['化学::有機', '化学::無機', '化学', '生物::分類::応用', '生物::分類::有機'], strict=True):
                card['deck'] = deck
        pages_site.MEDIA_CHUNK_BYTES = 100  # Exercise the lazy encrypted image loader.
        pages_site.build_site(pages_site.prepare_snapshot(raw), PASSWORD, atlas_site)
        with ThreadingHTTPServer(('127.0.0.1', 0), partial(QuietHandler, directory=directory)) as server:
            thread = Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                exercise(f'http://127.0.0.1:{server.server_port}', atlas_site, raw, deck_tree_only)
            finally:
                server.shutdown()
    print('Anki quiz browser integration passed')
