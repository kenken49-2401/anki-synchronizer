"""Run alongside both checked out repos with Python Playwright and CHROMIUM."""
from pathlib import Path
from playwright.sync_api import sync_playwright
from urllib.parse import urlsplit
import os,json,base64,hashlib,mimetypes
def scenario(first):
    docs={}
    def put(doc):
        raw=json.dumps(doc).encode()
        sha=hashlib.sha1(raw).hexdigest()
        docs[sha]=dict(type='file',sha=sha,encoding='base64',content=base64.b64encode(raw).decode())
        return sha
    head=put(dict(schema_version=1,studies=[],scores=[],tasks=[],note='original'))
    count=[]
    hold=False
    def respond(r):
        nonlocal head
        req=r.request
        u=urlsplit(req.url)
        if u.hostname!='api.github.com':
            if u.hostname not in ['localhost','127.0.0.1'] or '..' in u.path:return r.abort()
            root=Path('anki-synchronizer/web' if u.hostname=='localhost' else 'marking-system')
            item=root/u.path[1:]
            if not item.is_file():return r.fulfill(status=404)
            return r.fulfill(body=item.read_bytes(),content_type=mimetypes.guess_type(item.name)[0] or 'text/plain')
        if hold:return r.abort()
        if 'study.enc' in u.path:return r.fulfill(json=dict(sha='9c540539d6206131178fbff1d08ed36369c6da38'))
        if '/git/blobs/' in u.path:return r.fulfill(json=docs[u.path.split('/')[-1]])
        if '/contents/' not in u.path:return r.fulfill(json=dict(private=True,full_name='kenken49-2401/study-atlas-data'))
        if req.method=='GET':return r.fulfill(json=docs[head])
        payload=req.post_data_json
        doc=json.loads(base64.b64decode(payload['content']))
        who='mark' if doc['scores'] and doc['note']=='original' else 'atlas'
        if first in ['offline','422'] and not count:
            count.append(first)
            if first=='offline':return r.abort()
            return r.fulfill(status=422,json={})
        if payload['sha']!=head:
            count.append(409)
            return r.fulfill(status=409,json={})
        head=put(doc)
        count.append(who)
        return r.fulfill(json=dict(content=dict(sha=head)))
    context=b.new_context()
    context.route('**/*',respond)
    context.set_default_timeout(5000)
    a=context.new_page()
    m=context.new_page()
    a.goto('http://localhost/study-atlas.html#data')
    a.fill('#cloudToken','fixture')
    a.check('#rememberConnection')
    a.click('#cloudConnect')
    a.wait_for_function("document.querySelector('#cloudStatus').textContent.includes('接続しました')")
    m.goto('http://127.0.0.1/index.html')
    m.wait_for_selector('#submit-save:enabled')
    m.evaluate("async()=>await (await import('./device-token.mjs')).storeToken('fixture')")
    with m.expect_response('**/study.json?ref=main'):
        m.reload()
    m.check('[name=confirmZero]')
    assert a.evaluate("studyBridge.replace({...studyBridge.get(),note:'edited'})")
    a.evaluate('save(true)')
    m.locator('.item input[type=checkbox]').first.check(force=True)
    m.fill('[name=date]','2026-01-03')
    hold=True
    if first=='writefail':
        m.evaluate("""()=>{const open=indexedDB.open.bind(indexedDB); indexedDB.open=(name,...args)=>{if(name.startsWith('marking-outbox'))throw Error('injected'); return open(name,...args)}}""")
        a.evaluate("""()=>{Storage.prototype.setItem=()=>{throw Error('injected')}}""")
        a.click('#cloudSave')
        m.click('#submit-save')
        m.wait_for_function("document.querySelector('#save-status').textContent.includes('失敗')")
        for p in [m,a]:assert not p.evaluate("document.body.innerText.includes('タブを閉じても')")
        assert not count
        print('no false receipt on storage failure')
        context.close()
        return
    if first=='two':
        for n in range(2):
            if n:m.locator('.item input[type=checkbox]').nth(1).check(force=True)
            m.click('#submit-save')
            m.wait_for_function("document.querySelector('#save-status').textContent.includes('未同期')")
            m.wait_for_selector('#submit-save:enabled')
        assert m.evaluate("async()=> (await (await import('./outbox.mjs')).pending()).length") == 2
        m.close()
        a.close()
        hold=False
        m=context.new_page()
        m.goto('http://127.0.0.1/index.html')
        m.wait_for_selector('#submit-save:enabled')
        print('two',count,m.inner_text('#save-status'),m.input_value('[name=date]'))
        assert m.evaluate("async()=> (await (await import('./outbox.mjs')).pending()).length")==0
        assert len(docs)==3
        assert len(json.loads(base64.b64decode(docs[head]['content']))['scores'])==1
        context.close()
        return
    m.click('#submit-save')
    m.wait_for_function("document.querySelector('#save-status').textContent.includes('未同期')")
    m.wait_for_selector('#submit-save:enabled')
    assert m.evaluate("async()=> (await (await import('./outbox.mjs')).pending()).length")==1
    if first=='mismatch':
        m.evaluate("async()=>await (await import('./device-token.mjs')).storeToken('different')")
    if first=='conflict':
        original=json.loads(base64.b64decode(docs[head]['content']))
        original['scores']=[dict(subject='理科',kind='過去問',name='東京大学前期 2026年度',date='2026-01-03',questions=[])]
        head=put(original)
    m.close()
    a.close()
    hold=False
    m=context.new_page()
    m.goto('http://127.0.0.1/index.html')
    m.wait_for_selector('#submit-save:enabled')
    print(first,count,m.inner_text('#save-status'),m.input_value('[name=date]'))
    assert not count
    assert m.evaluate("async()=> (await (await import('./outbox.mjs')).pending()).length")==1
    context.close()
with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=os.environ['CHROMIUM'])
    for first in ['writefail','mismatch','conflict','two']:scenario(first)
    b.close()