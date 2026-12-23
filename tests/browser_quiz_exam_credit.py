"""Visit the actual password-protected quiz entry with disposable program, bank and scores."""
import base64
from functools import partial
import gzip
from http.server import ThreadingHTTPServer
import json
import os
from threading import Thread
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from playwright.sync_api import sync_playwright, expect
from browser_quiz_access import ROOT, Handler, PASSWORD
from pages_crypto import encrypt
from quiz_exam_credit import patch_exam_credit

DEMO='tw26-9-2b-demo-1'
def run():
    code=patch_exam_credit("""
export function start(){
 const q={id:'tw26-9-2b-demo-1'}, h={};function p(q,h){return h[q.id]}
 function c(q){return p(q,h)??{attempts:0,correct:0,lastCorrect:null}}
 function view(){
 const title=document.createElement('h1');title.textContent='成績';
 const value=document.createElement('p');value.id='metric';value.textContent=c(q).correct+'/'+c(q).attempts;
 document.getElementById('app').replaceChildren(title,value);}
 window.addEventListener('hashchange',view);view();
}
""")
    key=AESGCM.generate_key(bit_length=256)
    def seal(name,raw):
        nonce=os.urandom(12)
        return nonce+AESGCM(key).encrypt(nonce,gzip.compress(raw),name.encode())
    package={'banks':{'english-tw26-exercises.json':{'sections':[{'questions':[{'id':DEMO}]}]}},'media':{}}
    private=json.dumps({'type':'english-testzemi-exam-correct-v1','confirmedIds':[DEMO]}).encode()
    with ThreadingHTTPServer(('localhost',0),partial(Handler,directory=ROOT/'web')) as server:
        server.files={
         'quiz-code.bin':seal('quiz-code.bin',code.encode()),
         'quiz-bank.bin':seal('quiz-bank.bin',json.dumps(package).encode()),
         'atlas-access.enc.json':json.dumps(encrypt({'format':'atlas-access-v1','quiz':base64.b64encode(key).decode()},PASSWORD)).encode()}
        Thread(target=server.serve_forever,daemon=True).start()
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=os.getenv('CHROME_BIN') or None,args=['--no-sandbox'])
            page=browser.new_page(viewport={'width':375,'height':812})
            page.goto(f'http://localhost:{server.server_port}/quiz.html#stats')
            field=page.locator('#atlas-password');field.fill(PASSWORD);field.press('Enter')
            expect(page.locator('#metric')).to_have_text('0/0')
            page.locator('[data-exam-import] summary').click()
            file=page.locator('[data-exam-import] input')
            file.set_input_files({'name':'personal.json','mimeType':'application/json','buffer':private})
            expect(page.locator('#metric')).to_have_text('1/1')
            expect(page.locator('[data-exam-import] [role=status]')).to_contain_text('新規 1問')
            file.set_input_files({'name':'same.json','mimeType':'application/json','buffer':private})
            expect(page.locator('[data-exam-import] [role=status]')).to_contain_text('新規 0問')
            assert page.evaluate("localStorage.getItem('review-test-app:history:v1')") is None
            page.reload();expect(page.locator('#metric')).to_have_text('1/1')
            browser.close()
        server.shutdown()

if __name__=='__main__': run()
