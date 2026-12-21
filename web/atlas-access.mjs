import { importPassword, unlockAccess, fetchPackage } from "./vault.mjs";
import { loadDeviceSession, cacheAccessProof, rememberDevice, forgetDevice } from "./device-session.mjs";

const base = new URL("./", import.meta.url);
const channel = typeof BroadcastChannel === "function"
  ? new BroadcastChannel("anki-atlas-lock:" + base.pathname) : null;

function lock() {
  document.documentElement.hidden = true;
  location.reload();
}

// Only the existing Anki master key can authenticate the small Pages envelope.
// No persistent "logged in" flag or password is used.
export async function requireAccess(title, preload) {
  const root = document.getElementById("atlas-access");
  const readAccess = () => fetchPackage(new URL("atlas-access.enc.json", base), 16384);
  channel?.addEventListener("message", event => {
    if (event.data === "logout") lock();
  });
  window.addEventListener("pagehide", () => { document.documentElement.hidden = true; });
  window.addEventListener("pageshow", event => { if (event.persisted) lock(); });

  let warning = "";
  let access;
  // The small authentication envelope is public ciphertext. Start revalidation
  // while the browser opens IndexedDB. Refresh again for a slow manual sign-in.
  const started = Date.now();
  const pending = readAccess();
  pending.catch(() => {});
  const saved = await loadDeviceSession().catch(() => null);
  if (saved) {
    preload?.();
    try {
      const {value, proof} = await unlockAccess(await pending, saved.key, saved.proof);
      if (proof.key !== saved.proof?.key) void cacheAccessProof(saved.id, proof).catch(() => {});
      access = {access: value, masterKey: saved.key};
    } catch {
      warning = "自動ログインできませんでした。通信状態を確認して再度ログインしてください。";
    }
  }
  if (!access) {
    root.removeAttribute("role");
    root.innerHTML = `<form class="atlas-login" method="post">
      <header><span aria-hidden="true"></span><h1></h1></header>
      <label for="atlas-password">Anki Atlas の閲覧パスワード</label>
      <input id="atlas-password" name="password" type="password" autocomplete="current-password" required>
      <label class="atlas-remember"><input type="checkbox" name="remember" checked>この端末を記憶する</label>
      <small>共用の端末ではチェックを外してください。</small>
      <p role="alert"></p>
      <button type="submit">ログイン</button>
    </form>`;
    root.querySelector("h1").textContent = title;
    root.querySelector("header span").textContent = title === "一問一答クイズ" ? "問" : title[0];
    const form = root.querySelector("form");
    const input = form.elements.password;
    const submit = form.querySelector("button");
    const error = form.querySelector('[role="alert"]');
    error.textContent = warning;
    access = await new Promise(resolve => {
      form.onsubmit = async event => {
        event.preventDefault();
        if (submit.disabled) return;
        submit.disabled = true;
        submit.textContent = "確認しています…";
        error.textContent = "";
        const remember = form.elements.remember.checked;
        const password = input.value;
        input.value = "";
        try {
          const envelope = !saved && Date.now() - started < 60000
            ? await pending.catch(readAccess) : await readAccess();
          let key, result;
          try {
            key = await importPassword(password);
            result = await unlockAccess(envelope, key);
          } catch {
            error.textContent = "閲覧パスワードを確認してください。";
            input.focus();
            return;
          }
          try {
            if (remember) await rememberDevice(key, result.proof);
            else await forgetDevice();
          } catch {
            if (!remember && saved) {
              error.textContent = "保存済みのログインを解除できません。ブラウザーの保存設定を確認してください。";
              return;
            }
            alert("端末を記憶できなかったため、今回はこのページだけでログインします。");
          }
          resolve({access: result.value, masterKey: key});
        } catch {
          error.textContent = "ログイン情報を取得できません。通信状態を確認して再度お試しください。";
        } finally {
          submit.disabled = false;
          submit.textContent = "ログイン";
        }
      };
    });
  }
  return access;
}

export function showApp() {
  const logout = document.querySelector("[data-atlas-logout]");
  logout.addEventListener("click", async () => {
    logout.disabled = true;
    try {
      await forgetDevice();
    } catch {
      logout.disabled = false;
      alert("端末のログイン情報を削除できませんでした。ブラウザーの保存設定を確認してください。");
      return;
    }
    channel?.postMessage("logout");
    lock();
  });
  document.body.removeAttribute("data-locked");
  document.getElementById("atlas-access").remove();
}
