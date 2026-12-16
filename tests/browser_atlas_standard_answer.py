"""Check Atlas's ordinary quiz answer flow through the normal Atlas entry point with synthetic encrypted cards."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
import json
import os
import sys
from datetime import datetime, timezone
from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from pages_crypto import encrypt

PASSWORD = "browser-test-synthetic-password"
now = datetime.now(timezone.utc)
package = json.dumps(encrypt({
    "schema_version": 1,
    "source": {"kind": "ankiconnect", "profile": "Synthetic", "timezone": "Asia/Tokyo"},
    "synced_at": now.isoformat(),
    "cards": [
        {"id": i, "note_id": i, "deck": "テスト", "tags": [], "fields": {},
         "front": f"QUESTION_{i}", "back": f"ANSWER_{i}", "queue": 0, "suspended": False}
        for i in range(101, 105)
    ],
    "reviews": [{"id": int(now.timestamp() * 1000), "card_id": 101, "ease": 3, "time_ms": 5000, "type": 1}],
}, PASSWORD)).encode()


class Quiet(SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path.split("?", 1)[0] != "/snapshot.enc.json":
            return super().do_GET()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(package)))
        self.end_headers()
        self.wfile.write(package)


    def log_message(self, *_):
        pass


def exercise(url, browser, width, theme):
    page = browser.new_page(viewport={"width":width,"height":800}, is_mobile=width < 600, has_touch=width < 600)
    page.add_init_script(f"localStorage.setItem('atlas.theme.v1', '{theme}')")
    errors, writes = [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda request: writes.append(request.url) if request.method in ("POST","PUT","PATCH") else None)
    page.route("https://api.github.com/**", lambda route: route.abort())
    page.goto(f"{url}/#quiz")
    page.get_by_label("パスワード", exact=True).fill(PASSWORD)
    page.get_by_role("button", name="ログイン", exact=True).click()
    ui = page.locator(".anki-standard")
    expect(page.get_by_role("heading", name="絞り込み練習")).to_be_visible()
    expect(ui).to_have_count(0)
    page.locator(".atlas-range-tree summary").click()
    expect(page.get_by_role("group", name="出題デッキ")).to_be_visible()
    page.get_by_role("button", name="演習を始める", exact=True).click()
    expect(ui).to_be_visible()
    first = ui.locator(".prompt").inner_text()
    entry = ui.get_by_role("textbox", name="解答")
    expect(ui.get_by_role("progressbar", name="演習進捗")).to_be_visible()
    expect(ui.locator(".anki-standard-accuracy .card-accuracy")).to_contain_text("100%")
    expect(ui.locator(".anki-standard-accuracy .card-accuracy")).to_contain_text("1 回回答")
    expect(ui.locator(".anki-standard-accuracy .card-accuracy")).to_contain_text("累計")
    expect(ui.get_by_role("button", name="前の問題", exact=True)).to_have_count(0)
    assert entry.evaluate("(el) => getComputedStyle(el).fontSize") == "16px"
    assert page.evaluate("innerWidth === document.documentElement.scrollWidth")
    expect(ui.get_by_role("heading", name="模範解答")).to_be_hidden()
    expect(ui.get_by_role("button", name="次の問題")).to_be_hidden()
    entry.fill("書いた解答")
    entry.press("Enter")
    expect(ui.get_by_role("heading", name="模範解答")).to_be_visible()
    expect(entry).to_have_value("書いた解答")
    expect(entry).to_be_disabled()
    expect(ui.get_by_role("button", name="解答を表示")).to_be_disabled()
    expect(ui.get_by_role("button", name="次の問題")).to_be_hidden()
    ui.get_by_role("button", name="正解として記録", exact=True).click()
    expect(ui.locator(".prompt")).not_to_have_text(first)
    second = ui.locator(".prompt").inner_text()
    expect(ui.get_by_role("progressbar", name="演習進捗")).to_have_attribute("aria-valuenow", "1")
    expect(ui.get_by_role("button", name="次の問題", exact=True)).to_have_count(0)
    expect(entry).to_have_value("")
    entry.fill("次の下書き")
    previous = ui.get_by_role("button", name="前の問題", exact=True)
    if width < 600:
        assert ui.locator(".quiz-actions").evaluate("(el) => getComputedStyle(el).position") == "fixed"
    previous.click()
    expect(ui.locator(".prompt")).to_have_text(first)
    expect(entry).to_have_value("書いた解答")
    expect(ui.get_by_role("heading", name="模範解答")).to_be_visible()
    expect(ui.locator(".feedback")).to_have_text("正解として記録しました。")
    expect(ui.get_by_role("button", name="正解として記録", exact=True)).to_be_hidden()
    expect(ui.get_by_role("progressbar", name="演習進捗")).to_have_attribute("aria-valuenow", "1")
    if prefix := os.environ.get("ATLAS_PRACTICE_SCREENSHOT"):
        page.screenshot(path=f"{prefix}-{width}-{theme}.png")
    ui.get_by_role("button", name="演習に戻る", exact=True).click()
    expect(ui.locator(".prompt")).to_have_text(second)
    expect(entry).to_have_value("次の下書き")
    expect(ui.get_by_role("heading", name="模範解答")).to_be_hidden()
    ui.get_by_role("button", name="分からない", exact=True).click()
    expect(ui.locator(".prompt")).not_to_have_text(second)
    previous.click()
    expect(ui.locator(".feedback")).to_have_text("不正解として記録しました。")
    previous.click()
    expect(ui.locator(".prompt")).to_have_text(first)
    page.get_by_role("button", name="範囲を変更", exact=True).click()
    expect(ui).to_have_count(0)
    expect(page.get_by_role("button", name="演習を始める", exact=True)).to_be_visible()
    assert not errors, errors
    assert not writes, writes
    page.close()


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=Path(__file__).resolve().parents[1] / "web")) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path=os.environ.get("ANKI_QUIZ_CHROMIUM"), args=["--no-sandbox"])
            for width, theme in [(360,"dark"), (1280,"light")]:
                exercise(f"http://127.0.0.1:{server.server_port}", browser, width, theme)
            browser.close()
    print("Atlas answer UI: mobile dark and desktop light passed")
