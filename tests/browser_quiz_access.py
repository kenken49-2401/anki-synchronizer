"""Test the actual quiz loader with disposable encrypted data and no network APIs."""
import base64
from functools import partial
import gzip
import hashlib
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import re
from pathlib import Path
import sys
from threading import Thread
from urllib.parse import urlsplit

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from pages_crypto import encrypt

PASSWORD = "synthetic-quiz-browser-test"
CODE = b"""
export async function start(files) {
  const data = await (await files.fetch("./demo.json?v=2")).json();
  const panel = document.getElementById("app");
  const img = document.createElement("img");
  img.alt = "Synthetic diagram";
  files.image(img, "./demo.svg");
  const zoom = document.createElement("a");
  files.link(zoom, "./demo.svg");
  zoom.textContent = "Zoom";
  panel.replaceChildren(data.fixture, img, zoom);
}
"""


def build(program_update):
    key = AESGCM.generate_key(bit_length=256)
    program = AESGCM.generate_key(bit_length=256) if program_update else key

    def seal(name, data):
        iv = os.urandom(12)
        aes = AESGCM(program if name == "quiz-code.bin" else key)
        return iv + aes.encrypt(iv, gzip.compress(data), name.encode())

    image = seal("demo.svg", b'<svg xmlns="http://www.w3.org/2000/svg" width="24" height="16"/>')
    identity = hashlib.sha256(image).hexdigest()
    bank = {"banks": {"demo.json": {"fixture": "Synthetic private question"}}, "media": {"demo.svg": identity}}
    access = {"format": "atlas-access-v1", "quiz": base64.b64encode(key).decode()}
    if program_update:
        access["program"] = base64.b64encode(program).decode()
    files = {
        "atlas-access.enc.json": json.dumps(encrypt(access, PASSWORD)).encode(),
        "quiz-bank.bin": seal("quiz-bank.bin", json.dumps(bank).encode()),
        "quiz-code.bin": seal("quiz-code.bin", CODE),
    }
    return files, identity, image


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        name = urlsplit(self.path).path.lstrip("/")
        if name not in self.server.files:
            return super().do_GET()
        data = self.server.files[name]
        self.send_response(200)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)


def exercise(browser, server, identity, image, scenario):
    url = f"http://127.0.0.1:{server.server_port}/quiz.html"
    context = browser.new_context(viewport={"width": 360 if scenario != "api" else 1280, "height": 800})
    requests, errors, downloads = [], [], []

    def media(route):
        parsed = urlsplit(route.request.url)
        if not parsed.path.endswith("/" + identity + ".bin"):
            route.abort()
            return
        domains = {"raw.githubusercontent.com", "cdn.jsdelivr.net", "api.github.com"}
        assert parsed.hostname in domains
        downloads.append(parsed.hostname)
        headers = {"Access-Control-Allow-Origin": "*"}
        attempt = len(downloads)
        if attempt == 1 or (scenario == "retry" and attempt <= 3):
            route.fulfill(status=503, headers=headers)
            return
        if scenario == "api" and attempt == 2:
            # A corrupt ciphertext must never become an image; use the next transport.
            route.fulfill(status=200, headers=headers, body=image[:-1] + bytes([image[-1] ^ 1]))
            return
        if parsed.hostname == "api.github.com":
            assert "application/vnd.github.raw+json" in route.request.headers.get("accept", "")
        route.fulfill(status=200, headers=headers, body=image)

    context.route(re.compile(r"^https://"), media)
    page = context.new_page()
    page.set_default_timeout(6000)
    page.on("pageerror", lambda error: errors.append(str(error)))
    context.on("request", lambda request: requests.append(request))
    page.add_init_script("localStorage.setItem('authenticated', 'true')")
    page.goto(url)
    field = page.locator("#atlas-password")
    expect(field).to_be_visible()
    field.fill("incorrect-password-for-test")
    field.press("Enter")
    expect(page.locator("form [role=alert]")).to_contain_text("パスワード")
    assert not any(".bin" in request.url for request in requests)
    assert "Synthetic private question" not in page.content()
    field.fill(PASSWORD)
    field.press("Enter")
    expect(page.locator("#app")).to_contain_text("Synthetic private question")
    img = page.get_by_alt_text("Synthetic diagram")
    retry = page.get_by_role("button", name="画像を再読み込み")
    if scenario == "retry":
        expect(retry).to_have_count(1)
        retry.click()
    expect(img).to_have_js_property("naturalWidth", 24)
    assert img.get_attribute("src").startswith("blob:")
    expect(page.get_by_role("link", name="Zoom")).to_have_attribute("href", img.get_attribute("src"))
    expected = ["raw.githubusercontent.com", "cdn.jsdelivr.net"]
    if scenario in ("api", "retry"):
        expected.append("api.github.com")
    if scenario == "retry":
        expected.append("raw.githubusercontent.com")
    assert downloads == expected, downloads
    expect(retry).to_have_count(0)
    assert not page.evaluate("JSON.stringify(localStorage).includes('Synthetic private question')")
    assert all(req.method == "GET" and PASSWORD not in req.url for req in requests)

    original = server.files["quiz-bank.bin"]
    server.files["quiz-bank.bin"] = original[:-1] + bytes([original[-1] ^ 1])
    page.reload()
    expect(page.locator("#app")).to_contain_text("教材を読み込めませんでした")
    assert "Synthetic private question" not in page.content()
    server.files["quiz-bank.bin"] = original
    page.get_by_role("button", name="再読み込み").click()
    expect(page.locator("#app")).to_contain_text("Synthetic private question")
    study = context.new_page()
    study.goto(url.replace("quiz.html", "study-atlas.html"))
    expect(study.locator("#pageTitle")).to_be_visible()
    page.get_by_role("button", name="ログアウト").click()
    expect(field).to_be_visible()
    expect(study.locator("#atlas-password")).to_be_visible()
    assert not errors, errors
    context.close()


if __name__ == "__main__":
    handler = partial(Handler, directory=ROOT / "web")
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path=os.environ.get("ANKI_QUIZ_CHROMIUM"))
            for scenario, program_update in (("cdn", False), ("api", True), ("retry", True)):
                server.files, identity, image = build(program_update)
                exercise(browser, server, identity, image, scenario)
            browser.close()
        server.shutdown()
    print("Quiz authentication, CDN/API image fallback, integrity, retry and shared logout passed")
