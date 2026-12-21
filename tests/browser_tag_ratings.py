"""All four actual tag-card controls, no live Anki/GitHub writes."""
import functools, http.server, json, shutil, sys, threading
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root))
from pages_crypto import encrypt, decrypt

password = "synthetic-tag-review-tests-only"
grades = ["again", "hard", "good", "easy"]
raw = {"schema_version": 1, "source": {"kind":"ankiweb","profile":"test","timezone":"Asia/Tokyo"},
       "synced_at":"2026-10-15T00:00:00Z","cards":[],"reviews":[]}
for i, rating in enumerate(grades):
    cid = 100+i
    raw["cards"].append({"id":cid,"note_id":cid,"deck":"Test","model":"Basic","tags":["mock"],
        "queue":2,"review_version":str(i)*64,"front":rating,"back":"test","fields":{"Front":rating,"Back":"test"}})
    for j, ease in enumerate([1,3]):
        raw["reviews"].append({"id":1000+i*5+j,"card_id":cid,"ease":ease,"time_ms":100,"type":1})
package = [encrypt(raw,password)]

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args): pass

server = http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Quiet,directory=str(root/"web")))
threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=shutil.which("chromium"),args=["--no-sandbox"])
    ctx = browser.new_context(viewport={"width":390,"height":844})
    sent = []
    def api(route):
        headers = {"access-control-allow-origin":"*","access-control-allow-methods":"GET, POST, OPTIONS",
                   "access-control-allow-headers":"authorization, content-type, x-github-api-version, accept"}
        if route.request.method == "OPTIONS": route.fulfill(status=204,headers=headers)
        elif route.request.method == "GET": route.fulfill(json={"login":"kenken49-2401"},headers=headers)
        else:
            assert route.request.url.endswith("/issues")
            payload = route.request.post_data_json
            sent.append(decrypt(json.loads(payload["body"].split("\n")[2]), password))
            route.fulfill(status=201,json={"number":len(sent)},headers=headers)
    ctx.route("https://api.github.com/**", api)
    ctx.route("**/snapshot.enc.json*", lambda r: r.fulfill(json=package[0]))
    page = ctx.new_page()
    page.goto(f"http://127.0.0.1:{server.server_port}/#cards")
    page.get_by_label("パスワード",exact=True).fill(password)
    page.get_by_role("button",name="ログイン",exact=True).click()
    for i, rating in enumerate(grades):
        btn = page.locator(f'[data-review-card="{100+i}"][data-review-rating="{rating}"]')
        page.locator(f'[data-answer="{100+i}"]').click()
        # In the same JS tick as the click, before ANY async storage or network.
        result = btn.evaluate("""b=>{b.click();b.click();const a=b.closest('article').querySelector('.card-accuracy');
            return [a.querySelector('strong').textContent,a.querySelector('span').textContent,b.disabled]}""")
        assert result == ["33%" if i==0 else "67%", "3 回回答", True], result
    assert not sent # queued without a configured token
    page.get_by_role("button",name="接続・設定",exact=True).click()
    page.locator("#review-token").fill("synthetic_tag_test_token_123456789")
    page.get_by_role("button",name="この端末に設定").click()
    page.get_by_role("button",name="タグ別カード",exact=True).click()
    for i in range(4):
        article=page.locator("article").filter(has=page.locator(f'[data-answer="{100+i}"]'))
        expect(article.locator(".review-hint")).to_have_text("送信済み。Ankiへの反映待ちです。",timeout=30000)
    assert sorted((e["card_id"],e["rating"]) for e in sent)==list(zip(range(100,104),grades))
    page.reload()
    for i in range(4):
        article=page.locator("article").filter(has=page.locator(f'[data-answer="{100+i}"]'))
        expect(article.locator(".card-accuracy span").first).to_have_text("3 回回答")
        raw["cards"][i]["review_version"] = "f"*64
        raw["reviews"].append({"id":2000+i,"card_id":100+i,"ease":i+1,"time_ms":120,"type":1})
    package[0] = encrypt(raw,password)
    page.reload()
    for i in range(4):
        article=page.locator("article").filter(has=page.locator(f'[data-answer="{100+i}"]'))
        expect(article.locator(".card-accuracy span").first).to_have_text("3 回回答")
        expect(article.locator(".card-accuracy strong")).to_have_text("33%" if i==0 else "67%")
    assert len(sent)==4
    print("4 ratings: immediate badge, duplicate clicks, pending persistence, mock submissions, snapshot reconciliation passed")
    browser.close()
server.shutdown()
