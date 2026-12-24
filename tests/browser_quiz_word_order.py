"""Real protected loader & quiz UI using disposable synthetic data."""
import base64,gzip,json,os
from pathlib import Path
from functools import partial
from http.server import ThreadingHTTPServer
from threading import Thread
from urllib.parse import urlsplit
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from playwright.sync_api import sync_playwright, expect
from browser_quiz_sync_recovery import SourceHandler, ROOT, PASSWORD, SOURCE
from pages_crypto import encrypt
from quiz_word_order import convert_order, _special, _finger, patch_order_ui
from quiz_comment_hooks import patch_question_clock

q=dict(id='tw26-9-3a-4order-1',originalSeminar=True,kind='multiple',number=1,language='en',
       prompt='[book, found, I, the].',instruction='3番目の語を選べ。',
       choices=['book','found','I','the'],answer=3,explanation='I found the book.',sourcePages='難易度 B',applied=True)
assert convert_order(q,'I found the book.')
bank={'sections':[{'id':'fixture-order','title':'語順テスト','collection':'語順テスト','questions':[q]}]}
constrained={}
for mode, chips, steps in [('add',['we','went','town'],'0 1 +to 2'), ('edit',['I','hello','say'],'0 2:said 1'), ('omit',['let','to','go','us'],'0 3 2')]:
    x=dict(id='test-order-'+mode,number=1,language='en',applied=True,explanation='Source checked',
           prompt='Arrange ('+', '.join(chips)+')')
    assert _special(x,(mode,' '.join(map(_finger,chips)),steps))
    constrained[mode]=x
    bank['sections'].append({'id':'fixture-'+mode,'title':mode,'collection':mode,'questions':[x]})
OVERLAY=Path(os.environ.get('ORDER_WEB',ROOT/'web'))
class OrderHandler(SourceHandler):
    def do_GET(self):
        name=urlsplit(self.path).path.lstrip('/')
        if name in ('english-tw26-exercises.json','legacy/english-tw26-exercises.json'):
            data=json.dumps(bank,ensure_ascii=False).encode()
        elif name=='legacy/app.js':
            data=patch_order_ui(patch_question_clock((SOURCE/'app.js').read_text())).encode()
        elif name in ('quiz-loader.mjs','quiz-word-order.mjs','quiz.css'):
            data=(OVERLAY/name).read_bytes()
        else:
            return super().do_GET()
        self.send_response(200)
        self.send_header('Content-Type','text/css' if name.endswith('.css') else 'application/json' if name.endswith('.json') else 'text/javascript')
        self.end_headers()
        self.wfile.write(data)

def main():
    with ThreadingHTTPServer(('127.0.0.1',0),partial(OrderHandler,directory=ROOT/'web')) as server:
        key=AESGCM.generate_key(bit_length=256)
        def seal(name,buf):
            iv=os.urandom(12)
            return iv+AESGCM(key).encrypt(iv,gzip.compress(buf),name.encode())
        server.files={'atlas-access.enc.json':json.dumps(encrypt({'format':'atlas-access-v1','quiz':base64.b64encode(key).decode()},PASSWORD)).encode(),
                      'quiz-code.bin':seal('quiz-code.bin',b'export async function start(){await import(location.origin+"/legacy/app.js");}'),
                      'quiz-bank.bin':seal('quiz-bank.bin',b'{"banks":{},"media":{}}')}
        Thread(target=server.serve_forever,daemon=True).start()
        base=f'http://127.0.0.1:{server.server_port}'
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=os.environ.get('CHROME_BIN','/usr/bin/chromium'),args=['--no-sandbox'])
            for width,good in [(375,True),(1280,False)]:
                page=browser.new_page(viewport={'width':width,'height':812},is_mobile=width==375,has_touch=width==375)
                page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(base) else r.abort())
                page.goto(base+'/quiz.html#stats')
                page.locator('#atlas-password').fill(PASSWORD);page.locator('#atlas-password').press('Enter')
                page.locator('#subject-select').select_option('english')
                group=page.locator('.score-group').filter(has=page.locator('summary').filter(has_text='語順テスト'))
                group.locator(':scope > summary').click()
                section=group.locator('.score-section').first
                section.locator(':scope > summary').click()
                section.locator('.score-launch').first.click()
                pool=page.locator('.order-line:not(.order-selected)')
                selected=page.locator('.order-selected')
                expect(pool.locator('button')).to_have_count(4)
                pool.get_by_role('button',name='the',exact=True).click()
                expect(selected.locator('button')).to_have_count(1)
                selected.get_by_role('button',name='the',exact=True).click()
                expect(pool.locator('button')).to_have_count(4)
                for word in (['I','found','the','book'] if good else ['book','I','found','the']):
                    pool.get_by_role('button',name=word,exact=True).click()
                expect(page.locator('.feedback:visible').first).to_have_attribute('data-result','correct' if good else 'wrong')
                expect(selected.locator('button').first).to_be_disabled()
                page.get_by_role('button',name='進捗に戻る').click()
                expect(section.locator('.score-launch').first).to_contain_text('100%（1/1）' if good else '0%（0/1）')
                page.close()
            for mode,good in [('add',True),('add',False),('edit',True),('edit',False),('omit',True),('omit',False)]:
                page=browser.new_page(viewport={'width':375,'height':812},is_mobile=True,has_touch=True)
                page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(base) else r.abort())
                page.goto(base+'/quiz.html#stats')
                page.locator('#atlas-password').fill(PASSWORD);page.locator('#atlas-password').press('Enter')
                page.locator('#subject-select').select_option('english')
                group=page.locator('.score-group').filter(has=page.locator('summary').filter(has_text=mode))
                group.locator(':scope > summary').click()
                section=group.locator('.score-section').first
                section.locator(':scope > summary').click();section.locator('.score-launch').first.click()
                form=page.locator('.constrained-order');pool=form.locator('.order-pool')
                def tap(token):pool.get_by_role('button',name=token,exact=True).click()
                if mode=='add':
                    tap('we');tap('went');tap('＋ 補う1語')
                    inp=form.locator('input');inp.fill('to' if good else 'in')
                    expect(page.locator('.feedback:visible')).to_have_count(0)
                    inp.press('Enter');tap('town')
                elif mode=='edit':
                    tap('I');form.get_by_role('button',name='語形を変えて追加').click();tap('say')
                    inp=form.locator('input');inp.fill('said' if good else 'says')
                    expect(page.locator('.feedback:visible')).to_have_count(0)
                    inp.press('Enter');tap('hello')
                else:
                    tap('let');tap('us');tap('go' if good else 'to')
                    expect(pool.locator('button')).to_have_count(1)
                expect(page.locator('.feedback:visible').first).to_have_attribute('data-result','correct' if good else 'wrong')
                page.get_by_role('button',name='進捗に戻る').click()
                expect(section.locator('.score-launch').first).to_contain_text('100%（1/1）' if good else '0%（0/1）')
                page.close()
            browser.close()
            print('PASS: one automatic grade after final chip, correction before grade, correct/wrong, 375px and desktop.')
if __name__=='__main__':main()
