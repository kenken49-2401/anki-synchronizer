import { combineReviewMarks } from './anki-practice-tools.mjs?v=1';
const contents = 'https://api.github.com/repos/kenken49-2401/review-test-app/contents/';
const api = contents + 'anki-atlas-history.json';
const ordinary = contents + 'history.json';
const MAX_RESPONSE = 2_000_000;
const MAX_UPLOAD = 950_000;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const branch = 'study-history';
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function encode(bytes) {
  return btoa(Array.from(bytes, value => String.fromCharCode(value)).join(''));
}

function decode(value) {
  return Uint8Array.from(atob(value), character => character.charCodeAt(0));
}

async function encryptionKey(recoveryKey) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(recoveryKey)) {
    throw new Error('復号キーの形式を確認してください。');
  }
  return crypto.subtle.importKey('raw', decode(recoveryKey.replaceAll('-', '+').replaceAll('_', '/') + '='),
    'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function encryptHistory(history, recoveryKey) {
  const key = await encryptionKey(recoveryKey);
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, encoder.encode(JSON.stringify(history)));
  return { version: 1, nonce: encode(nonce), data: encode(new Uint8Array(data)) };
}

export async function decryptHistory(file, recoveryKey) {
  const key = await encryptionKey(recoveryKey);
  let history;
  try {
    if (file.version !== 1 || typeof file.data !== 'string' || file.data.length > MAX_RESPONSE || typeof file.nonce !== 'string' || file.nonce.length !== 16) throw new Error();
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(file.nonce) }, key, decode(file.data));
    history = JSON.parse(decoder.decode(plain));
  } catch {
    throw new Error('成績を復号できません。復号キーを確認してください。');
  }
  return history;
}

const atlasSessionKey = "anki-atlas:github-session:v1";
const sessionKey = "review-test-app:github-session:v1";
const validSettings = config => /^[\x21-\x7e]{20,255}$/.test(config?.token ?? "")
  && /^[A-Za-z0-9_-]{43}$/.test(config?.recoveryKey ?? "");
const object = x => !!x && typeof x === 'object' && !Array.isArray(x);
const validScope = key => {
  try {
    const parts = JSON.parse(key);
    return Array.isArray(parts) && parts.length === 2 &&
      parts.every(p => typeof p === 'string' && p.length <= 300);
  } catch { return false; }
};

export function quizCloudSettings() {
  for (const k of [atlasSessionKey, sessionKey]) {
    try {
      const config = JSON.parse(sessionStorage.getItem(k));
      if (validSettings(config)) return config;
    } catch {}
  }
  return null;
}

async function boundedJSON(response) {
  const reader = response.body.getReader();
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const {value,done} = await reader.read();
      if (done) break;
      length += value.length;
      if (length > MAX_RESPONSE) {
        await reader.cancel();
        throw new Error('GitHubの成績ファイルが大きすぎます。');
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const body = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.length; }
  return JSON.parse(decoder.decode(body));
}

async function loadContents(response, settings) {
  const file = await boundedJSON(response);
  if (!/^[0-9a-f]{40,64}$/i.test(file.sha) || file.encoding !== 'base64' ||
      typeof file.content !== 'string' || file.content.length > MAX_RESPONSE)
    throw new Error('GitHubの成績ファイルの形式が違います。');
  const envelope = JSON.parse(decoder.decode(decode(file.content)));
  return { sha: file.sha, snapshot: await decryptHistory(envelope, settings.recoveryKey) };
}

const readOptions = settings => ({
  headers: {Authorization:'Bearer ' + settings.token, Accept:'application/vnd.github+json'},
  cache:'no-store', redirect:'error',
});

async function verifyOrdinaryHistory(settings, fetcher, signal) {
  const response = await fetcher(ordinary + '?ref=' + branch, {...readOptions(settings), signal});
  if (!response.ok) throw new Error('一問一答クイズのGitHub成績を読めません（' + response.status + '）。');
  const {snapshot} = await loadContents(response, settings);
  if (snapshot?.version !== 1 || !object(snapshot.paper) || !object(snapshot.devices))
    throw new Error('一問一答クイズの成績ファイルの形式が違います。');
}

export async function configureQuizCloud(settings, fetcher = fetch, signal) {
  if (!validSettings(settings)) throw new Error('GitHubトークンと復号キーの形式を確認してください。');
  await verifyOrdinaryHistory(settings, fetcher, signal);
  signal?.throwIfAborted();
  sessionStorage.setItem(atlasSessionKey, JSON.stringify(settings));
}

export function publicEvents(events) {
  return Object.fromEntries(Object.entries(events).map(([id, {cardId, answeredAt, correct, elapsedMs, needsReview}]) =>
    [id, {id, cardId, answeredAt, correct, elapsedMs, ...(needsReview ? {needsReview: true} : {})}]));
}

const emptyAtlas = () => ({format:'anki-atlas-history',version:1,scopes:{}});
function validateAtlas(value) {
  const fail = () => { throw new Error('GitHubのAnki演習成績ファイルの形式が違います。'); };
  if (value?.format !== 'anki-atlas-history' || value.version !== 1 || !object(value.scopes)) fail();
  const scopes = Object.entries(value.scopes);
  if (scopes.length > 100) fail();
  let eventCount = 0;
  for (const [scope, devices] of scopes) {
    if (!validScope(scope) || !object(devices) || Object.keys(devices).length > 300) fail();
    for (const [id, events] of Object.entries(devices)) {
      if (!uuid.test(id) || !object(events)) fail();
      for (const [id, e] of Object.entries(events)) {
        if (++eventCount > 30000 || !uuid.test(id) || !object(e) || id !== e.id ||
            !Number.isSafeInteger(e.cardId) || e.cardId <= 0 || typeof e.correct !== 'boolean' ||
            !Number.isSafeInteger(e.answeredAt) || e.answeredAt <= 0 ||
            (e.needsReview !== undefined && (e.needsReview !== true || e.correct)) ||
            !Number.isSafeInteger(e.elapsedMs) || e.elapsedMs < 0) fail();
      }
    }
  }
  if (value.reviewMarks !== undefined) {
    if (!object(value.reviewMarks) || Object.keys(value.reviewMarks).length > 100) fail();
    let marks = 0;
    for (const [scope, devices] of Object.entries(value.reviewMarks)) {
      if (!validScope(scope) || !object(devices) || Object.keys(devices).length > 300) fail();
      for (const [device, entries] of Object.entries(devices)) {
        if (!uuid.test(device) || !object(entries)) fail();
        for (const [id, mark] of Object.entries(entries)) {
          if (++marks > 30000 || !/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)) ||
              !object(mark) || typeof mark.marked !== 'boolean' ||
              !Number.isSafeInteger(mark.updatedAt) || mark.updatedAt <= 0) fail();
        }
      }
    }
  }
  return value;
}

export async function syncAtlasHistory(settings, scope, id, getLocal, fetcher = fetch, signal, getMarks) {
  if (!validSettings(settings) || !validScope(scope) || !uuid.test(id)) throw new Error('同期の設定が無効です。');
  const options = {...readOptions(settings), signal};
  for (let attempt = 0; attempt < 3; attempt++) {
    signal?.throwIfAborted();
    const response = await fetcher(api + '?ref=' + branch, options);
    const missing = response.status === 404;
    if (!response.ok && !missing) throw new Error('GitHubの成績を読み込めません（' + response.status + '）。');
    const file = missing ? {snapshot:emptyAtlas()} : await loadContents(response, settings);
    const snapshot = validateAtlas(file.snapshot);
    const devices = snapshot.scopes[scope] ??= {};
    const mine = publicEvents(await getLocal());
    const remote = Object.assign({}, ...Object.entries(devices)
      .filter(([device]) => device !== id).map(([, records]) => publicEvents(records)));
    const marks = getMarks ? await getMarks() : null;
    const scopeMarks = snapshot.reviewMarks?.[scope] ?? {};
    const remoteMarks = getMarks
      ? combineReviewMarks(...Object.entries(scopeMarks).filter(([device]) => device !== id).map(([, flags]) => flags))
      : null;
    const result = getMarks ? {events: remote, reviewMarks: remoteMarks} : remote;
    const marksChanged = getMarks && JSON.stringify(scopeMarks[id] ?? {}) !== JSON.stringify(marks ?? {});
    if (JSON.stringify(devices[id] ?? {}) === JSON.stringify(mine) && !marksChanged) return result;
    if (missing) await verifyOrdinaryHistory(settings, fetcher, signal);
    signal?.throwIfAborted();
    devices[id] = mine;
    if (marksChanged) {
      snapshot.reviewMarks ??= {};
      snapshot.reviewMarks[scope] ??= {};
      snapshot.reviewMarks[scope][id] = marks;
    }
    validateAtlas(snapshot);
    const encrypted = await encryptHistory(snapshot, settings.recoveryKey);
    const content = encoder.encode(JSON.stringify(encrypted) + '\n');
    if (content.length > MAX_UPLOAD) throw new Error('Anki演習成績がGitHub同期の上限に達しました。');
    signal?.throwIfAborted();
    const written = await fetcher(api, {
      method:'PUT', redirect:'error', signal, headers:{...options.headers, 'Content-Type':'application/json'},
      body:JSON.stringify({message:'Sync encrypted Anki quiz history', branch,
        ...(file.sha ? {sha:file.sha} : {}), content:encode(content)}),
    });
    if (written.ok) return result;
    if (written.status !== 409 && !(missing && written.status === 422))
      throw new Error('GitHubに成績を保存できません（' + written.status + '）。');
  }
  throw new Error('同期が別の端末と重なりました。');
}
