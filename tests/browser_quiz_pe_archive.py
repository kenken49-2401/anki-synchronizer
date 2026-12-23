"""Real protected quiz entry: archival projection preserves missed PE cards.

Uses only synthetic score histories and the matching source checkout. No real
GitHub requests or private scores. Run with QUIZ_REFERENCE and CHROME_BIN.
"""
import base64
import gzip
import json
import os
from functools import partial
from http.server import ThreadingHTTPServer
from threading import Thread
from urllib.parse import urlsplit
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from playwright.sync_api import sync_playwright, expect
from browser_quiz_sync_recovery import SourceHandler, ROOT, PASSWORD, SOURCE, fx
from pages_crypto import encrypt
from quiz_pe_archive_hooks import patch_pe_archive


class ArchiveHandler(SourceHandler):
    def do_GET(self):
        if urlsplit(self.path).path == '/legacy/app.js':
            data = patch_pe_archive((SOURCE / 'app.js').read_text()).encode()
            self.send_response(200)
            self.send_header('Content-Type', 'text/javascript')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        super().do_GET()


BAD = 's-center-seikei-2015-follow-q23-tf-2'
GOOD = 's-center-seikei-2017-main-q12-tf-3'
BAD_LABEL = '1999年末の米国企業では、日本企業より他人資本の割合が大きい。'
GOOD_LABEL = '出題当時に2022年までの脱原発を予定していた国は'
REMOTE = '2a3d182b-1101-4c55-86e8-e22434512667'


def labels(page):
    # Click the actual lazy rendering components, not internal data structures.
    collection = page.locator('.stats-list > .score-group').filter(
        has=page.locator(':scope > summary').filter(has_text='センター試験 テーマ別・選択肢別'))
    # :scope in a nested filter varies across Chromium versions.
    if collection.count() == 0:
        collection = page.locator('.stats-list > .score-group').filter(
            has_text='センター試験 テーマ別・選択肢別')
    expect(collection).to_have_count(1)
    collection.evaluate('(d) => { d.open=true; for(const s of d.querySelectorAll(":scope > details")) s.open=true; }')
    expect(collection.locator('.score-launch').first).to_be_visible()
    return collection


def archive(page):
    shelf = page.locator('details.score-section').filter(has=page.locator('summary').get_by_text('アーカイブ済みの教材', exact=True))
    expect(shelf).to_have_count(1)
    shelf.locator(':scope > summary').click()
    expect(shelf.locator('.score-group').first).to_be_visible()
    shelf.evaluate('(d) => { for(const s of d.querySelectorAll(".score-group, .score-section")) s.open=true; }')
    return shelf


def main():
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(ArchiveHandler, directory=ROOT/'web')) as server:
        key=AESGCM.generate_key(bit_length=256)
        def seal(name, buf):
            iv=os.urandom(12)
            return iv+AESGCM(key).encrypt(iv,gzip.compress(buf),name.encode())
        server.files={
            'atlas-access.enc.json':json.dumps(encrypt({'format':'atlas-access-v1','quiz':base64.b64encode(key).decode()},PASSWORD)).encode(),
            'quiz-code.bin':seal('quiz-code.bin',b'export async function start(){await import(location.origin+"/legacy/app.js");}'),
            'quiz-bank.bin':seal('quiz-bank.bin',b'{"banks":{},"media":{}}')}
        Thread(target=server.serve_forever,daemon=True).start()
        base=f'http://127.0.0.1:{server.server_port}'
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=os.environ.get('CHROME_BIN'),args=['--no-sandbox'])
            signer=browser.new_page()
            signer.goto(base+'/legacy/github-sync.mjs')
            current={'version':1,'paper':{'id':'synthetic-paper','results':{}},'devices':{REMOTE:{
                BAD:{'attempts':2,'correct':1,'lastCorrect':True,'lastAt':1},
                GOOD:{'attempts':1,'correct':1,'lastCorrect':True,'lastAt':1}
            }}}
            def encrypted():
                return signer.evaluate("async ([h,k])=>(await import('./github-sync.mjs')).encryptHistory(h,k)",[current,fx.KEY])
            mock=fx.MockGitHub(encrypted())
            contexts=[browser.new_context(viewport={'width':1280,'height':900}),browser.new_context(viewport={'width':375,'height':810},is_mobile=True,has_touch=True)]
            pages=[]
            for c in contexts:
                c.route('**/*',mock.handle)
                p=c.new_page()
                p.set_default_timeout(25000)
                p.goto(base+'/quiz.html#stats')
                f=p.locator('#atlas-password')
                f.fill(PASSWORD)
                f.press('Enter')
                expect(p.locator('[data-sync-recovery]')).to_be_visible()
                p.locator('#subject-select').select_option('politics-economics')
                p.evaluate("""()=>new Promise((ok,bad)=>{const r=indexedDB.open('review-test-app:practice-results:v1',1);r.onupgradeneeded=()=>{r.result.createObjectStore('index',{keyPath:'id'}).createIndex('date','endedAt');r.result.createObjectStore('details',{keyPath:'id'})};r.onsuccess=()=>{r.result.close();ok()};r.onerror=()=>bad(r.error)})""")
                active=labels(p)
                expect(active.get_by_text(BAD_LABEL,exact=False)).to_have_count(1)
                expect(active.get_by_text(GOOD_LABEL,exact=False)).to_have_count(1)
                pages.append(p)
            for p in pages:
                fx.connect(p)
                expect(p.get_by_text('アーカイブ済みの教材',exact=True)).to_be_visible()
                active=labels(p)
                expect(active.get_by_text(BAD_LABEL,exact=False)).to_have_count(1)
                expect(active.get_by_text(GOOD_LABEL,exact=False)).to_have_count(0)
                shelf=archive(p)
                expect(shelf.get_by_text(GOOD_LABEL,exact=False)).to_have_count(1)
                expect(shelf.get_by_text(BAD_LABEL,exact=False)).to_have_count(0)
                assert mock.writes == 0
            # A later answer from another device makes the archived item wrong.
            current['devices'][REMOTE][GOOD]={'attempts':2,'correct':1,'lastCorrect':False,'lastAt':2}
            mock.content=base64.b64encode(json.dumps(encrypted()).encode()).decode()
            mock.sha=mock.hash()
            for p in pages:
                fx.sync_now(p)
                active=labels(p)
                expect(active.get_by_text(GOOD_LABEL,exact=False)).to_have_count(1)
                expect(active.get_by_text(BAD_LABEL,exact=False)).to_have_count(1)
            assert mock.writes == 0
            browser.close()
            print('PASS: protected entry desktop and mobile: unknown history fail-open, old incorrect retained despite newest correct, known clear card archived, later remote wrong restores it; no remote writes.')
        server.shutdown()

if __name__ == '__main__':
    main()
