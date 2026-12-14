"""Regression for unlimited target times. Only synthetic records, no account."""
import json
import os
from pathlib import Path
import shutil

from playwright.sync_api import sync_playwright

WEB = Path(__file__).resolve().parents[1] / "web"
URL = "https://atlas.test/study-atlas.html#paper"
KEY = "study-atlas-prototype-v1"
TODAI = "東京大学 前期"


def run(browser, width):
    page = browser.new_page(viewport={"width": width, "height": 844}, has_touch=width == 390)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))

    def serve(route):
        asset = WEB / route.request.url.rsplit("/", 1)[-1].split("?")[0]
        if route.request.url.startswith("https://atlas.test/") and asset.is_file():
            return route.fulfill(path=asset)
        route.abort()

    page.route("**/*", serve)
    papers = [dict(id=str(y), exam=TODAI, subject="数学", year=y, statuses={})
              for y in (1999, 2023, 2024)]
    papers.append(dict(id="other", exam="別試験", subject="数学", year=1999, statuses={}))
    papers[1]["resultsByQuestion"] = {"6": dict(minutes=37, score=12)}
    ref = {str(y): [dict(difficulty="A", expectedMinutes=20) for _ in range(6)]
           for y in (1999, 2023, 2024)}
    for year, question, minutes in [(1999, 5, None), (1999, 6, 40), (2023, 6, None), (2024, 1, None)]:
        ref[str(year)][question - 1] = dict(difficulty="D", expectedMinutes=minutes)
    data = dict(schema_version=1, studies=[], tasks=[], scores=[], pastPapers=papers,
                scienceTagVersion=2, mathReference=ref)
    page.add_init_script(f"localStorage.setItem('{KEY}', JSON.stringify({json.dumps(data)}))")
    page.goto(URL)
    page.select_option("#paperExam", TODAI)
    page.select_option("#paperSubject", "数学")

    def cell(y, q):
        return page.locator(f'#paperTable td[data-year="{y}"][data-question="{q}"]')

    for year, question in [(1999, 5), (2023, 6)]:
        target = cell(year, question)
        assert target.locator(".difficulty-badge").inner_text() == "D#"
        mark = target.locator(".paper-time-symbols")
        assert mark.inner_text() == "#" and "無制限" in mark.get_attribute("aria-label")
        assert target.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
    assert cell(1999, 6).locator(".difficulty-badge").inner_text() == "D"
    assert cell(1999, 6).locator(".paper-time-symbols").inner_text() == "****"
    assert not cell(2024, 1).locator(".paper-time-symbols").count()
    assert "12点(37m)" in cell(2023, 6).inner_text()
    page.select_option("#paperFilterDifficulty", "D#")
    matches = page.locator("#paperMatchesTable tbody tr")
    assert page.locator("#paperMatches").is_visible() and matches.count() == 2
    for i, y in enumerate(["2023", "1999"]):
        fields = matches.nth(i).locator("td").all_text_contents()
        assert fields[0] == y and fields[2:4] == ["D#", "#"]
        if i == 0:
            assert fields[4:6] == ["12点", "37m"]
    page.fill("#paperFilterMin", "0")
    assert not page.locator("#paperMatchesWrap").is_visible()
    page.fill("#paperFilterMin", "")
    page.fill("#paperFilterMax", "40")
    assert not page.locator("#paperMatchesWrap").is_visible()
    page.select_option("#paperFilterDifficulty", "D")
    assert matches.count() == 1 and matches.first.locator("td").all_text_contents()[2:4] == ["D", "****"]
    page.fill("#paperFilterMax", "")
    assert matches.count() == 2
    page.click("#paperFilterClear")
    page.select_option("#paperExam", "別試験")
    assert cell(1999, 5).locator(".difficulty-badge").inner_text() == "D"
    assert not cell(1999, 5).locator(".paper-time-symbols").count()
    saved = page.evaluate(f"JSON.parse(localStorage.getItem('{KEY}'))")
    assert saved["mathReference"] == ref
    assert saved["pastPapers"][1]["resultsByQuestion"] == papers[1]["resultsByQuestion"]
    assert not errors, errors
    page.close()
    print(width, "OK")


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get("CHROMIUM") or shutil.which("chromium"))
    for width in (390, 1440):
        run(browser, width)
    browser.close()
