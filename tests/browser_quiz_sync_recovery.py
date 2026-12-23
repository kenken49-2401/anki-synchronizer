"""Quiz access screen + authentic legacy quiz modules + synthetic accounts, no real GitHub writes.
Run with QUIZ_REFERENCE pointed at the matching review-test-app source checkout."""
import importlib.util, base64, gzip, json, os, re, sys
from http.server import ThreadingHTTPServer
from threading import Thread
from pathlib import Path
from functools import partial
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from playwright.sync_api import sync_playwright,expect
from browser_quiz_access import ROOT, Handler, PASSWORD
from pages_crypto import encrypt
SOURCE=Path(os.environ['QUIZ_REFERENCE'])
spec=importlib.util.spec_from_file_location('upstream_score_fixture',SOURCE/'tests/score_sync_devices.py')
fx=importlib.util.module_from_spec(spec);spec.loader.exec_module(fx)
class SourceHandler(Handler):
 def do_GET(self):
    name=urlsplit(self.path).path.lstrip('/')
    rel=name[7:] if name.startswith('legacy/') else name
    if (name.startswith('legacy/') or (not (ROOT/'web'/name).is_file() and name not in self.server.files)) and rel and '..' not in Path(rel).parts and (SOURCE/rel).is_file():
      p=SOURCE/rel; data=p.read_bytes()
      if rel=='github-sync.mjs':
        old=b'if (JSON.stringify(snapshot.devices[id] ?? {}) === JSON.stringify(mine))'; assert data.count(old)==1
        data=data.replace(old,b'if (!globalThis.quizQuestionComments.mergeSnapshot(snapshot) && JSON.stringify(snapshot.devices[id] ?? {}) === JSON.stringify(mine))')
      self.send_response(200);self.send_header('Content-Type','text/javascript' if rel.endswith(('.js','.mjs')) else 'application/json');self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data);return
    super().do_GET()
def main():
 with ThreadingHTTPServer(('127.0.0.1',0),partial(SourceHandler,directory=ROOT/'web')) as s, TemporaryDirectory() as downloads:
  key=AESGCM.generate_key(bit_length=256)
  def seal(name,buf):
    iv=os.urandom(12);return iv+AESGCM(key).encrypt(iv,gzip.compress(buf),name.encode())
  s.files={'atlas-access.enc.json':json.dumps(encrypt({'format':'atlas-access-v1','quiz':base64.b64encode(key).decode()},PASSWORD)).encode(),
    'quiz-code.bin':seal('quiz-code.bin', b'export async function start(){await import(location.origin+"/legacy/app.js");}'),
    'quiz-bank.bin':seal('quiz-bank.bin',b'{"banks":{},"media":{}}')}
  Thread(target=s.serve_forever,daemon=True).start()
  base=f'http://127.0.0.1:{s.server_port}';url=base+'/quiz.html#stats'
  with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=os.environ.get('CHROME_BIN'),args=['--no-sandbox'])
    signer=b.new_page();signer.goto(base+'/legacy/github-sync.mjs')
    env=signer.evaluate("""async k=>(await import('./github-sync.mjs')).encryptHistory({version:1,paper:{id:'exam',results:{}},devices:{}},k)""",fx.KEY)
    remote=fx.MockGitHub(env)
    phone=b.new_context(viewport={'width':375,'height':812},is_mobile=True); pc=b.new_context(viewport={'width':1280,'height':900})
    def openp(c):
      p=c.new_page();p.set_default_timeout(15000);p.goto(url); f=p.locator('#atlas-password')
      # Remembered access login may already be restored in subsequent tabs.
      from playwright.sync_api import TimeoutError as PwTimeout
      try:f.wait_for(state='visible',timeout=1200);f.fill(PASSWORD);f.press('Enter')
      except PwTimeout:pass
      expect(p.locator('[data-sync-recovery]')).to_be_visible();p.locator('#subject-select').select_option('chemistry');return p
    for c in [pc,phone]:c.route('**/*',remote.handle)
    a=openp(phone);z=openp(pc)
    fx.answer(a,True);fx.answer(z,False)
    # New device reproduces an independent store; neither has a remote connection.
    expect(fx.question(a)).to_contain_text('100%（1/1）');expect(fx.question(z)).to_contain_text('0%（0/1）')
    expect(a.locator('[data-sync-recovery]')).to_contain_text('未接続')
    def details(p):p.locator('[data-sync-recovery] summary').click()
    details(a)
    with a.expect_download() as event:a.get_by_role('button',name='この端末の解答を暗号化して保存').click()
    path=Path(downloads)/'copy.json';event.value.save_as(path);pkg=json.loads(path.read_text());assert 'ciphertext' in pkg and not any(k in path.read_text() for k in ['lastCorrect','recoveryKey','github_pat_'])
    def imp():
      details(z);z.get_by_label('他端末の暗号化済み解答を読み込む').set_input_files(str(path));z.get_by_role('button',name='成績を再読み込み').click();expect(z.locator('[data-sync-recovery]')).to_be_visible();z.locator('#subject-select').select_option('chemistry')
    imp();expect(fx.question(z)).to_contain_text('50%（1/2）');imp();expect(fx.question(z)).to_contain_text('50%（1/2）')
    before=z.evaluate("(k)=>localStorage.getItem(k)",fx.LOCAL)
    form=fx.open_sync(z);form.get_by_label('GitHubアクセストークン').fill(fx.TOKEN);form.get_by_label('成績の復号キー').fill('x');form.get_by_role('button',name=fx.CONNECT).click();expect(z.locator('#sync-status')).to_contain_text('復号キー');assert z.evaluate("(k)=>localStorage.getItem(k)",fx.LOCAL)==before
    remote.reject_next_write=True;fx.connect(z);expect(fx.question(z)).to_contain_text('50%（1/2）');assert remote.conflicts==1
    fx.connect(a);fx.sync_now(a);expect(fx.question(a)).to_contain_text('50%（1/2）');assert remote.writes==1
    other=openp(pc);expect(other.locator('[data-sync-recovery]')).to_contain_text('未接続')
    z.get_by_role('button',name='自分専用の端末に今の接続を保存').click();expect(z.locator('[data-sync-recovery]')).to_contain_text('接続を保存しました')
    expect(other.locator('details.score-sync > summary')).to_contain_text('接続中')
    other.locator('#subject-select').select_option('chemistry');expect(fx.question(other)).to_contain_text('50%（1/2）')
    fx.answer(a,True);fx.sync_now(a);fx.sync_now(z);expect(fx.question(z)).to_contain_text('67%（2/3）')
    assert fx.TOKEN not in z.evaluate('JSON.stringify(localStorage)') and fx.KEY not in z.evaluate('JSON.stringify(localStorage)')
    print('PASS: gated entry mobile/desktop; independent offline records; encrypted transfer + idempotent reimport; wrong key preserves; conflict retry; source reconnect no double count; remembered connection resumes in open tab; subsequent online bidirectional history.')
    b.close();s.shutdown()
if __name__=='__main__':main()

