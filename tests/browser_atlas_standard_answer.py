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
        {"id": i, "note_id": i, "deck": {101:"理科::物理",102:"理科::化学",103:"英語",104:"未選択"}[i], "tags": [], "fields": {},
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
    decks = page.get_by_role("group", name="出題デッキ")
    expect(decks).to_be_visible()
    search = decks.get_by_role("searchbox", name="デッキを検索")
    expect(decks.get_by_text("4 / 4 デッキ選択中")).to_be_visible()
    decks.get_by_role("button", name="選択をクリア").click()
    search.fill("理科 物理")
    physics = decks.get_by_role("checkbox", name="理科 / 物理", exact=True)
    expect(physics).to_be_visible()
    expect(decks.get_by_role("checkbox", name="英語", exact=True)).to_be_hidden()
    physics.check()
    expect(decks.get_by_text("1 / 4 デッキ選択中")).to_be_visible()
    expect(decks.get_by_role("checkbox", name="理科（子デッキを含む）")).to_have_js_property("indeterminate", True)
    search.fill("存在しない名前")
    expect(decks.get_by_text("該当するデッキがありません")).to_be_visible()
    search.fill("")
    expect(physics).to_be_hidden()
    expect(decks.get_by_text("1 / 4 デッキ選択中")).to_be_visible()
    decks.get_by_role("button", name="選択をクリア").click()
    expect(page.get_by_role("button", name="演習を始める", exact=True)).to_be_disabled()
    decks.get_by_role("checkbox", name="理科（子デッキを含む）").check()
    decks.get_by_role("checkbox", name="英語", exact=True).check()
    expect(page.get_by_text("対象 3 問", exact=True)).to_be_visible()
    page.get_by_text("対象の問題を見る", exact=True).click()
    expect(page.locator(".atlas-range-setup .results")).to_contain_text("QUESTION_101")
    expect(page.locator(".atlas-range-setup .results")).not_to_contain_text("QUESTION_104")
    decks.get_by_role("button", name="英語の練習", exact=True).click()
    expect(page.get_by_role("dialog")).to_be_visible()
    expect(page.get_by_role("button", name="前回不正解・未回答・要復習（1問）")).to_be_visible()
    page.get_by_role("dialog").get_by_role("button", name="戻る", exact=True).click()
    page.get_by_role("button", name="演習を始める", exact=True).click()
    expect(ui).to_be_visible()
    first = ui.locator(".prompt").inner_text()
    entry = ui.get_by_role("textbox", name="解答")
    expect(ui.get_by_role("progressbar", name="演習進捗")).to_have_attribute("aria-valuemax", "3")
    expect(ui.locator(".anki-standard-accuracy .card-accuracy")).to_contain_text("100%")
    assert entry.evaluate("(el) => getComputedStyle(el).fontSize") == "16px"
    assert page.evaluate("innerWidth === document.documentElement.scrollWidth")
    entry.fill("書いた解答")
    entry.press("Enter")
    expect(ui.get_by_role("heading", name="模範解答")).to_be_visible()
    expect(entry).to_have_value("書いた解答")
    expect(entry).to_be_disabled()
    ui.get_by_role("button", name="正解として記録", exact=True).click()
    expect(ui.locator(".prompt")).not_to_have_text(first)
    second = ui.locator(".prompt").inner_text()
    expect(ui.get_by_role("progressbar", name="演習進捗")).to_have_attribute("aria-valuenow", "1")
    expect(ui.get_by_role("button", name="次の問題", exact=True)).to_have_count(0)
    entry.fill("次の下書き")
    page.evaluate("location.hash = 'overview'")
    expect(ui).to_have_count(0)
    page.evaluate("location.hash = 'quiz'")
    expect(entry).to_have_value("次の下書き")
    ui.get_by_role("button", name="前の問題", exact=True).click()
    expect(ui.locator(".prompt")).to_have_text(first)
    expect(ui.locator(".feedback")).to_have_text("正解として記録しました。")
    flag = ui.get_by_role("button", name="要復習", exact=True)
    flag.click()
    expect(ui.get_by_role("button", name="要復習を解除", exact=True)).to_have_attribute("aria-pressed", "true")
    expect(ui.locator(".feedback")).to_contain_text("正解として記録しました。")
    expect(ui.get_by_role("progressbar", name="演習進捗")).to_have_attribute("aria-valuenow", "1")
    ui.get_by_role("button", name="演習に戻る", exact=True).click()
    expect(ui.locator(".prompt")).to_have_text(second)
    expect(entry).to_have_value("次の下書き")
    ui.get_by_role("button", name="分からない", exact=True).click()
    expect(ui.locator(".prompt")).to_have_text(second)
    expect(ui.get_by_role("heading", name="模範解答")).to_be_visible()
    expect(ui.get_by_role("progressbar", name="演習進捗")).to_have_attribute("aria-valuenow", "1")
    ui.get_by_role("button", name="不正解として記録", exact=True).click()
    expect(ui.locator(".prompt")).to_have_text("QUESTION_103")
    page.get_by_role("button", name="問題を飛ばす", exact=True).click()
    expect(page.get_by_role("heading", name="練習結果")).to_be_visible()
    expect(page.get_by_text("50% · 1 / 2問正解 · 未回答 1問", exact=True)).to_be_visible()
    results = page.locator(".quiz-result-row")
    expect(results).to_have_count(3)
    expect(results.nth(0)).to_contain_text("○ 正解")
    expect(results.nth(0).locator('[data-result="review"]')).to_be_visible()
    expect(results.nth(1)).to_contain_text("× 不正解")
    results.nth(2).get_by_role("button", name="3問目の問題を見る").click()
    expect(ui.locator(".prompt")).to_have_text("QUESTION_103")
    ui.get_by_role("button", name="結果一覧に戻る").click()
    expect(page.get_by_role("button", name="未回答の1問を練習")).to_be_visible()
    page.get_by_role("button", name="誤答を順に見る").click()
    expect(ui.locator(".prompt")).to_have_text(first)
    ui.get_by_role("button", name="次の誤答へ").click()
    expect(ui.locator(".prompt")).to_have_text(second)
    ui.get_by_role("button", name="結果一覧に戻る").click()
    expect(results.nth(0).get_by_role("button", name="1問目の問題を見る")).to_be_focused()
    results.nth(0).get_by_role("button", name="1問目の要復習を解除").click()
    expect(results.nth(0).locator('[data-result="review"]')).to_have_count(0)
    expect(page.get_by_text("50% · 1 / 2問正解 · 未回答 1問", exact=True)).to_be_visible()
    page.get_by_text("日別の記録", exact=True).click()
    expect(page.get_by_text("解いた問題 2問", exact=False)).to_be_visible()
    expect(page.locator(".atlas-practice-days button")).to_have_count(7)
    page.get_by_label("日別のデッキ").select_option("理科::物理")
    expect(page.get_by_text("解いた問題 1問", exact=False)).to_be_visible()
    page.get_by_role("button", name="間違えた・要復習の1問を練習").click()
    expect(ui.locator(".prompt")).to_have_text(second)
    expect(ui.get_by_role("progressbar", name="演習進捗")).to_have_attribute("aria-valuemax", "1")
    expect(ui.get_by_role("progressbar", name="演習進捗")).to_have_attribute("aria-valuenow", "0")
    page.get_by_role("button", name="問題を飛ばす").click()
    expect(page.get_by_text("未採点 · 0 / 0問正解 · 未回答 1問", exact=True)).to_be_visible()
    page.get_by_role("button", name="未回答の1問を練習").click()
    expect(ui.locator(".prompt")).to_have_text(second)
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
