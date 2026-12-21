"""Two isolated real browser contexts, one synthetic snapshot, mocked GitHub only."""
import mimetypes, shutil, sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import unquote, urlparse
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root))
from pages_crypto import encrypt

password = "display-overlay-browser-test"
card = dict(id=100, note_id=100, deck="Test", model="Basic", tags=["mock"],
            queue=2, review_version="8"*64, front="mock front", back="mock back", fields={})
raw = dict(schema_version=1, source=dict(kind="ankiweb",profile="test",timezone="Asia/Tokyo"),
           synced_at="2026-10-15T00:00:00Z",cards=[card],
           reviews=[dict(id=1000+i,card_id=100,ease=x,time_ms=100,type=1) for i,x in enumerate([1,3])])
package = encrypt(raw,password)
# Serve all assets through Playwright interception. No external traffic or live profile.
url = "http://localhost:8543/#cards"
def asset(route):
    path=unquote(urlparse(route.request.url).path).strip("/") or "index.html"
    if path=="snapshot.enc.json": return route.fulfill(json=package)
    file=root/"web"/path
    if file.is_file(): return route.fulfill(body=file.read_bytes(),content_type=mimetypes.guess_type(path)[0] or "application/octet-stream")
    route.fulfill(status=404,body="not found")
repo = "https://api.github.com/repos/kenken49-2401/anki-synchronizer"
owner = dict(id=336999662,login="kenken49-2401",type="User")
issues, comments = [], []
stamp = lambda: datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00","Z")
def api(route):
    req = route.request; path = urlparse(req.url).path
    h = {"access-control-allow-origin":"*","access-control-allow-methods":"GET, POST, OPTIONS",
         "access-control-allow-headers":"*","access-control-expose-headers":"ETag,Link"}
    if req.method == "OPTIONS": return route.fulfill(status=204,headers=h)
    if req.method == "POST":
        assert req.url == repo+"/issues"
        i = dict(**req.post_data_json,id=123,number=1,user=owner,state="open",updated_at=stamp(),
                 created_at=stamp(),author_association="OWNER",comments=0,labels=[],url=repo+"/issues/1",
                 html_url="https://github.com/kenken49-2401/anki-synchronizer/issues/1")
        issues.append(i); return route.fulfill(status=201,json=i,headers=h)
    assert req.method == "GET"
    data = comments if path.endswith("/comments") else issues if path.endswith("/issues") else owner
    route.fulfill(json=data,headers=h)

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=shutil.which("chromium"),args=["--no-sandbox","--disable-gpu","--disable-dev-shm-usage","--renderer-process-limit=2"])
    def client():
        ctx = b.new_context(viewport={"width":390,"height":844})
        ctx.route("https://api.github.com/**",api)
        ctx.route("http://localhost:8543/**",asset)
        page = ctx.new_page(); page.goto(url)
        page.get_by_label("パスワード",exact=True).fill(password)
        page.get_by_role("button",name="ログイン",exact=True).click()
        return page
    a = client()
    a.get_by_role("button",name="接続・設定",exact=True).click()
    a.locator("#review-token").fill("synthetic_tag_test_token_123456789")
    a.get_by_role("button",name="この端末に設定").click()
    a.get_by_role("button",name="タグ別カード",exact=True).click()
    a.locator("[data-answer='100']").click()
    a.locator("[data-review-rating='good']").click()
    expect(a.locator(".card-accuracy strong")).to_have_text("67%")
    expect(a.locator(".card-accuracy small")).to_have_text("反映待ち",timeout=20000)
    other=client()
    expect(other.locator(".card-accuracy small")).to_have_text("反映待ち",timeout=20000)
    expect(other.locator(".card-accuracy strong")).to_have_text("67%")
    expect(other.locator("[data-answer='100']")).to_have_attribute("aria-expanded","false")
    a.reload() # shared pending and local queued are one answer
    expect(a.locator(".card-accuracy span").first).to_have_text("3 回回答")
    issue=issues[0]
    issue.update(state="closed",state_reason="completed",closed_at=stamp(),updated_at=stamp(),comments=1,
                 title="[Anki Atlas] Review processing - check Anki before retrying")
    comments.append(dict(id=999,issue_url=issue["url"],created_at=stamp(),updated_at=stamp(),
                         body="回答のAnkiWebへの反映を確認しました。Ankiで同期してください。",
                         user=dict(id=41898282,login="github-actions[bot]",type="Bot")))
    # Returning to an existing tab updates it without reload or losing its reveal.
    other.locator("[data-answer='100']").click()
    other.evaluate("window.dispatchEvent(new Event('focus'))")
    expect(other.locator(".card-accuracy small")).to_have_text("AnkiWeb反映済み",timeout=20000)
    expect(other.locator("[data-answer='100']")).to_have_attribute("aria-expanded","true")
    expect(other.locator(".card-accuracy span").first).to_have_text("3 回回答")
    # Source snapshot now includes that review. A stale confirmed receipt adds nothing.
    card["review_version"]="9"*64
    raw["reviews"].append(dict(id=1010,card_id=100,ease=3,time_ms=80,type=1))
    package=encrypt(raw,password)
    other.reload()
    expect(other.locator(".card-accuracy span").first).to_have_text("3 回回答")
    expect(other.locator(".card-accuracy small")).to_have_count(0)
    # On a still-old snapshot a rejected event must disappear even on original device.
    card["review_version"]="8"*64; raw["reviews"].pop(); package=encrypt(raw,password)
    issue.update(state="open",state_reason=None,title="[Anki Atlas] Review needs attention",updated_at=stamp())
    comments.clear()
    a.reload()
    expect(a.locator(".card-accuracy small")).to_have_text("未反映",timeout=20000)
    expect(a.locator(".card-accuracy strong")).to_have_text("50%")
    assert len(issues)==1
    b.close()

print("shared pending, collapsed badge, local dedupe, confirmed, fresh snapshot, rejected rollback: OK")
