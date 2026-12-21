"""Run against a local Pages build using only a synthetic password and collection."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
import os
import sys

from playwright.sync_api import expect, sync_playwright


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


def exercise(browser, url):
    context = browser.new_context(viewport={"width": 375, "height": 810})
    context.route("https://**", lambda route: route.abort())
    errors, requests = [], []
    context.on("page", lambda page: page.on("pageerror", lambda error: errors.append(str(error))))
    context.on("request", lambda request: requests.append(request.url))
    page = context.new_page()
    page.set_default_timeout(6000)
    page.goto(url + 'study-atlas.html#tasks')
    expect(page.locator('#atlas-password')).to_be_visible()
    expect(page.locator('#tasks')).to_have_count(0)
    assert not any("study-cloud-ui" in path or "snapshot" in path for path in requests)

    def enter(tab, password="sample-password-for-test"):
        tab.locator('#atlas-password').fill(password)
        tab.locator('#atlas-password').press("Enter")

    enter(page, "wrong-password-for-test")
    expect(page.locator('.atlas-login [role=alert]')).to_contain_text("パスワード")
    expect(page.locator('#tasks')).to_have_count(0)
    page.locator('[name=remember]').uncheck()
    enter(page)
    expect(page.locator('#tasks')).to_be_visible()
    page.reload()
    expect(page.locator('#atlas-password')).to_be_visible()
    enter(page)
    expect(page.locator('#tasks')).to_be_visible()
    page.reload()
    expect(page.locator('#tasks')).to_be_visible()
    assert not any("snapshot" in path for path in requests)
    assert page.evaluate('innerWidth >= document.documentElement.scrollWidth')
    assert not page.evaluate('JSON.stringify(localStorage).includes("sample-password-for-test")')
    anki = context.new_page()
    anki.goto(url)
    expect(anki.locator('.app-layout')).to_be_visible(timeout=12000)
    page.locator('[data-atlas-logout]').click()
    expect(page.locator('#atlas-password')).to_be_visible()
    expect(anki.locator('#password')).to_be_visible()
    page.reload()
    expect(page.locator('#atlas-password')).to_be_visible()
    assert not errors, errors
    context.close()


if __name__ == "__main__":
    path = Path(sys.argv[1]).resolve()
    with ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=path)) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path=os.environ.get("ANKI_QUIZ_CHROMIUM"))
            exercise(browser, f"http://127.0.0.1:{server.server_port}/anki-synchronizer/")
            browser.close()
    print("Shared login, wrong password, opt-out, remembered key, deep link and logout passed")
