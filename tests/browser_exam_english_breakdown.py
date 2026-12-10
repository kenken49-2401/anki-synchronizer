"""Verify that duplicate English subparts are shown and saved only under their own question."""
import json
import os
from pathlib import Path
import shutil

from playwright.sync_api import sync_playwright

WEB = Path(os.getenv("ATLAS_TEST_WEB", str(Path(__file__).resolve().parents[1] / "web")))
KEY = "study-atlas-prototype-v1"


def q(name, score, maximum=20, **extra):
    return dict(name=name, score=score, max=maximum, tags=[], **extra)


fixture = {
    "studies": [], "tasks": [], "scienceTagVersion": 2,
    "scores": [{
        "id": "english", "name": "英語レイアウト確認", "kind": "模試",
        "date": "2026-11-15", "subject": "英語", "score": 51, "max": 100,
        "questions": [
            q("1A・1B", 7, subparts=[dict(name="1A", score=3), dict(name="1B", score=4)]),
            q("2", 9, subparts=[dict(name="2A", score=4), dict(name="2B", score=5)]),
            q("3", 10), q("4A・4B", 11, subparts=[dict(name="4A", score=5), dict(name="4B", score=6)]), q("5", 14),
            q("1A", None, 8, selfscore=2, feeling=4), q("1B", None, 12, selfscore=3),
            q("2A", None, 10), q("2B", None, 10),
        ],
    }],
}
order = ["1A・1B", "1A", "1B", "2", "2A", "2B", "3", "4A・4B", "4A", "4B", "5"]

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=shutil.which("chromium"), args=["--no-sandbox"])
    for width in [1280, 390]:
        page = browser.new_page(viewport={"width": width, "height": 825})
        page.set_default_timeout(4000)
        errors, dialogs = [], []
        page.on("pageerror", lambda err: errors.append(str(err)))
        page.on("dialog", lambda dialog: (dialogs.append(dialog.message), dialog.dismiss()))

        def serve(route):
            file = WEB / route.request.url.split("?", 1)[0].rsplit("/", 1)[-1]
            route.fulfill(path=file) if file.is_file() else route.abort()

        page.route("http://atlas.test/**", serve)
        page.add_init_script(f"if(!localStorage.getItem('{KEY}')) localStorage.setItem('{KEY}', {json.dumps(json.dumps(fixture))});")
        page.goto("http://atlas.test/study-atlas.html#scores")
        page.get_by_role("tab", name="模試・過去問ごとの結果").click()
        card = page.locator("#examResults article.exam-card").first
        labels = card.locator("tbody th").all_text_contents()
        feeling_column = card.locator("thead th").all_text_contents().index("感触")
        feeling = lambda row: card.locator("tbody tr").nth(row).locator("td").nth(feeling_column - 1).inner_text()
        assert feeling(1) == "4" and feeling(2) == "—"
        assert [x.strip() for x in labels] == [*order, "計"], labels
        page.get_by_role("button", name="英語の結果を編集").click()
        rows = page.locator("#questionInputs tbody tr[data-name]")
        assert rows.evaluate_all("rows=>rows.map(r=>r.dataset.name)") == order
        assert rows.locator('[aria-label="1A 自己採点"]').input_value() == "2"
        assert rows.locator('[aria-label="4A 配点"]').input_value() == ""
        page.locator('[data-english-mode="1"]').select_option("split")
        assert page.locator("#questionInputs .english-entry-group").all_text_contents() == ["第1問"]
        assert rows.locator('[aria-label="1A 得点"]').input_value() == "3"
        page.locator('[data-english-mode="1"]').select_option("whole")
        assert rows.evaluate_all("rows=>rows.map(r=>r.dataset.name)") == order
        rows.locator('[aria-label="1A 自己採点"]').fill("3")
        page.get_by_role("button", name="変更を保存").click()
        result = page.evaluate(f"JSON.parse(localStorage.getItem('{KEY}')).scores[0]")
        assert (result["score"], result["max"]) == (51, 100)
        assert [x["name"] for x in result["questions"]] == ["1A・1B", "2", "3", "4A・4B", "5"]
        assert result["questions"][0]["subparts"][0]["selfscore"] == 3
        assert result["previousEnglishQuestions"][0] == fixture["scores"][0]["questions"]
        page.locator("#examSubject").select_option("英語")
        assert page.locator("#questionInputs .english-entry-group").all_text_contents() == ["第1問", "第2問", "第4問"]
        assert rows.evaluate_all("rows=>rows.map(r=>r.dataset.name)") == ["1A", "1B", "2A", "2B", "3", "4A", "4B", "5"]
        assert not errors and not dialogs, (errors, dialogs)
        assert page.evaluate("document.documentElement.scrollWidth === innerWidth")
        page.close()
    browser.close()
print("English breakdown: ordered, no duplicate rows, editing and save verified on desktop and mobile")
