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
from quiz_comment_hooks import patch_question_clock, patch_catalog
from quiz_exam_credit import patch_exam_credit


class TimerHandler(SourceHandler):
    def do_GET(self):
        if urlsplit(self.path).path == '/legacy/app.js':
            data = patch_catalog(patch_exam_credit(patch_question_clock((SOURCE / 'app.js').read_text()))).encode()
            self.send_response(200)
            self.send_header('Content-Type', 'text/javascript')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        super().do_GET()



def main():
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(TimerHandler, directory=ROOT/'web')) as server:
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

            for width in (375,1280):
                page=browser.new_page(viewport={'width':width,'height':810},is_mobile=width==375)
                page.route('**/*', lambda r: r.continue_() if r.request.url.startswith(base) else r.abort())
                page.goto(base+'/quiz.html#stats')
                f=page.locator('#atlas-password')
                f.fill(PASSWORD);f.press('Enter')
                page.locator('#subject-select').select_option('chemistry')
                # Exercise the actual catalog UI and a four-state fixture without user records.
                page.locator('a[href="#home"]').first.click()
                legend=page.locator('.catalog-progress .catalog-legend').first
                expect(legend).to_contain_text('未回答')
                assert page.locator('.catalog-track').first.evaluate('(el)=>el.scrollWidth<=el.clientWidth')
                stats=page.evaluate("""() => {const qs=[{id:'a'},{id:'b'},{id:'c'},{id:'d'},{id:'a'}];const read=q=>({a:{attempts:1,lastCorrect:true},b:{attempts:2,lastCorrect:false},c:{attempts:1,lastCorrect:true,review:{marked:true}},d:{attempts:0}}[q.id]);const el=globalThis.quizQuestionCatalog(qs,'fixture',read);return Array.from(el.querySelectorAll('.catalog-track span')).map(x=>[x.dataset.state,x.style.width]);}""")
                assert stats == [['correct','25%'],['wrong','25%'],['review','25%'],['pending','25%']], stats
                page.locator('a[href="#stats"]').first.click()
                page.clock.install()
                fx.question(page).click()
                timer=page.locator('#quiz-limit')
                expect(timer).to_contain_text('残り')
                assert timer.evaluate('(el)=>getComputedStyle(el).color') == 'rgb(255, 221, 67)'
                assert timer.evaluate('(el)=>parseFloat(getComputedStyle(el).fontSize)') >= 18
                assert page.locator('.quiz-timer-bar .shell').first.evaluate('(el)=>el.scrollWidth<=el.clientWidth')
                page.clock.run_for(2000)
                before=timer.inner_text()
                page.evaluate("document.hasFocus=()=>false;window.dispatchEvent(new Event('blur'))")
                page.clock.run_for(5000)
                assert timer.inner_text()==before
                page.evaluate("document.hasFocus=()=>true;window.dispatchEvent(new Event('focus'))")
                page.clock.fast_forward(400000)
                expect(timer).to_contain_text('時間超過')
                expect(page.locator('.feedback:visible').first).to_contain_text('不正解')
                page.clock.run_for(2000)
                page.get_by_role('button', name='進捗に戻る').click()
                expect(fx.question(page)).to_contain_text('0%（0/1）')
                page.close()
            browser.close()
            print('PASS: desktop and mobile expiry records one unknown answer after focus resumes.')

if __name__ == '__main__':
    main()
