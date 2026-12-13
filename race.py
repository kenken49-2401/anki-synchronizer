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
        if 'study.enc' in u.path:return r.fulfill(json=dict(sha='9c540539d6206131178fbff1d08ed36369c6da38'))
        if '/git/blobs/' in u.path:return r.fulfill(json=docs[u.path.split('/')[-1]])
        if '/contents/' not in u.path:return r.fulfill(json=dict(private=True,full_name='kenken49-2401/study-atlas-data'))
        if req.method=='GET':return r.fulfill(json=docs[head])
        payload=req.post_data_json
        doc=json.loads(base64.b64decode(payload['content']))
        who='mark' if '127.0.0.1' in req.headers.get('origin','') else 'atlas'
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
    a.uncheck('#rememberConnection')
    a.click('#cloudConnect')
    a.wait_for_function("document.querySelector('#cloudStatus').textContent.includes('接続しました')")
    m.goto('http://127.0.0.1/index.html')
    m.wait_for_selector('#submit-save:enabled')
    m.evaluate("async()=>await (await import('./device-token.mjs')).storeToken('fixture')")
    with m.expect_response('**/study.json?ref=main'):
        m.reload()
    m.check('[name=confirmZero]')
    assert a.evaluate("studyBridge.replace({...studyBridge.get(),note:'edited'})")
    def atlas():a.evaluate("()=>{document.querySelector('#cloudSave').click()}")
    def marking():m.evaluate("()=>{document.querySelector('#submit-save').click()}")
    if first in ['offline','422']:
        atlas()
        a.wait_for_function("document.querySelector('#cloudStatus').textContent.includes('未同期')")
        assert len(docs)==1
        atlas()
        a.wait_for_function("document.querySelector('#cloudStatus').textContent.includes('同期済み')")
        marking()
    elif first=='mark':
        marking()
        m.wait_for_function("document.querySelector('#save-status').textContent.includes('保存しました')")
        atlas()
    elif first=='atlas':
        atlas()
        a.wait_for_function("document.querySelector('#cloudStatus').textContent.includes('同期済み')")
        marking()
    else:
        atlas()
        marking()
    a.wait_for_function("document.querySelector('#cloudStatus').textContent.includes('同期済み')")
    m.wait_for_function("document.querySelector('#save-status').textContent.includes('保存しました')")
    final=json.loads(base64.b64decode(docs[head]['content']))
    assert final['note']=='edited' and len(final['scores'])==1 and len(docs)==3
    assert 409 in count
    print(first,count)
    context.close()
with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=os.environ['CHROMIUM'])
    for first in ['mark','atlas','both','offline','422']:scenario(first)
    b.close()