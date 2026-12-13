"""Run with Python Playwright and CHROMIUM set to the test browser path. No network."""
import base64
import hashlib
import json
import os
import shutil
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

WEB = Path(__file__).resolve().parents[1] / "web"
ORIGIN = "https://atlas.test"
URL = ORIGIN + "/study-atlas.html"
KEY = "study-atlas-prototype-v1"


def run(browser, width):
    def paper(key, exam="A", year=2025, subject="数学"):
        return dict(id=key, exam=exam, subject=subject, year=year, statuses={})

    score = dict(id="s", name="A 2025年度", kind="過去問", subject="数学",
                 date="2025-02-25", score=8, max=20, questions=[dict(name="1", score=8, max=20)],
                 reviewNotes={"question:数学:1":"既存のメモ"})
    existing = dict(score=8, minutes=17, markingSystem=dict(score=8, date="2025-02-25"))
    papers = [paper("one"), paper("two", year=2022), paper("three", exam="B"),
              paper("four", subject="理科")]
    papers[0].update(resultsByQuestion={"1":existing}, tagsByQuestion={"1":["整数"]})
    remote = dict(schema_version=1, studies=[], scores=[score], tasks=[], pastPapers=papers, scienceTagVersion=2)
    errors = []
    writes = []

    def route(r):
        nonlocal remote
        req = r.request
        u = urlsplit(req.url)
        if req.url.startswith(ORIGIN + "/"):
            asset = WEB / u.path.lstrip("/")
            if asset.is_file() and asset.resolve().parent == WEB:
                return r.fulfill(path=asset)
            return r.abort()
        if u.hostname != "api.github.com":
            return r.abort()
        if "study.enc.json" in u.path:
            return r.fulfill(json=dict(sha="9c540539d6206131178fbff1d08ed36369c6da38"))
        if "/contents/" not in u.path:
            return r.fulfill(json=dict(private=True, full_name="kenken49-2401/study-atlas-data"))
        raw = json.dumps(remote).encode()
        sha = hashlib.sha1(raw).hexdigest()
        if req.method == "GET":
            return r.fulfill(json=dict(type="file", encoding="base64", sha=sha,
                                       content=base64.b64encode(raw).decode()))
        body = req.post_data_json
        if body["sha"] != sha:
            return r.fulfill(status=409, json={})
        remote = json.loads(base64.b64decode(body["content"]))
        writes.append(1)
        return r.fulfill(json=dict(content=dict(sha=hashlib.sha1(json.dumps(remote).encode()).hexdigest())))

    ctx = browser.new_context(viewport=dict(width=width, height=740), has_touch=width < 500)
    ctx.route("**/*", route)
    ctx.set_default_timeout(6000)
    p = ctx.new_page()
    p.on("pageerror", lambda error: errors.append(error.name))
    p.goto(URL+"#data")
    p.fill("#cloudToken", "fixture")
    p.check("#rememberConnection")
    p.click("#cloudConnect")
    p.wait_for_function("document.querySelector('#cloudStatus').textContent.includes('接続しました')")
    p.goto(URL+"#paper")
    assert not p.get_by_role("button", name="年度を削除").count()
    assert "操作" not in p.locator("#paperTable thead").inner_text()
    assert p.locator("#paperTable thead th").count() == p.locator("#paperTable tbody tr").first.locator("th,td").count()
    dialog = p.locator("#paperResultDialog")
    field = dialog.get_by_label("コメント（任意）", exact=True)
    submit = dialog.get_by_role("button", name="保存", exact=True)

    def button(row, question):
        return p.locator(f'#paperTable .paper-result-edit[data-paper-id="{row}"][data-question="{question}"]')

    def synced():
        p.wait_for_function("document.querySelector('#cloudStatus').textContent.includes('同期済み')")

    def edit(row, question, before, after):
        btn = button(row, question)
        btn.click()
        assert field.input_value() == before
        field.fill(after)
        assert dialog.evaluate("d=>d.scrollWidth<=d.clientWidth+1 && d.getBoundingClientRect().width<=innerWidth")
        assert field.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
        submit.click()
        assert not dialog.is_visible()
        assert ("コメントあり" in btn.get_attribute("aria-label")) == bool(after.strip())
        assert p.url == URL+"#paper"
        synced()

    value = "</textarea><img src=x onerror=window.injected=1>\n" + "検算" * 960
    button("one", "1").click()
    assert p.locator("#paperLinkedReview p").text_content() == "既存のメモ"
    assert field.input_value() == ""
    field.fill("キャンセル")
    p.click("#paperResultCancel")
    edit("one", "1", "", "短い文")
    edit("one", "2", "", value)
    assert not p.evaluate("Boolean(window.injected)")
    assert p.locator('#paperTable td[data-paper-id="one"][data-question="2"]').get_attribute("data-state") == "new"
    assert remote["pastPapers"][0]["resultsByQuestion"] == {"1":existing}
    assert remote["pastPapers"][0]["tagsByQuestion"] == {"1":["整数"]}
    edit("two", "1", "", "別年度")
    p.select_option("#paperSubject", "理科")
    edit("four", "物理1", "", "別教科")
    p.select_option("#paperExam", "B")
    edit("three", "1", "", "別試験")
    p.reload()
    p.wait_for_function("document.querySelector('#cloudStatus').textContent.includes('復元')")
    edit("one", "2", value, "追記\n二行")
    edit("one", "2", "追記\n二行", "  \n ")
    assert remote["scores"] == [score]
    assert [r["commentsByQuestion"] for r in remote["pastPapers"]] == [
        {"1":"短い文"},{"1":"別年度"},{"1":"別試験"},{"物理1":"別教科"}]
    assert len(writes) == 7 and not errors
    p.evaluate("key=>localStorage.removeItem(key)", KEY)
    p.reload()
    p.wait_for_function("document.querySelector('#cloudStatus').textContent.includes('復元')")
    button("one", "1").click()
    assert field.input_value() == "短い文"
    assert not errors
    ctx.close()
    print(width, "OK")


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get("CHROMIUM") or shutil.which("chromium"))
    for width in (390, 1440):
        run(browser, width)
    browser.close()

