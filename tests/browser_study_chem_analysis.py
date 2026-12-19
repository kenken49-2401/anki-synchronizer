"""Study Atlas chemistry comparison; synthetic records and fake credentials only."""
import base64, functools, http.server, json, pathlib, threading
from playwright.sync_api import sync_playwright
ROOT=pathlib.Path(__file__).resolve().parents[1]
def test_chem_comparison():
    handler=functools.partial(http.server.SimpleHTTPRequestHandler,directory=str(ROOT/'web'))
    server=http.server.ThreadingHTTPServer(('127.0.0.1',0),handler)
    threading.Thread(target=server.serve_forever,daemon=True).start()
    with sync_playwright() as w:
        import os
        b=w.chromium.launch(executable_path=os.environ.get('CHROMIUM_TEST_BINARY') or None,args=['--no-sandbox']); page=b.new_page(viewport={'width':375,'height':800})
        def mock(route):
            url=route.request.url
            def file(x):
                return dict(type='file',encoding='base64',sha='a'*40,content=base64.b64encode(json.dumps(x).encode()).decode())
            if '/study.enc.json' in url: data={'sha':'9c540539d6206131178fbff1d08ed36369c6da38'}
            elif '/study.json' in url:data=file(dict(schema_version=1,scores=[],studies=[],tasks=[]))
            elif '/chem-zemi-analysis.json' in url:data=file(dict(schemaVersion=1,rounds=[dict(round='例',earned=6,average=5,max=10,n=8,submitted=9,source='合成')],items=[
                dict(round='例',major=1,item='ア',primary='タグ',max=2,earned=1,pct=75,full=4,statSource='合成'),
                dict(round='例',major=1,item='イ',primary='別分野')]))
            else:data=dict(private=True,full_name='kenken49-2401/study-atlas-data')
            route.fulfill(json=data,headers={'access-control-allow-origin':'*'})
        page.route('https://api.github.com/**',mock)
        page.goto(f'http://127.0.0.1:{server.server_port}/study-atlas.html#scores')
        panel=page.locator('.chem-comparison')
        panel.locator('summary').click();page.get_by_text('「設定」からいつものGitHubアカウント',exact=False).wait_for()
        page.evaluate("location.hash='data'");page.locator('#cloudToken').fill('synthetic-placeholder');page.locator('#cloudConnect').click()
        page.wait_for_function("!document.querySelector('#cloudToken').value || /接続|読み込/.test(document.querySelector('#cloudStatus').textContent)")
        page.evaluate("location.hash='scores'");panel.locator('summary').click()
        panel.get_by_text('6/10点（60%）').wait_for()
        assert panel.locator('.chem-fold[open]').count()==0
        assert '4/8名' not in panel.inner_text()
        panel.get_by_role('button',name='例の小問を確認').click()
        panel.get_by_text('第1問 · 2項目',exact=True).click()
        panel.get_by_text('満点者 4/8名（50%）').wait_for()
        assert panel.get_by_text('本人',exact=True).count()==3
        assert '平均より下' in panel.inner_text()
        assert '未確認' in panel.inner_text()
        for theme in ['light','dark']:
            page.evaluate('(theme)=>document.documentElement.dataset.theme=theme',theme)
            for width in [320,375,390,1280]:
                page.set_viewport_size(dict(width=width,height=800))
                assert panel.evaluate("e=>e.scrollWidth <= e.clientWidth+2")
                assert panel.get_by_label('回',exact=True).bounding_box()['height']>=44
                assert not panel.evaluate("e=>[...e.querySelectorAll('strong')].some(n=>n.offsetWidth>0&&n.getBoundingClientRect().right>e.getBoundingClientRect().right)")
            page.set_viewport_size(dict(width=390,height=840))
            if os.environ.get('CHEM_QA_PNG'): panel.screenshot(path=f'/tmp/chem-after-{theme}.png')
        panel.get_by_label('表示する項目').select_option('below');assert panel.locator('.chem-fold .chem-card').count()==1
        panel.get_by_label('分野・設問で絞る').fill('不存在');assert '0項目' in panel.text_content()
        assert panel.evaluate("e=>e.scrollWidth <= e.clientWidth+2")
        page.evaluate("location.hash='data'");page.locator('#cloudDisconnect').click();assert not panel.locator('ol').count()
        b.close()
    server.shutdown()
if __name__=='__main__':test_chem_comparison()
