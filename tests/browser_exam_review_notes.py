"""Exercise the mock exam note UI at desktop and mobile widths."""
import json
from pathlib import Path
import os
import shutil

from playwright.sync_api import sync_playwright

WEB = Path(os.getenv("ATLAS_TEST_WEB", str(Path(__file__).resolve().parents[1] / "web")))
KEY = "study-atlas-prototype-v1"


def question(name, score, maximum=20):
    return {"name": name, "score": score, "max": maximum, "tags": []}


def record(prefix, subject, questions, date="2026-11-15", kind="模試", name="実戦テスト"):
    return {
        "id": f"{prefix}-{subject}", "name": name, "kind": kind, "date": date,
        "subject": subject, "score": sum(q["score"] or 0 for q in questions),
        "max": sum(q["max"] for q in questions), "scoreComplete": True,
        "questions": questions,
    }


def exam(prefix, date):
    return [
        {**record(prefix, "数学", [{**question("1", 10), "feeling": 0},
                                   {**question("2", 14), "feeling": 15}], date), "feeling": 15},
        record(prefix, "国語", [question("現代文", 10)], date),
        record(prefix, "英語", [{
            **question("1A・1B", 9),
            "subparts": [question("1A", 3, 8), question("1B", 6, 12)],
        }], date),
        record(prefix, "理科", [
            question("物理1", 10), question("化学1Ⅰ", 4, 10), question("化学1Ⅱ", 5, 10),
        ], date),
    ]


fixture = {
    "studies": [], "tasks": [], "scienceTagVersion": 2,
    "scoreGoals": {"数学": {"floor": 60, "target": 80, "ideal": 90}},
    "pastPapers": [{"id":"p","exam":"サンプル大学","subject":"数学","year":1999,"statuses":{},"commentsByQuestion":{"3":"図を先に描く"}}],
    "scores": [
        *exam("current", "2026-11-15"), *exam("older", "2026-08-09"),
        {**record("partial", "数学", [question("1", None)], name="未返却テスト"),
         "score": 0, "scoreComplete": False},
        {**record("common", "英語R", [question("第1問", 3)], name="共テ模試"),
         "examFormat": "common"},
        {**record("common", "数学1A2B", [question("第1問", 10)], name="共テ模試"),
         "examFormat": "common"},
    ],
}

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=shutil.which("chromium"), args=["--no-sandbox"])
    for width, theme in [(1280, "light"), (390, "dark")]:
        context = browser.new_context(viewport={"width": width, "height": 825}, has_touch=width < 500)
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))

        def serve(route):
            file = WEB / route.request.url.split("?", 1)[0].rsplit("/", 1)[-1]
            route.fulfill(path=file) if file.is_file() else route.abort()

        page.route("http://atlas.test/**", serve)
        page.add_init_script(f"""
            if(!localStorage.getItem('{KEY}')) localStorage.setItem('{KEY}', {json.dumps(json.dumps(fixture))});
            localStorage.setItem('atlas.theme.v1', '{theme}');
        """)
        page.goto("http://atlas.test/study-atlas.html#scores")
        page.set_default_timeout(4000)
        page.get_by_role("tab", name="模試・過去問ごとの結果").click()
        picker = page.locator("#examSelect")
        picker.select_option(label="2026-11-15 模試 実戦テスト")
        dialog = page.locator("#examReviewDialog")
        textarea = dialog.get_by_label("メモ", exact=True)

        def add_or_edit(label, note):
            page.get_by_role("button", name=label, exact=True).click()
            textarea.fill(note)
            dialog.get_by_role("button", name="保存", exact=True).click()
            assert not dialog.is_visible()

        def panel(subject):
            card = page.locator(".exam-card").filter(
                has=page.get_by_role("heading", name=subject, exact=True)
            ).first
            details = card.locator(".exam-review")
            if details.get_attribute("open") is None:
                details.locator("summary").click()
            return details

        panel("数学")
        assert page.locator("#examResults th.exam-threshold").count() == 0
        math_card = page.locator(".exam-card").filter(
            has=page.get_by_role("heading", name="数学", exact=True)
        ).first
        headers = math_card.locator("thead th").all_text_contents()
        feeling_column = headers.index("感触")
        assert [row.locator("td").nth(feeling_column - 1).inner_text()
                for row in math_card.locator("tbody tr").all()] == ["0", "15", "15"]
        summary = page.locator("#examResults .exam-summary")
        summary_feeling = summary.locator("thead th").all_text_contents().index("感触")
        math_total = summary.locator("tbody tr").filter(has=page.get_by_role("rowheader", name="数学", exact=True))
        assert math_total.locator("td").nth(summary_feeling - 1).inner_text() == "15"
        assert "感触" not in math_card.locator("tbody th").first.inner_text()
        first = math_card.locator("td.question-goal.goal-floor").first
        assert first.inner_text() == "10"
        expected = "rgb(255, 240, 199)" if theme == "light" else "rgb(67, 55, 29)"
        assert first.evaluate("el=>getComputedStyle(el).backgroundColor") == expected
        add_or_edit("数学の感想を書く", "計算の見直しに時間を残す")
        literal = "条件の読み落とし\n<b>次は図を描く</b>"
        add_or_edit("数学 大問2のメモを書く", literal)
        math = panel("数学")
        assert math.locator("summary").inner_text() == "教科・大問の感想（2件）"
        assert literal in math.inner_text()
        assert math.locator("b").count() == 0
        assert page.get_by_role("button", name="数学 大問2のメモを編集", exact=True).evaluate(
            "el=>document.activeElement===el"
        )
        for subject, problem in [("物理", "物理1"), ("化学", "化学1"), ("英語", "大問1")]:
            details = panel(subject)
            assert details.get_by_role("button", name=f"{subject} {problem}のメモを書く").count() == 1
            add_or_edit(f"{subject} {problem}のメモを書く", f"{subject}の見直し")
        assert page.evaluate("document.documentElement.scrollWidth === innerWidth")
        picker.select_option(label="2026-11-15 模試 未返却テスト（一部未入力）")
        panel("数学")
        add_or_edit("数学 大問1のメモを書く", "返却前に振り返る")
        assert "返却前に振り返る" in panel("数学").inner_text()
        picker.select_option(label="2026-08-09 模試 実戦テスト")
        assert "条件の読み落とし" not in panel("数学").inner_text()
        picker.select_option(label="2026-11-15 模試 実戦テスト")
        page.reload()
        page.get_by_role("tab", name="模試・過去問ごとの結果").click()
        picker.select_option(label="2026-11-15 模試 実戦テスト")
        details = math_card.locator(".exam-review")
        assert details.get_attribute("open") is None
        second_row = math_card.locator("tbody tr").nth(1)
        shortcut = second_row.get_by_role("button", name="数学 大問2のメモを開く", exact=True)
        assert second_row.locator("td").first.inner_text() == "14"
        assert math_card.locator("tbody tr").first.locator(".exam-review-shortcut").count() == 0
        subject_shortcut = math_card.locator("tbody tr").last.get_by_role(
            "button", name="数学 教科全体のメモを開く", exact=True
        )
        subject_shortcut.click()
        assert textarea.input_value() == "計算の見直しに時間を残す"
        page.keyboard.press("Escape")
        assert subject_shortcut.evaluate("el=>document.activeElement===el")
        shortcut.scroll_into_view_if_needed()
        before_scroll = page.evaluate("window.scrollY")
        if width == 390:
            shortcut.tap()
        else:
            shortcut.click()
        assert textarea.input_value() == literal
        textarea.fill("取り消す")
        dialog.get_by_role("button", name="キャンセル").click()
        assert shortcut.evaluate("el=>document.activeElement===el")
        assert page.evaluate("window.scrollY") == before_scroll
        assert details.get_attribute("open") is None

        english_card = page.locator(".exam-card").filter(
            has=page.get_by_role("heading", name="英語", exact=True)
        ).first
        english_rows = english_card.locator("tbody tr")
        assert [row.locator("th").inner_text().strip().splitlines()[0]
                for row in english_rows.all()] == ["1A・1B", "1A", "1B", "計"]
        assert english_rows.first.get_by_role("button", name="英語 大問1のメモを開く").count() == 1
        assert english_rows.nth(1).locator(".exam-review-shortcut").count() == 0
        assert english_rows.nth(2).locator(".exam-review-shortcut").count() == 0

        add_or_edit("数学 大問2のメモを開く", "得点表から編集")
        assert shortcut.evaluate("el=>document.activeElement===el")
        add_or_edit("数学 大問2のメモを開く", literal)
        panel("数学")
        page.get_by_role("button", name="数学 大問2のメモを編集", exact=True).click()
        assert textarea.input_value() == literal
        textarea.fill("取り消す")
        dialog.get_by_role("button", name="キャンセル").click()
        assert "取り消す" not in panel("数学").inner_text()
        add_or_edit("数学 大問2のメモを編集", "")
        assert shortcut.count() == 0
        assert "計算の見直し" in panel("数学").inner_text()
        assert "条件の読み落とし" not in panel("数学").inner_text()
        stored = page.evaluate(f"JSON.parse(localStorage.getItem('{KEY}')).scores")
        math_record = next(x for x in stored if x["id"] == "current-数学")
        assert math_record["reviewNotes"] == {"subject:数学": "計算の見直しに時間を残す"}
        assert math_record["score"] == 24 and math_record["questions"][1]["score"] == 14
        page.get_by_role("button", name="共通テスト", exact=True).click()
        page.get_by_role("tab", name="模試・過去問ごとの結果").click()
        panel("英語R")
        common_card = page.locator(".exam-card").filter(
            has=page.get_by_role("heading", name="英語R", exact=True)
        ).first
        assert "感触" not in common_card.locator("thead th").all_text_contents()
        assert common_card.locator("th.exam-threshold").all_text_contents() == ["死守", "目標", "理想"]
        add_or_edit("英語R 第1問のメモを書く", "共テの振り返り")
        assert "共テの振り返り" in panel("英語R").inner_text()
        panel("数学1A")
        add_or_edit("数学1A 教科全体のメモを書く", "旧表記の記録")
        assert "旧表記の記録" in panel("数学1A").inner_text()
        page.get_by_role("link",name="感想",exact=True).click()
        index = page.locator("#reflectionList")
        assert "計算の見直しに時間を残す" in index.inner_text()
        assert "図を先に描く" in index.inner_text()
        assert "共テの振り返り" in index.inner_text()
        assert "返却前に振り返る" in index.inner_text()
        page.locator("#reflectionSubject").select_option(label="数学")
        assert "共テの振り返り" not in index.inner_text()
        page.locator("#reflectionGroup").select_option("exam")
        page.locator("#reflectionExam").select_option(label="過去問埋め：サンプル大学 · 1999年度")
        assert index.locator(".reflection-entry").count() == 1
        assert "図を先に描く" in index.inner_text()
        assert page.evaluate("document.documentElement.scrollWidth === innerWidth"), page.evaluate("({w:innerWidth,sw:document.documentElement.scrollWidth,bad:[...document.querySelectorAll('*')].filter(e=>e.getBoundingClientRect().right>innerWidth+1).slice(0,15).map(e=>[e.tagName,e.id,e.className,Math.round(e.getBoundingClientRect().right)])})")
        page.goto("http://atlas.test/study-atlas.html#tag-settings")
        page.wait_for_url("**#reflections")
        assert index.is_visible()
        assert not errors, errors
        context.close()
    browser.close()
print("Mock exam notes: desktop and mobile, saved, isolated, reopened and cleared")
