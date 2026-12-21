import { mountAnkiQuiz } from "./anki-quiz.mjs?v=4";
import { renderCardHTML } from "./card-html.mjs";
import { observeCardMedia } from "./card-media.mjs";
import { loadDeviceKey, forgetDevice } from "./device-session.mjs";
import { configureReviewToken } from "./review-auto.mjs?v=4";
import { importPassword, decryptPackage, fetchPackage, createMediaURLs, revokeMediaURLs } from "./vault.mjs";

const assetURL = (name) => new URL(name, import.meta.url).href;
const channel = typeof BroadcastChannel === "function"
  ? new BroadcastChannel("anki-atlas-lock:" + new URL("./", import.meta.url).pathname) : null;
let key;
let active;

// Only the initial view may consume this encrypted package. Explicit refresh
// and sync checks always fetch a fresh snapshot.
const snapshotURL = assetURL("snapshot.enc.json");
const firstURL = typeof DecompressionStream === "function" &&
  document.querySelector('meta[name="anki-atlas-startup"]')?.content === "gzip"
    ? assetURL("snapshot-startup.enc.json") : snapshotURL;
let preload;
function discardPreload() {
  if (!preload) return;
  clearTimeout(preload.timer);
  preload.controller.abort();
  preload = null;
}

export function preloadIntegratedAnki() {
  if (preload || active) return;
  const controller = new AbortController();
  const ttl = 5 * 60_000;
  const entry = { controller, expires: Date.now() + ttl };
  preload = entry;
  entry.timer = setTimeout(discardPreload, ttl);
  entry.task = fetchPackage(firstURL, undefined, {
    signal: controller.signal, priority: "low",
  }).catch(() => {
    if (preload === entry) discardPreload();
    return null;
  });
}

async function initialPackage() {
  if (preload && Date.now() >= preload.expires) discardPreload();
  const entry = preload;
  if (entry) {
    clearTimeout(entry.timer);
    preload = null;
    const data = await entry.task;
    if (data) return data;
  }
  if (firstURL !== snapshotURL) {
    try { return await fetchPackage(firstURL, undefined, { cache: "no-cache" }); }
    catch { /* A Pages update may still be in progress. */ }
  }
  return fetchPackage(snapshotURL);
}

function element(tag, text) {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  return el;
}

export function mountIntegratedAnki(root, mode, signal, sessionKey) {
  let media = new Map();
  let stopMedia;
  let quizLifecycle;
  let revision = 0;
  const live = () => !signal.aborted && root.isConnected;
  const status = element("p");
  status.setAttribute("role", "status");
  const view = element("div");
  const controls = element("div");
  controls.className = "integrated-anki-controls";
  root.replaceChildren(status, controls, view);
  const release = () => {
    revision++;
    quizLifecycle?.abort();
    stopMedia?.();
    revokeMediaURLs(media);
    media = new Map();
    view.replaceChildren();
  };
  const lock = () => { key = null; release(); if (live()) login(); };
  active = lock;
  signal.addEventListener("abort", () => { release(); if (active === lock) active = null; }, { once: true });

  function login(message = "") {
    status.textContent = message;
    controls.replaceChildren();
    const form = element("form");
    form.className = "panel stack";
    const password = element("input");
    password.type = "password";
    password.required = true;
    password.autocomplete = "current-password";
    const label = element("label", "Anki Atlasの閲覧パスワード");
    label.append(password);
    const submit = element("button", "Ankiに接続");
    submit.className = "primary";
    form.append(label, submit);
    form.onsubmit = async (event) => {
      event.preventDefault();
      submit.disabled = true;
      const value = password.value;
      password.value = "";
      try { await open(await importPassword(value)); }
      catch { if (live()) login("Ankiに接続できませんでした。閲覧パスワードと通信状態を確認してください。"); }
    };
    view.replaceChildren(form);
  }

  async function open(candidate, refreshData = false) {
    if (!live()) return;
    release();
    const attempt = revision;
    status.textContent = "Ankiのカードを読み込み中…";
    const encrypted = await (refreshData ? fetchPackage(snapshotURL) : initialPackage());
    if (!live() || revision !== attempt) return;
    const snapshot = await decryptPackage(encrypted, candidate);
    if (!live() || revision !== attempt) return;
    const urls = await createMediaURLs(snapshot, candidate, assetURL);
    if (!live() || revision !== attempt) { revokeMediaURLs(urls); return; }
    key = candidate;
    media = urls;
    status.textContent = "";
    const refresh = element("button", "Ankiデータを更新");
    const logout = element("button", "Ankiからログアウト");
    refresh.className = logout.className = "secondary";
    refresh.onclick = () => open(candidate, true).catch(() => {
      if (live() && key === candidate) status.textContent = "Ankiデータを更新できませんでした。";
    });
    logout.onclick = async () => {
      try { await forgetDevice(); }
      catch { status.textContent = "端末のログイン情報を解除できませんでした。"; return; }
      lock();
      channel?.postMessage("logout");
    };
    controls.replaceChildren(refresh);
    if (!sessionKey) controls.append(logout);
    if (mode === "stats") {
      const settings = element("details");
      settings.append(element("summary", "Ankiへの送信設定"));
      const form = element("form");
      const label = element("label", "GitHubトークン（anki-synchronizerのIssues読み書き用）");
      const token = element("input");
      token.type = "password";
      token.autocomplete = "off";
      token.required = true;
      label.append(token);
      const save = element("button", "送信設定を保存");
      form.append(label, save);
      form.onsubmit = async (event) => {
        event.preventDefault();
        const value = token.value.trim();
        token.value = "";
        save.disabled = true;
        try { await configureReviewToken(candidate, value); await open(candidate, true); if (live() && key === candidate) status.textContent = "Ankiへの送信設定を保存しました。"; }
        catch (error) { status.textContent = error.message; }
        finally { save.disabled = false; }
      };
      settings.append(form);
      controls.append(settings);
    }
    quizLifecycle = new AbortController();
    mountAnkiQuiz(view, {
      snapshot, key: candidate, mode, autoSync: true, signal: quizLifecycle.signal,
      standardAnswer: Boolean(sessionKey),
      isCurrent: () => live() && revision === attempt && key === candidate,
      cardHTML: (card, side) => renderCardHTML(card, side, urls),
      bindMedia: () => {
        stopMedia?.();
        urls.isImageInUse = (id) => [...view.querySelectorAll("img")].some(img => img.dataset.mediaKey === id);
        urls.prune?.();
        stopMedia = observeCardMedia(view, urls, () => live() && revision === attempt);
      },
      notify: (message) => { status.textContent = message; },
    });
  }

  void (async () => {
    try {
      const candidate = sessionKey ?? key ?? await loadDeviceKey();
      if (!live()) return;
      if (candidate) await open(candidate);
      else login();
    } catch { if (live()) login("再接続するには閲覧パスワードを入力してください。"); }
  })();
}

channel?.addEventListener("message", (event) => {
  if (event.data !== "logout") return;
  discardPreload();
  key = null;
  active?.();
});
window.addEventListener("pagehide", () => {
  discardPreload();
  key = null;
  active?.();
});
