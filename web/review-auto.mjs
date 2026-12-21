import { encryptData, decryptData } from "./vault.mjs";
import { reviewRequest, TAG_REPOSITORY, REVIEW_TITLE } from "./tag-queue.mjs";

const SLOT = `atlas-review-auto:v1:${new URL("./", import.meta.url).pathname}`;
const API = `https://api.github.com/repos/${TAG_REPOSITORY}/issues`;
const lockName = SLOT + ":lock";

async function locked(fn) {
  if (!navigator.locks) throw new Error("このブラウザーでは送信の重複防止を利用できません。");
  return navigator.locks.request(lockName, {mode: "exclusive"}, fn);
}
async function read(key) {
  const encoded = localStorage.getItem(SLOT);
  if (!encoded) return {token: null, pending: {}};
  const data = await decryptData(JSON.parse(encoded), key);
  if (data?.format !== "anki-atlas-review-auto" || data.version !== 1 ||
      typeof data.pending !== "object" || !data.pending || Array.isArray(data.pending) ||
      (data.token !== null && typeof data.token !== "string")) throw new Error("送信設定を読み込めません。");
  return data;
}
async function save(key, data) {
  localStorage.setItem(SLOT, JSON.stringify(await encryptData({format: "anki-atlas-review-auto", version: 1, ...data}, key)));
}
function headers(token) {
  return {Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "Content-Type": "application/json", "X-GitHub-Api-Version": "2022-11-28"};
}
export async function configureReviewToken(key, token) {
  if (typeof token !== 'string' || !/^[\x21-\x7e]{20,255}$/.test(token)) throw new Error("GitHubトークンの形式を確認してください。");
  let response;
  try {
    response = await fetch("https://api.github.com/user", {headers: headers(token), redirect: "error", cache: "no-store"});
  } catch {
    throw new Error("GitHubに接続できません。通信状態を確認してください。");
  }
  if (!response.ok || (await response.json()).login?.toLowerCase() !== TAG_REPOSITORY.split('/')[0].toLowerCase())
    throw new Error("リポジトリ所有者のGitHubトークンを確認してください。");
  // A successful login alone does not establish repository Issues access.
  try {
    response = await fetch(API + "?per_page=1", {
      headers: headers(token), redirect: "error", cache: "no-store",
    });
  } catch {
    throw new Error("リポジトリのIssueへの接続を確認できません。通信状態を確認してください。");
  }
  if (!response.ok)
    throw new Error("このトークンではリポジトリのIssueを読めません。対象リポジトリと権限を確認してください。");
  // Read access does not establish Issues or Actions write permission.
  await locked(async () => { const data = await read(key); data.token = token; await save(key, data); });
}
export async function removeReviewToken(key) {
  await locked(async () => { const data = await read(key); data.token = null; await save(key, data); });
}
export async function clearReviewGuards(key) {
  await locked(async () => { const data = await read(key); data.pending = {}; await save(key, data); });
}
export async function requestAnkiSync(key) {
  const data = await locked(() => read(key));
  if (!data.token) throw new Error("接続・設定でGitHubトークンを設定してください。手動同期にはActions: Read and writeが必要です。");
  let response;
  try {
    response = await fetch(`https://api.github.com/repos/${TAG_REPOSITORY}/actions/workflows/ankiweb-refresh.yml/dispatches`, {
      method: "POST", headers: headers(data.token), redirect: "error", cache: "no-store",
      body: JSON.stringify({ref: "main", inputs: {source: "ankiweb", discard_previous: "false"}}),
    });
  } catch {
    throw new Error("同期の開始を確認できません。GitHub Actionsを確認してから再試行してください。");
  }
  if (response.status === 403 || response.status === 404)
    throw new Error("同期を開始できません。GitHubトークンにActions: Read and writeを追加してください。");
  if (response.status !== 204)
    throw new Error(`同期の開始を確認できません（HTTP ${response.status}）。GitHub Actionsを確認してください。`);
}
export async function loadHiddenReviews(key) {
  const data = await read(key);
  return new Map(Object.entries(data.pending)
    .filter(([, entry]) => entry?.hide === true && typeof entry.version === "string")
    .map(([id, entry]) => [Number(id), entry.version]));
}
export async function loadReviewStatus(key) {
  const data = await locked(() => read(key));
  return {
    configured: Boolean(data.token),
    pending: new Map(Object.entries(data.pending).map(([id, entry]) => [Number(id), entry.version])),
    quizAttempts: new Set([...Object.keys(data.quizAttempts ?? {}), ...Object.keys(data.outbox ?? {})]),
  };
}

export async function submitAutomaticReview(key, card, rating, { quizEventId, isCurrent = () => true } = {}) {
  return locked(async () => {
    const data = await read(key), id = String(card.id);
    if (!data.token) throw new Error("接続・設定で回答の自動送信を設定してください。");
    if (data.pending[id]?.version === card.review_version) throw new Error("このカードの回答は送信済みか確認待ちです。Ankiの履歴と更新を確認してください。");
    const quizKey = id + ":" + card.review_version;
    if (data.outbox?.[quizKey]) throw new Error("このカード版の回答はすでに同期キューにあります。");
    if (quizEventId && data.quizAttempts?.[quizKey])
      throw new Error("このカード版はクイズから送信を試行済みです。Ankiの履歴と更新を確認してください。");
    const payload = {format: "anki-atlas-review", version: 1, request_id: quizEventId ?? crypto.randomUUID(), card_id: card.id, review_version: card.review_version, rating};
    const encrypted = JSON.stringify(await encryptData(payload, key));
    const request = reviewRequest(encrypted);
    if (!isCurrent()) throw new Error("クイズを開き直してください。");
    const existing = data.pending[id];
    data.pending[id] = {version: card.review_version, request_id: payload.request_id};
    if (quizEventId) (data.quizAttempts ??= {})[quizKey] = quizEventId;
    await save(key, data);
    if (!isCurrent()) {
      if (existing) data.pending[id] = existing;
      else delete data.pending[id];
      if (quizEventId) delete data.quizAttempts[quizKey];
      await save(key, data);
      throw new Error("クイズを開き直してください。");
    }
    let response;
    try {
      response = await fetch(API, {method: "POST", headers: headers(data.token), redirect: "error", body: JSON.stringify({title: REVIEW_TITLE, body: request.body})});
    } catch {
      throw new Error("送信結果を確認できません。GitHubのIssuesを確認し、自動で再送しないでください。");
    }
    if (!response.ok) {
      // GitHub rejected the request; no issue was created. Retain the guard on
      // server errors, whose outcome can be ambiguous.
      if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) {
        if (existing) data.pending[id] = existing;
        else delete data.pending[id];
        if (quizEventId) delete data.quizAttempts[quizKey];
        await save(key, data);
        throw new Error(`GitHubに送信できませんでした（HTTP ${response.status}）。設定を確認してください。`);
      }
      throw new Error("送信結果を確認できません。GitHubのIssuesを確認し、自動で再送しないでください。");
    }
    if (rating === "good" || rating === "easy") {
      data.pending[id].hide = true;
      try { await save(key, data); } catch { return {hiddenSaved: false}; }
    }
    return {hiddenSaved: true};
  });
}

// The encrypted store and Web Lock are shared by Quiz and Atlas on the same
// origin. A revision is a one-shot operation even if two tabs assign different IDs.
const revisionKey = (id, version) => String(id) + ":" + version;
const uncertain = "送信結果が不明です。Ankiの履歴を確認してください。自動では再送しません。";
const safeReject = new Set([400, 401, 403, 404, 422]);
const publicEntry = ({body, ...entry}) => ({
  ...entry,
  status: entry.status === "sending" ? "unknown" : entry.status,
  ...(entry.status === "sending" ? {message: uncertain} : {}),
});

const entriesIn = (d, scope) => Object.values(d.outbox ?? {}).filter(entry => !scope || entry.scope === scope);

export async function loadQuizReviewOutbox(key, {scope} = {}) {
  return locked(async () => {
    const d = await read(key);
    return {configured: Boolean(d.token), entries: entriesIn(d, scope).map(publicEntry)};
  });
}

export async function enqueueQuizReview(key, card, rating, {quizEventId, isCurrent = () => true, scope = null} = {}) {
  if (!Number.isSafeInteger(card?.id) || card.id <= 0 || !/^[a-f0-9]{64}$/.test(card.review_version ?? "") ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(quizEventId ?? "") ||
      !["again","hard","good","easy"].includes(rating)) throw new Error("このカード版の回答を同期できません。");
  return locked(async () => {
    const d = await read(key);
    if (!isCurrent()) throw new Error("クイズを開き直してください。");
    const id = revisionKey(card.id, card.review_version);
    const entries = (d.outbox ??= {});
    if (entries[id]) return {...publicEntry(entries[id]), duplicate: true};
    const prior = Object.values(entries).find(e => e.eventId === quizEventId);
    if (prior) return {...publicEntry(prior), duplicate: true};
    if (d.quizAttempts?.[id] || d.pending[card.id]?.version === card.review_version)
      return {status: "unknown", duplicate: true, message: uncertain};
    const encrypted = await encryptData({format:"anki-atlas-review",version:1, request_id:quizEventId,
      card_id:card.id, review_version:card.review_version, rating}, key);
    if (!isCurrent()) throw new Error("クイズを開き直してください。");
    entries[id] = {cardId:card.id, version:card.review_version, eventId:quizEventId, rating,
      status:"queued", scope, body:reviewRequest(JSON.stringify(encrypted)).body};
    await save(key,d);
    return publicEntry(entries[id]);
  });
}

export async function flushQuizReviews(key, {isCurrent = () => true, cardVersions, scope} = {}) {
  return locked(async () => {
    const d = await read(key);
    for (const entry of entriesIn(d, scope)) {
      if (!isCurrent()) break;
      if (entry.status === "sending") {
        // Reload after a crash: the HTTP request might already have reached GitHub.
        entry.status = "unknown"; entry.message = uncertain;
        await save(key,d);
      }
      if (!["queued","blocked"].includes(entry.status)) continue;
      if (!(cardVersions instanceof Map)) continue;
      if (cardVersions.get(entry.cardId) !== entry.version) {
        entry.status = "stale"; entry.message = "Anki側のカードが更新されたため、以前の回答は送信しません。";
        await save(key,d);
        continue;
      }
      if (d.pending[entry.cardId]?.version === entry.version) {
        entry.status = "unknown"; entry.message = uncertain;
        await save(key,d);
        continue;
      }
      if (!d.token || navigator.onLine === false) break;
      // The exact encrypted body survives reload and known (nonaccepted) retries.
      entry.status = "sending"; delete entry.message;
      await save(key,d);
      if (!isCurrent() || navigator.onLine === false) {
        entry.status = "queued"; await save(key,d); break;
      }
      try {
        const r = await fetch(API,{method:"POST",headers:headers(d.token),redirect:"error",cache:"no-store",
          body:JSON.stringify({title:REVIEW_TITLE,body:entry.body})});
        if (r.status === 201) {
          entry.status = "submitted";
          d.pending[entry.cardId] = {version:entry.version,request_id:entry.eventId,
            hide: entry.rating === "good" || entry.rating === "easy"};
          (d.quizAttempts ??= {})[revisionKey(entry.cardId,entry.version)] = entry.eventId;
        } else if (safeReject.has(r.status)) {
          entry.status = "blocked"; entry.message = `GitHubに受理されませんでした（HTTP ${r.status}）。接続設定を確認してください。`;
        } else {
          entry.status = "unknown"; entry.message = uncertain;
        }
      } catch {
        entry.status = "unknown"; entry.message = uncertain;
      }
      await save(key,d);
      if (entry.status !== "submitted") break;
    }
    return {configured:Boolean(d.token), entries:entriesIn(d, scope).map(publicEntry)};
  });
}

/** GET only, for the two same-repository collections used by the shared review view. */
export async function fetchReviewFeed(key, input, options = {}) {
  const url = new URL(input);
  if (url.username || url.password || url.hash ||
      ![API, API + "/comments"].includes(url.origin + url.pathname) ||
      (options.method || "GET").toUpperCase() !== "GET" || options.body != null)
    throw new Error("回答の取得先が正しくありません。");
  const h = new Headers(options.headers);
  h.delete("Authorization");
  h.set("Accept", "application/vnd.github+json");
  h.set("X-GitHub-Api-Version", "2022-11-28");
  let token;
  try { token = (await read(key)).token; } catch { /* an unlocked snapshot may be read without an owner token */ }
  if (token) h.set("Authorization", "Bearer " + token);
  const fetchOptions = {method: "GET", headers: h, signal: options.signal, cache: "no-store",
    credentials: "omit", redirect: "error", referrerPolicy: "no-referrer"};
  const result = await fetch(url, fetchOptions);
  if (token && result.status === 401) {
    h.delete("Authorization");
    return fetch(url, fetchOptions);
  }
  return result;
}
