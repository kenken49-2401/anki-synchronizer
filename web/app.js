import {createSharedReviewReader, selectSharedReview} from "./shared-review-overlay.mjs";
import { initialSnapshot } from "./anki-startup.mjs";
import { renderCardHTML } from "./card-html.mjs";
import {
  importPassword,
  decryptPackage,
  fetchPackage,
  createMediaURLs,
  revokeMediaURLs,
  encryptData,
  decryptData,
  MAX_PACKAGE,
} from "./vault.mjs";
import {
  stageTags,
  tagPayload,
  validateChanges,
  withTagChanges,
} from "./tags.mjs";
import {
  rememberDevice,
  loadDeviceKey,
  forgetDevice,
} from "./device-session.mjs";
import { renderAnkiInsights, bindAnkiInsights } from "./anki-insights.mjs";
import { createNoteEditor } from "./note-editor.mjs";
import { noteFingerprint } from "./note-edits.mjs";
import { watchUpdates } from "./updates.mjs";
import { observeCardMedia } from "./card-media.mjs";
import { mountAnkiQuiz } from "./anki-quiz.mjs?v=15-skip";
import { clearReviewGuards, configureReviewToken, loadHiddenReviews, removeReviewToken, requestAnkiSync, enqueueQuizReview, flushQuizReviews, loadQuizReviewOutbox } from "./review-auto.mjs?v=4";
import {
  tagRequest,
  noteRequest,
  unconfirmedTags,
  TAG_REPOSITORY,
} from "./tag-queue.mjs";
import {
  summarize,
  filterCards,
  percent,
  minutes,
  dayKey,
  dayRange,
  deckTree,
  groupCards,
  ankiStatistics,
} from "./stats.mjs";

const $ = (s) => document.querySelector(s);
const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const paths = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  cards:
    '<rect x="6" y="6" width="15" height="15" rx="3"/><path d="M16 3H6a3 3 0 0 0-3 3v10M10 11h7m-7 5h4"/>',
  chart: '<path d="M4 3v17h17M8 15v-4m5 4V7m5 8v-6"/>',
  settings:
    '<path d="m9 3 1 3h4l1-3 3 2-1 3 2 3 3 1v4l-3 1-2 3-3-1-3 2-2-3-3-1v-4l3-1 2-3-1-3Z"/><circle cx="12" cy="12" r="3"/>',
  arrow: '<path d="M5 12h14m-5-5 5 5-5 5"/>',
  refresh:
    '<path d="M20 7v5h-5M4 17v-5h5M6 6a8 8 0 0 1 13 4M5 14a8 8 0 0 0 13 4"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  tag: '<path d="M3 3h8l10 10-8 8L3 11V3Z"/><circle cx="7.5" cy="7.5" r="1"/>',
  chevron: '<path d="m9 5 7 7-7 7"/>',
  cloud:
    '<path d="M7 18a5 5 0 1 1 .4-9.98A6 6 0 0 1 19 9a4.5 4.5 0 0 1-.5 9M12 21V11m-4 4 4-4 4 4"/>',
  download: '<path d="M12 3v12m-4-4 4 4 4-4M4 16v5h16v-5"/>',
  book: '<path d="M12 6c-3-3-7-3-10-2v15c3-1 7-1 10 2 3-3 7-3 10-2V4c-3-1-7-1-10 2Zm0 0v15"/>',
  flame:
    '<path d="M13 3c2 5-1 5 2 9 1-2 2-3 3-3 4 5 2 12-6 12-9 0-10-9-5-14 0 4 2 4 3 5 2-3 0-5 3-9Z"/>',
  out: '<path d="M9 5H4v14h5m6-11 4 4-4 4m-7-4h11"/>',
  calendar:
    '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 11h18m-13 4h2m4 0h2"/>',
};
const icon = (name, size = 20) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.cards}</svg>`;
const views = {
  overview: "学習ダッシュボード",
  cards: "タグ別カード",
  quiz: "演習モード",
  insights: "学習の記録",
  settings: "接続・設定",
};

const quizEmbed = new URLSearchParams(location.search).get("embed") === "quiz";
if (quizEmbed) document.documentElement.classList.add("quiz-embed");
const sessionChannel = typeof BroadcastChannel === "function" ?
  new BroadcastChannel("anki-atlas-lock:" + new URL("./", document.baseURI).pathname) : null;

const state = {
  demo: new URLSearchParams(location.search).get("demo") === "1",
  snapshot: null,
  stats: null,
  view: location.hash.slice(1) || (quizEmbed ? "quiz" : "overview"),
  tag: "",
  query: "",
  decks: [],
  deviceRemembered: false,
  sort: "default",
  groupBy: ["none", "deck", "folder", "added"].includes(
    localStorage.getItem("atlas-grouping"),
  )
    ? localStorage.getItem("atlas-grouping")
    : "none",
  includeSubdecks: localStorage.getItem("atlas-subdecks") !== "false",
  page: 0,
  dueOnly: false,
  syncRequested: false,
  hiddenReviews: new Map(),
  timezone: localStorage.getItem("atlas-timezone") || "Asia/Tokyo",
  expanded: new Set(),
  busy: false,
  masterKey: null,
  mediaURLs: new Map(),
  baseSnapshot: null,
  tagChanges: new Map(),
  tagBusy: false,
  tagStorageError: false,
  tagRecoveryError: false,
  tagStoredVersion: null,
  studyDays: 30,
};
try {
  new Intl.DateTimeFormat("ja-JP", { timeZone: state.timezone });
} catch {
  state.timezone = "Asia/Tokyo";
}

const noteEditor = createNoteEditor({
  snapshot: () => state.baseSnapshot,
  media: () => state.mediaURLs,
  key: () => state.masterKey,
  demo: () => state.demo,
  tagPending: (id) => state.tagChanges.has(id),
  onChange: () => {
    if (state.baseSnapshot) {
      const y = scrollY;
      shell();
      window.scrollTo(0, y);
    }
  },
  notify: toast,
  send: () => openTagQueue("notes"),
});

async function demoSnapshot() {
  const seed = [
    [
      "生理学::循環",
      "心拍出量を決める2つの要素は？",
      "心拍出量（CO）＝ 1回拍出量（SV）× 心拍数（HR）。安静時の目安は約5 L/分。",
      "医学",
    ],
    [
      "生理学::循環",
      "Frank–Starlingの法則とは？",
      "生理的な範囲で、心室の拡張末期容積が増えるほど、心筋の収縮力と1回拍出量が増加する。",
      "医学",
    ],
    [
      "生理学::循環",
      "血圧を規定する主な因子は？",
      "平均動脈圧 ≒ 心拍出量 × 総末梢血管抵抗。",
      "医学",
    ],
    [
      "生理学::呼吸",
      "肺胞でガス交換が起こる原理は？",
      "肺胞と毛細血管の間の分圧差による拡散。酸素は血液へ、二酸化炭素は肺胞へ移動する。",
      "医学",
    ],
    [
      "生理学::呼吸",
      "サーファクタントの役割は？",
      "肺胞表面の表面張力を低下させ、特に小さな肺胞の虚脱を防ぐ。II型肺胞上皮細胞から分泌される。",
      "医学",
    ],
    [
      "解剖学::神経",
      "副交感神経の主な神経伝達物質は？",
      "節前線維・節後線維ともにアセチルコリン。節後の標的器官では主にムスカリン受容体に作用する。",
      "医学",
    ],
    [
      "解剖学::神経",
      "海馬が主に関わる記憶は？",
      "新しいエピソード記憶や空間記憶の形成に関わる。",
      "医学",
    ],
    [
      "英語::語彙",
      "consolidate",
      "まとめる、強化する、定着させる。例：Sleep helps consolidate memories.",
      "英語",
    ],
    [
      "英語::語彙",
      "a little / little の違いは？",
      "a little：少しある（肯定的）。little：ほとんどない（否定的）。どちらも不可算名詞に使う。",
      "英語",
    ],
    [
      "英語::表現",
      "「少しずつ、着実に」を英語で？",
      "Slowly but surely. / One step at a time.",
      "英語",
    ],
    [
      "生化学::代謝",
      "解糖系が行われる場所は？",
      "細胞質基質。グルコース1分子からピルビン酸2分子が生成される。",
      "医学",
    ],
    [
      "生化学::代謝",
      "クエン酸回路が行われる場所は？",
      "ミトコンドリアのマトリックス（基質）。",
      "医学",
    ],
  ];
  seed.unshift(
    [
      "化学::高分子",
      "エチレンが付加重合すると何になる？",
      "ポリエチレン。二重結合が開いて鎖状につながる。",
      "化学",
    ],
    [
      "化学::高分子",
      "ポリエステルの主鎖に含まれる結合は？",
      "エステル結合（−CO−O−）。",
      "化学",
    ],
  );
  const cards = seed.map(([tag, front, back, deck], i) => ({
    id: 1000 + i,
    note_id: 2000 + i,
    deck:
      deck === "医学"
        ? `医学::${tag.split("::")[0]}`
        : deck === "化学"
          ? "化学::高分子"
          : `英語::${tag.split("::")[1]}`,
    model: "Basic",
    tags: i % 4 === 0 ? [tag, "重点復習"] : [tag],
    front,
    back,
    fields: { Front: front, Back: back },
    reps: 0,
    lapses: 0,
    interval: 3 + i * 2,
    due: 0,
    suspended: false,
    queue: 2,
    type: 2,
    ease_factor: 2500,
    due_date: dayKey(
      new Date(Date.now() + (i - 2) * 86400000),
      state.timezone,
      4,
    ),
    added_at: Date.now() - (15 + i) * 86400000,
    tag_identity: "0".repeat(64),
  }));
  cards[0].front_html =
    "<p>エチレン C<sub>2</sub>H<sub>4</sub> が付加重合すると何になる？</p>";
  cards[0].back_html =
    "<p><strong>ポリエチレン</strong></p><p>n CH<sub>2</sub>＝CH<sub>2</sub> → ［−CH<sub>2</sub>−CH<sub>2</sub>−］<sub>n</sub></p>";
  const reviews = [];
  const now = new Date();
  for (let day = 83; day >= 0; day--) {
    if (day > 7 && day % 9 === 0) continue;
    const stamp = new Date(now.valueOf() - day * 86400000);
    const count = day === 0 ? 18 : 8 + ((day * 7) % 24);
    for (let i = 0; i < count; i++) {
      const c = cards[(day + i) % cards.length];
      reviews.push({
        id: stamp.valueOf() - i * 1000,
        card_id: c.id,
        ease: (day + i) % 7 === 0 ? 1 : 2 + (i % 3),
        time_ms: 12000 + ((i * 6700) % 48000),
        type: 1,
        last_interval: c.interval,
        interval: c.interval,
      });
      c.reps++;
    }
  }
  await Promise.all(
    cards.map(async (c) => {
      c.editable_fields = { ...c.fields };
      c.tag_identity = await noteFingerprint(c.model, c.editable_fields);
    }),
  );
  return {
    schema_version: 1,
    source: {
      profile: "デモプロフィール",
      kind: "ankiconnect",
      rollover_hour: 4,
    },
    synced_at: now.toISOString(),
    cards,
    reviews,
  };
}

function toast(message) {
  const el = $("#toast");
  el.textContent = message;
  el.classList.add("visible");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove("visible"), 4000);
}
function setSnapshot(snapshot) {
  const visible = withTagChanges(snapshot, state.tagChanges);
  state.baseSnapshot = snapshot;
  state.snapshot = visible;
  const cards = filterCards(visible.cards, {
    decks: state.decks,
    includeSubdecks: state.includeSubdecks,
  });
  state.stats = summarize(
    {
      ...visible,
      cards,
      orphan_reviews: state.decks.length ? [] : visible.orphan_reviews,
    },
    {
      timezone: state.timezone,
      rolloverHour: visible.source.rollover_hour ?? 4,
    },
  );
}

async function restoreTagDraft(snapshot) {
  const saved = localStorage.getItem("atlas-tag-draft");
  state.tagStoredVersion = saved;
  if (!saved) return;
  try {
    if (saved.length > MAX_PACKAGE) throw new Error();
    const data = validateChanges(
      await decryptData(JSON.parse(saved), state.masterKey),
    );
    if (
      data.source.kind !== snapshot.source.kind ||
      data.source.profile !== snapshot.source.profile
    )
      throw new Error();
    const changes = new Map(data.changes.map((c) => [c.note_id, c]));
    withTagChanges(snapshot, changes);
    state.tagChanges = changes;
    await reconcileTagDraft(snapshot);
  } catch {
    state.tagRecoveryError = true;
  }
}

async function persistTags(snapshot = state.baseSnapshot) {
  if (state.demo) return;
  if (state.tagRecoveryError)
    throw new Error(
      "以前の下書きを読み込めません。先に下書きの取り消しを選んでください。",
    );
  const checkVersion = () => {
    if (localStorage.getItem("atlas-tag-draft") !== state.tagStoredVersion)
      throw new Error(
        "別のタブで下書きが更新されました。変更ファイルを保存してから読み直してください。",
      );
  };
  checkVersion();
  if (!state.tagChanges.size) {
    localStorage.removeItem("atlas-tag-draft");
    state.tagStoredVersion = null;
    return;
  }
  const key = state.masterKey;
  const data = await encryptData(tagPayload(snapshot, state.tagChanges), key);
  if (key !== state.masterKey) return;
  checkVersion();
  const encoded = JSON.stringify(data);
  localStorage.setItem("atlas-tag-draft", encoded);
  state.tagStoredVersion = encoded;
}

async function reconcileTagDraft(snapshot) {
  const pending = unconfirmedTags(snapshot, state.tagChanges);
  if (
    JSON.stringify([...pending.values()]) ===
    JSON.stringify([...state.tagChanges.values()])
  )
    return;
  state.tagChanges = pending;
  try {
    await persistTags(snapshot);
    state.tagStorageError = false;
  } catch {
    state.tagStorageError = true;
  }
}

function openTagQueue(kind) {
  const notes = kind === "notes";
  if (state.demo) {
    toast("デモの変更は送信できません。");
    return;
  }
  if (
    state.tagBusy ||
    state.busy ||
    noteEditor.busy ||
    (!notes && !state.tagChanges.size)
  )
    return;
  try {
    const noteEncoded = notes ? noteEditor.sendable() : null;
    if (
      !notes &&
      (state.tagRecoveryError ||
        state.tagStorageError ||
        !state.tagStoredVersion ||
        localStorage.getItem("atlas-tag-draft") !== state.tagStoredVersion)
    )
      throw new Error(
        "下書きの保存状態を確認してください。別のタブで変更した場合は、必要なファイルを保存して読み直してください。",
      );
    const request = notes
      ? noteRequest(noteEncoded)
      : tagRequest(state.tagStoredVersion);
    $("#tag-queue-dialog")?.remove();
    const dialog = document.createElement("dialog");
    dialog.id = "tag-queue-dialog";
    dialog.innerHTML = `<h2>${notes ? "スマホからAnkiへ本文変更を送る" : "スマホからAnkiへタグを送る"}</h2><p>先にスマホのAnkiで同期してください。同じノートを同時に編集しないでください。</p><ol><li>${request.prefilled ? "次のボタンでGitHubを開きます。暗号化データは入力済みです。" : "「暗号化データをコピー」を押し、GitHubを開いたら本文へ貼り付けます。"}</li><li>自分のGitHubアカウントで <strong>Create issue</strong> を押すと送信が確定します。</li><li>定期同期が反映を確認するとリクエストを閉じます。その後スマホのAnkiで同期してください。</li></ol><p class="small muted">送信先：${esc(TAG_REPOSITORY)}。初回は自動更新の有効化が必要です。端末の下書きを消しても送信済みリクエストは取り消されません。</p>${!request.prefilled ? '<label for="tag-request-body">暗号化データ（本文へ貼り付け）</label><textarea id="tag-request-body" readonly></textarea><button class="button subtle" id="copy-tag-request">暗号化データをコピー</button>' : ""}<div class="tag-sync-actions"><a class="button primary" href="${esc(request.url)}" target="_blank" rel="noopener noreferrer">GitHubで送信を確定</a><form method="dialog"><button class="button subtle">閉じる</button></form></div><p class="small muted">GitHubに送るのは暗号文です。パスワードは送信しません。送信前・処理前ならリクエストを閉じて取り消せます。</p>`;
    document.body.append(dialog);
    if (!request.prefilled) {
      dialog.querySelector("textarea").value = request.body;
      dialog
        .querySelector("#copy-tag-request")
        .addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(request.body);
            toast(
              "暗号化データをコピーしました。GitHubの本文へ貼り付けてください。",
            );
          } catch {
            dialog.querySelector("textarea").select();
            toast("本文を選択しました。コピーしてGitHubに貼り付けてください。");
          }
        });
    }
    dialog.showModal();
  } catch (err) {
    toast(err.message);
  }
}

// Only tag-card clicks create these events. The encrypted outbox is also the
// durable source for the provisional badge. Never modify the Anki snapshot.
const tagReviewEntries = new Map();
const tagReviewScope = snapshot => JSON.stringify(["tag-card", snapshot.source.kind, snapshot.source.profile]);
// Read-only projection of the encrypted review queue. Never submit a second
// review, or mutate the source snapshot, when another device's answer arrives.
let sharedReader, sharedRequest, sharedTimer, nextSharedRead = 0, lastSharedAttempt = 0, sharedDelay = 90000;
let sharedByCard = new Map();
function stopSharedRead() {
  clearTimeout(sharedTimer);
  sharedRequest?.abort();
  sharedRequest = null;
}
function clearSharedReviews() {
  stopSharedRead();
  sharedReader?.dispose();
  sharedReader = null;
  sharedByCard.clear();
  nextSharedRead = lastSharedAttempt = 0;
  sharedDelay = 90000;
}
function needsSharedReviews() {
  return sharedReader && !state.demo && state.view === "cards" && !document.hidden;
}
function scheduleSharedRead() {
  clearTimeout(sharedTimer);
  if (!needsSharedReviews()) { stopSharedRead(); return; }
  if (!sharedRequest) sharedTimer = setTimeout(readSharedReviews, Math.max(0, nextSharedRead - Date.now()));
}
async function readSharedReviews() {
  if (!needsSharedReviews() || sharedRequest) return;
  lastSharedAttempt = Date.now();
  const reader = sharedReader, request = sharedRequest = new AbortController();
  try {
    const records = await reader.refresh({signal:request.signal});
    if (request.signal.aborted || sharedReader !== reader) return;
    const byCard = new Map();
    for (const r of records) {
      if (!byCard.has(r.cardId)) byCard.set(r.cardId, []);
      byCard.get(r.cardId).push(r);
    }
    sharedByCard = byCard;
    const visible = new Set([...document.querySelectorAll("article [data-answer]")].map(b=>Number(b.dataset.answer)));
    for (const card of state.baseSnapshot.cards) if (visible.has(card.id)) paintTagRating(card);
    sharedDelay = 90000;
  } catch {
    // Offline/rate-limited: retain the last projection and the local outbox.
    if (!request.signal.aborted) sharedDelay = Math.min(sharedDelay * 2, 900000);
  } finally {
    if (sharedRequest === request) {
      sharedRequest = null;
      nextSharedRead = Date.now() + sharedDelay;
      scheduleSharedRead();
    }
  }
}
function revisitSharedReviews() {
  // Two focus events often accompany one tab switch. Coalesce them and
  // honour any backoff; a continuously visible tab still polls every 90s.
  if (needsSharedReviews() && sharedDelay === 90000 && !sharedRequest)
    nextSharedRead = Math.min(nextSharedRead, lastSharedAttempt + 10000);
  scheduleSharedRead();
}
document.addEventListener("visibilitychange", revisitSharedReviews);
window.addEventListener("focus", revisitSharedReviews);
function tagEntry(card) {
  const entry = tagReviewEntries.get(card.id);
  // The local synchronous click has not acquired a durable cardId yet.
  const local = entry?.version === card.review_version && entry.status !== "stale" ? {...entry,cardId:card.id} : null;
  return selectSharedReview(card, sharedByCard.get(card.id) || [], local);
}
function failedTagReview(card) {
  return (sharedByCard.get(card.id) || []).some(r => r.version === card.review_version && r.status === "failed");
}
function tagReviewHint(entry,card) {
  if (!entry) return failedTagReview(card) ? "直前の回答はAnkiWebに反映されませんでした。正答率には含めていません。" : "評価すると右上の正答率にすぐ反映します。AnkiWebへの同期は5分ごとの定期処理です。";
  if (entry.status === "confirmed") return "AnkiWebに反映済みです。閲覧データの更新待ちです。";
  if (entry.status === "pending") return "受付済み。AnkiWebへの反映待ちです。";
  if (entry.status === "submitted") return "送信済み。Ankiへの反映待ちです。";
  if (entry.status === "unknown") return "送信結果が不明です。再送せずAnkiの履歴を確認してください。";
  if (entry.status === "blocked") return entry.message || "送信できませんでした。接続・設定を確認してください。";
  return "端末に記録中・同期待ち。未設定の場合は接続・設定で自動送信を設定してください。";
}
function paintTagRating(card) {
  if (state.view !== "cards") return;
  const article = document.querySelector(`[data-answer="${card.id}"]`)?.closest("article");
  if (!article) return;
  const entry = tagEntry(card);
  article.querySelector(".card-accuracy").outerHTML = cardAccuracyMarkup(card);
  for (const button of article.querySelectorAll("[data-review-rating]")) button.disabled = !!entry && !(entry.status === "blocked" && entry.rating === button.dataset.reviewRating);
  const hint = article.querySelector(".review-hint");
  if (hint) hint.textContent = tagReviewHint(entry,card);
}
function rememberTagEntries(result, snapshot) {
  if (!result.entries.length) return;
  const byId = new Map(snapshot.cards.map(c => [c.id, c]));
  for (const e of result.entries) {
    const card = byId.get(e.cardId);
    if (!card || card.review_version !== e.version) continue;
    tagReviewEntries.set(e.cardId, e);
    if (e.status === "submitted" && ["good","easy"].includes(e.rating)) state.hiddenReviews.set(e.cardId,e.version);
    paintTagRating(card);
  }
}
async function resumeTagReviews(send = true) {
  const key = state.masterKey, snapshot = state.baseSnapshot;
  if (!key || state.demo || snapshot?.source?.kind !== "ankiweb") return;
  const scope = tagReviewScope(snapshot), live = () => state.masterKey === key && state.baseSnapshot === snapshot;
  try {
    const queued = await loadQuizReviewOutbox(key, {scope});
    if (!live()) return;
    rememberTagEntries(queued, snapshot);
    if (!send || !queued.configured || !queued.entries.some(e => ["queued","blocked"].includes(e.status))) return;
    const result = await flushQuizReviews(key, {scope, isCurrent: live,
      cardVersions: new Map(snapshot.cards.map(c => [c.id,c.review_version]))});
    if (!live()) return;
    rememberTagEntries(result, snapshot);
    if (state.dueOnly && state.view === "cards" && $("#card-results")) updateCards();
  } catch (err) {
    if (live()) toast(err.message || "回答の送信状態を読み込めませんでした。");
  }
}
async function submitReview(cardId, rating) {
  const snapshot = state.baseSnapshot, key = state.masterKey;
  const card = snapshot?.cards.find(c => c.id === cardId);
  if (state.demo || snapshot?.source?.kind !== "ankiweb" || !key || !card?.review_version ||
      ![0,1,2,3,4].includes(card.queue) || !["again","hard","good","easy"].includes(rating)) return;
  const prior = tagEntry(card);
  if (prior) {
    if (prior.status === "blocked" && prior.rating === rating) await resumeTagReviews();
    return;
  }
  const scope = tagReviewScope(snapshot), eventId = crypto.randomUUID();
  const live = () => key === state.masterKey && state.baseSnapshot?.source?.profile === snapshot.source.profile &&
    state.baseSnapshot?.cards.find(c => c.id === cardId)?.review_version === card.review_version;
  tagReviewEntries.set(cardId,{version:card.review_version,eventId,rating,status:"saving"});
  paintTagRating(card);
  try {
    const entry = await enqueueQuizReview(key,card,rating,{quizEventId:eventId,scope,isCurrent:live});
    if (!live()) return;
    if (entry.duplicate && entry.scope !== scope) {
      tagReviewEntries.delete(cardId);
      paintTagRating(card);
      toast("このカードはすでに回答済みです。重複して記録しません。");
      return;
    }
    tagReviewEntries.set(cardId,entry);
    paintTagRating(card);
    await resumeTagReviews();
    if (live() && tagReviewEntries.get(cardId)?.status === "submitted") toast("回答を受け付けました。AnkiWebへの反映待ちです。");
  } catch (err) {
    if (!live()) return;
    if (tagReviewEntries.get(cardId)?.eventId === eventId) tagReviewEntries.delete(cardId);
    paintTagRating(card);
    toast(err.message || "この端末に回答を保存できませんでした。");
  }
}
window.addEventListener("online", () => void resumeTagReviews());
async function saveTagChange(changes) {
  state.tagBusy = true;
  state.tagChanges = changes;
  try {
    await persistTags();
    state.tagStorageError = false;
  } catch {
    state.tagStorageError = true;
  } finally {
    state.tagBusy = false;
  }
  if (!state.baseSnapshot) return;
  const scroll = window.scrollY;
  setSnapshot(state.baseSnapshot);
  shell();
  window.scrollTo(0, scroll);
  toast(
    state.tagStorageError
      ? "端末に保存できません。変更ファイルを書き出してください。"
      : "タグの下書きを保存しました。「スマホから送信」でAnkiへの反映を予約できます。",
  );
}

function downloadFile(contents, name, type) {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function exportTags() {
  if (state.demo) {
    toast("デモのタグはAnkiへ書き出せません。");
    return;
  }
  if (state.tagRecoveryError) {
    const saved = localStorage.getItem("atlas-tag-draft");
    if (saved)
      downloadFile(saved, "anki-tag-changes.enc.json", "application/json");
    return;
  }
  if (state.tagBusy || !state.tagChanges.size) return;
  state.tagBusy = true;
  try {
    const key = state.masterKey;
    const data = await encryptData(
      tagPayload(state.baseSnapshot, state.tagChanges),
      key,
    );
    if (key !== state.masterKey) return;
    downloadFile(
      JSON.stringify(data),
      "anki-tag-changes.enc.json",
      "application/json",
    );
    toast("暗号化したタグ変更を保存しました。PCのAnkiへ取り込んでください。");
  } catch {
    toast("書き出しに失敗しました。もう一度お試しください。");
  } finally {
    state.tagBusy = false;
  }
}
function dateLabel(value, options = {}) {
  return new Intl.DateTimeFormat("ja-JP", {
    timeZone: state.timezone,
    month: "short",
    day: "numeric",
    ...options,
  }).format(new Date(value));
}
function syncLabel() {
  return state.snapshot
    ? dateLabel(state.snapshot.synced_at, {
        hour: "2-digit",
        minute: "2-digit",
      })
    : "まだ接続されていません";
}

let practiceLifecycle;
const practiceResume = {current: null};
async function unlockSnapshot(key) {
  // Read the device's review state while the encrypted collection is in flight.
  const hidden = loadHiddenReviews(key).catch(() => new Map());
  const snapshot = await decryptPackage(await initialSnapshot.take(), key);
  const urls = await createMediaURLs(snapshot, key);
  revokeMediaURLs(state.mediaURLs);
  state.mediaURLs = urls;
  state.masterKey = key;
  const [hiddenReviews] = await Promise.all([
    hidden,
    restoreTagDraft(snapshot),
    noteEditor.restore(snapshot),
  ]);
  clearSharedReviews();
  if (snapshot.source?.kind === "ankiweb") sharedReader = createSharedReviewReader({key});
  state.hiddenReviews = hiddenReviews;
  setSnapshot(snapshot);
  await resumeTagReviews(false);
  void resumeTagReviews();
}

function login(message = "") {
  practiceLifecycle?.abort();
  practiceResume.current = null;
  $("#app").innerHTML =
    `<div class="login-layout"><section class="login-story"><a class="brand" href="./"><span class="brand-mark">A</span>Anki <strong>Atlas</strong></a><div><span class="eyebrow">YOUR LEARNING, CONNECTED</span><h1>学びを、<br>ひとつの景色に。</h1><p>散らばったカードをタグで整理。<br>積み重ねた学習を、見えるかたちに。</p><div class="story-cards"><div>${icon("tag", 24)}<b>タグでつながる知識</b><span>カードを横断して、まとめて読む。</span></div><div>${icon("chart", 24)}<b>毎日の、小さな前進</b><span>正解率と学習時間を振り返る。</span></div></div></div><small>Made for your Anki collection.</small></section><main class="login-main"><div class="login-box"><span class="eyebrow">WELCOME BACK</span><h2>あなたの学習スペースへ</h2><p class="muted">閲覧パスワードで、このブラウザー内だけで復号</p><form id="login-form"><label for="password">パスワード</label><input id="password" name="password" type="password" autocomplete="current-password" required placeholder="ダッシュボードのパスワード"><label class="remember-login"><input id="remember-device" type="checkbox" checked>この端末では次回から自動ログイン</label><p id="login-error" class="error" role="alert">${esc(message)}</p><button class="button primary wide" type="submit">ログイン ${icon("arrow", 17)}</button></form><div class="login-divider"><span>まずは雰囲気を見たい方へ</span></div><a class="button subtle wide" href="?demo=1">デモを見てみる ${icon("arrow", 17)}</a><p class="login-note">パスワードはサーバーへ送信しません。<br>共有端末では自動ログインをオフにしてください。<br>AnkiWebのパスワードは入力しないでください。</p></div></main></div>`;
  if (
    document.querySelector('meta[name="anki-atlas-setup"]')?.content ===
    "pending"
  ) {
    $("#login-form").hidden = true;
    $("#login-form").insertAdjacentHTML(
      "beforebegin",
      '<p role="status">アプリの公開は完了しました。自分のカードを表示するにはAnkiの接続設定が必要です。</p><p><a href="https://github.com/kenken49-2401/anki-synchronizer/blob/main/ACTIONS_SETUP.md">Ankiの接続手順を見る →</a></p>',
    );
  }
  $("#login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const button = e.target.querySelector("button");
    button.disabled = true;
    const label = button.innerHTML;
    button.textContent = "データと画像を復号しています…";
    try {
      const password = $("#password").value;
      $("#password").value = "";
      const key = await importPassword(password);
      await unlockSnapshot(key);
      let deviceMessage = "";
      try {
        if ($("#remember-device").checked) {
          await rememberDevice(key);
          state.deviceRemembered = true;
        } else {
          await forgetDevice();
          state.deviceRemembered = false;
        }
      } catch {
        deviceMessage =
          "端末の自動ログイン設定を保存できませんでした。接続・設定から再試行できます。";
      }
      shell();
      if (deviceMessage) toast(deviceMessage);
    } catch (err) {
      $("#login-error").textContent = err.message;
    } finally {
      button.disabled = false;
      button.innerHTML = label;
    }
  });
}

function shell() {
  practiceLifecycle?.abort();
  if (!views[state.view]) state.view = "overview";
  const nav = (key, name) =>
    `<button class="nav-item ${state.view === key ? "active" : ""}" data-view="${key}" aria-label="${views[key]}" ${state.view === key ? 'aria-current="page"' : ""}>${icon(name)}<span>${views[key]}</span>${key === "cards" && state.snapshot ? `<small>${state.stats.cards}</small>` : ""}</button>`;
  $("#app").innerHTML = quizEmbed
    ? `<main class="quiz-embed-main"><header class="quiz-embed-header"><nav aria-label="Ankiのメニュー">${nav("quiz", "cards")}${nav("settings", "settings")}</nav><button class="button subtle" id="logout">ログアウト</button></header><div id="view">${view()}</div></main>`
    : `<div class="app-layout"><aside class="sidebar"><a class="brand" href="${state.demo ? "?demo=1" : "./"}"><span class="brand-mark">A</span>Anki <strong>Atlas</strong></a><div class="workspace-label">MY WORKSPACE</div><nav aria-label="メインメニュー">${nav("overview", "grid")}${nav("cards", "cards")}${nav("quiz", "check")}${nav("insights", "chart")}<div class="nav-separator"></div>${nav("settings", "settings")}</nav><div class="sidebar-note"><span class="note-icon">✦</span><strong>知識は、つながると強い。</strong><p>カードをタグでまとめて、<br>学びのつながりを見つけよう。</p></div><div class="profile"><span class="avatar">${state.demo ? "D" : "A"}</span><div><strong>${esc(state.snapshot?.source.profile || "My Anki")}</strong><span>${state.demo ? "デモワークスペース" : "プライベートワークスペース"}</span></div><button class="icon-button" id="logout" aria-label="${state.demo ? "デモを終了" : "ログアウト"}">${icon("out", 18)}</button></div></aside><main class="main"><header class="topbar"><div class="breadcrumb">ワークスペース <span>/</span> <strong>${views[state.view]}</strong></div><div class="topbar-right">${state.demo ? '<span class="pill demo-pill">デモデータ</span>' : ""}<span class="private-label"><span class="status-dot"></span>プライベート</span><button class="icon-button header-logout" id="header-logout" aria-label="${state.demo ? "デモを終了" : "ログアウト"}">${icon("out", 18)}</button></div></header><div class="page-body">${state.demo ? '<div class="demo-notice">この画面はサンプルデータです。あなたのAnkiには接続していません。<a href="?">自分のAnkiを接続する →</a></div>' : ""}<div id="view">${view()}</div><footer>学びの積み重ねを、あなたのペースで。 <div class="related-apps"><a href="./study-atlas.html">Study Atlas</a><a href="./quiz.html">一問一答クイズ</a></div><span>Anki Atlas · ${esc(state.timezone)}</span></footer></div></main></div>`;
  document.querySelectorAll("[data-view]").forEach((el) => {
    el.dataset.bound = "1";
    el.addEventListener("click", () => navigate(el.dataset.view));
  });
  document.querySelectorAll("#logout, #header-logout").forEach((el) =>
    el.addEventListener("click", async () => {
      if (noteEditor.unsafe) {
        toast("本文の編集内容を保存してからログアウトしてください。");
        return;
      }
      if (!state.demo) {
        if (state.deviceRemembered) {
          try {
            await forgetDevice();
            state.deviceRemembered = false;
          } catch {
            toast(
              "自動ログイン情報を削除できませんでした。もう一度ログアウトしてください。",
            );
            return;
          }
        }
        lockSession();
        sessionChannel?.postMessage("logout");
      }
      const destination = quizEmbed ? location.pathname + "?embed=quiz#quiz" : location.pathname;
      if (destination === location.pathname + location.search + location.hash) login();
      else location.assign(destination);
    }),
  );
  paintCharts();
  bindView();
  scheduleSharedRead();
}
function navigate(view) {
  state.view = view;
  state.page = 0;
  history.replaceState(
    null,
    "",
    `${location.pathname}${location.search}#${view}`,
  );
  shell();
  window.scrollTo({ top: 0, behavior: "smooth" });
}
function heading(eyebrow, title, description, action = "") {
  return `<div class="page-heading"><div><span class="eyebrow">${eyebrow}</span><h1>${title}</h1><p>${description}</p></div>${action}</div>`;
}
function syncButton() {
  return `<button class="button subtle" data-sync-now ${state.demo ? "disabled" : ""}>${icon("refresh", 17)}今すぐ同期</button><span class="sync-request-status" data-sync-status role="status" ${state.syncRequested ? "" : "hidden"}>同期受付済み・<a href="https://github.com/${TAG_REPOSITORY}/actions/workflows/ankiweb-refresh.yml" target="_blank" rel="noopener noreferrer">実行状況</a>を確認後、表示を更新</span>`;
}
function empty() {
  return `<section class="empty-state"><span class="empty-icon">${icon("cloud", 36)}</span><h2>あなたのAnkiと、つながろう。</h2><p>いつものカードを、いつでも振り返れる場所へ。<br>PCのAnkiを接続すると、カードと学習記録がここに届きます。</p><button class="button primary" data-go-settings>接続を設定する ${icon("arrow", 17)}</button><p class="muted small">アカウントの設定はあとから変更できます。</p></section>`;
}
function view() {
  if (state.view === "settings") return settings();
  if (!state.snapshot)
    return (
      heading(
        "YOUR LEARNING SPACE",
        views[state.view],
        "まずはAnkiを接続して、学習の景色を広げましょう。",
      ) + empty()
    );
  if (state.view === "quiz") return '<section class="anki-quiz-toolbar"><h1>演習モード</h1><button class="button subtle" id="refresh">表示を更新</button></section><div id="anki-quiz"></div>';
  if (state.view === "cards") return cardsView();
  if (state.view === "insights") return insights();
  return overview();
}

function metrics() {
  const s = state.stats;
  const retention = s.retention;
  const items = [
    [
      "cards",
      "カード総数",
      s.cards.toLocaleString(),
      "枚",
      `${s.tags.length} 個のタグで整理`,
      "purple",
    ],
    [
      "check",
      "Ankiの正答率",
      percent(retention.correct, retention.count),
      "",
      "間隔が1日以上の復習から集計",
      "teal",
    ],
    [
      "clock",
      "今日の学習時間",
      minutes(s.today.time),
      "分",
      `今日の回答 ${s.today.count} 回`,
      "orange",
    ],
    [
      "flame",
      "連続学習",
      s.streak,
      "日",
      s.streak ? "一歩ずつ、いいペースです" : "今日の1枚からはじめよう",
      "pink",
    ],
  ];
  return `<div class="metrics">${items.map(([i, label, value, unit, detail, color]) => `<article class="metric"><div class="metric-top"><span>${label}</span><span class="metric-icon ${color}">${icon(i, 18)}</span></div><div class="metric-number">${value}<small>${unit}</small></div><p>${detail}</p></article>`).join("")}</div>`;
}
function chart(days = 7) {
  const range = dayRange(
    days,
    new Date(),
    state.timezone,
    state.snapshot?.source.rollover_hour ?? 4,
  );
  const times = range.map((d) => (state.stats.byDay.get(d)?.time || 0) / 60000);
  const max = Math.max(10, Math.ceil(Math.max(...times) / 5) * 5);
  return `<div class="chart"><div class="chart-axis"><span>${max}分</span><span>${max / 2}</span><span>0</span></div><div class="chart-plot"><div class="chart-grid"><i></i><i></i><i></i></div><div class="chart-bars">${range.map((d, i) => `<div class="chart-column"><div class="bar-track"><div class="chart-bar ${i === days - 1 ? "today" : ""}" data-height="${(times[i] / max) * 100}" title="${esc(d)}：${minutes(times[i] * 60000)}分・${state.stats.byDay.get(d)?.count || 0}回" role="img" aria-label="${d} 学習${minutes(times[i] * 60000)}分"></div></div><span>${days <= 7 ? ["日", "月", "火", "水", "木", "金", "土"][new Date(d + "T00:00:00Z").getUTCDay()] : d.slice(5)}</span></div>`).join("")}</div></div></div>`;
}
function heatmap() {
  const range = dayRange(
    84,
    new Date(),
    state.timezone,
    state.snapshot.source.rollover_hour ?? 4,
  );
  const studied = range.filter((d) => state.stats.byDay.get(d)?.count).length;
  return `<div class="activity-summary"><span><strong>${studied}</strong> 日の積み重ね</span><small>過去12週間</small></div><div class="heatmap" role="group" aria-label="過去84日の学習履歴">${range
    .map((d) => {
      const day = state.stats.byDay.get(d) || { count: 0, correct: 0, time: 0 };
      const label = `${d}：${minutes(day.time)}分・${day.count}回・正答率 ${percent(day.correct, day.count)}`;
      return `<button type="button" class="heat-cell level-${day.count === 0 ? 0 : day.count < 250 ? 1 : day.count < 500 ? 2 : day.count < 1000 ? 3 : 4}" data-activity-label="${esc(label)}" title="${esc(label)}" aria-label="${esc(label)}"></button>`;
    })
    .join(
      "",
    )}</div><output class="activity-detail" id="activity-detail" aria-live="polite">日付にカーソルを合わせるか、タップすると学習時間を表示します。</output><div class="heatmap-legend"><span>Ankiの回答履歴から集計・濃い紫は1,000回以上</span><div>少<span class="heat-cell level-0"></span><span class="heat-cell level-1"></span><span class="heat-cell level-2"></span><span class="heat-cell level-3"></span><span class="heat-cell level-4"></span>多</div></div>`;
}
function deckPicker(id = "deck-filter") {
  const selected = new Set(state.decks);
  const label = selected.size
    ? `${selected.size}デッキを選択`
    : "すべてのデッキ";
  return `<details class="deck-picker" id="${id}"><summary aria-label="デッキを複数選択">${icon("book", 16)}<span>${esc(label)}</span>${icon("chevron", 13)}</summary><div class="deck-picker-menu"><label class="deck-search-label">デッキを検索<input type="search" data-deck-search placeholder="デッキ名を検索" autocomplete="off"></label><button type="button" class="text-button" data-deck-clear>選択を解除（すべて表示）</button><div class="deck-picker-options" role="group" aria-label="デッキの選択">${deckTree(
    state.snapshot.cards,
  )
    .map(
      (node) =>
        `<label class="deck-option"><input type="checkbox" data-deck-choice value="${esc(node.name)}" ${selected.has(node.name) ? "checked" : ""}><span>${esc(node.name.replaceAll("::", " / "))}</span><small>${state.includeSubdecks ? node.count : node.directCount}</small></label>`,
    )
    .join(
      "",
    )}</div><p class="small muted">未選択時はすべて表示します。選択したデッキはカードと統計に共通で適用されます。</p></div></details>`;
}
function bindDeckPickers() {
  document.querySelectorAll(".deck-picker").forEach((picker) => {
    picker
      .querySelector("[data-deck-search]")
      ?.addEventListener("input", (e) => {
        const query = e.target.value.toLocaleLowerCase();
        picker.querySelectorAll(".deck-option").forEach((row) => {
          row.hidden = !row.textContent.toLocaleLowerCase().includes(query);
        });
      });
    picker.querySelectorAll("[data-deck-choice]").forEach((input) =>
      input.addEventListener("change", () => {
        const selected = new Set(state.decks);
        input.checked
          ? selected.add(input.value)
          : selected.delete(input.value);
        state.decks = [...selected];
        state.page = 0;
        setSnapshot(state.baseSnapshot);
        const scroll = window.scrollY,
          active = input.value,
          id = picker.id;
        const query = picker.querySelector("[data-deck-search]").value;
        const menuScroll = picker.querySelector(
          ".deck-picker-options",
        ).scrollTop;
        shell();
        const next = document.getElementById(id);
        next.open = true;
        const search = next.querySelector("[data-deck-search]");
        search.value = query;
        search.dispatchEvent(new Event("input"));
        next.querySelector(".deck-picker-options").scrollTop = menuScroll;
        [...next.querySelectorAll("[data-deck-choice]")]
          .find((el) => el.value === active)
          ?.focus({ preventScroll: true });
        window.scrollTo({ top: scroll });
      }),
    );
    picker.querySelector("[data-deck-clear]")?.addEventListener("click", () => {
      state.decks = [];
      state.page = 0;
      setSnapshot(state.baseSnapshot);
      shell();
    });
  });
}

function tagRows(limit = 5) {
  return state.stats.tags
    .slice(0, limit)
    .map(
      (g, i) =>
        `<button class="tag-row" data-tag="${esc(g.tag)}"><span class="tag-symbol tag-color-${i % 4}">${icon("tag", 17)}</span><span class="tag-row-name"><strong>${esc(g.tag.replaceAll("::", " / "))}</strong><small>${g.count} 枚のカード</small></span><span class="tag-progress"><span data-width="${g.reviews ? (g.correct / g.reviews) * 100 : 0}"></span></span><b>${percent(g.correct, g.reviews)}</b>${icon("chevron", 15)}</button>`,
    )
    .join("");
}
function overview() {
  return (
    heading(
      "A LITTLE PROGRESS, EVERY DAY",
      "今日も、学びをひとつ。",
      "あなたの知識のつながりと、日々の積み重ねを見渡しましょう。",
      `<div class="tag-sync-actions">${syncButton()}<button class="button subtle" id="refresh">${icon("refresh", 17)}表示を更新</button></div>`,
    ) +
    `<div class="scope-controls">${deckPicker("overview-decks")}<span class="muted small">選択したデッキのAnki学習履歴</span></div>` +
    metrics() +
    `<div class="overview-grid"><section class="panel"><div class="panel-title"><div><h2>学習のリズム</h2><p>1日ごとの学習時間</p></div><span class="chip">過去7日間</span></div>${chart()}<div class="chart-foot"><span><i></i>学習時間</span><strong>今週 ${minutes(dayRange(7, new Date(), state.timezone, state.snapshot.source.rollover_hour ?? 4).reduce((n, d) => n + (state.stats.byDay.get(d)?.time || 0), 0))} 分</strong></div></section><section class="panel"><div class="panel-title"><div><h2>学習アクティビティ</h2><p>続けた日が、見える自信に。</p></div>${icon("calendar", 20)}</div>${heatmap()}</section></div><div class="overview-grid bottom-grid"><section class="panel tag-panel"><div class="panel-title"><div><h2>タグで、知識をつなぐ</h2><p>気になるテーマから、まとめて振り返る。</p></div><button class="text-button" data-view="cards">すべて見る ${icon("arrow", 16)}</button></div>${tagRows()}${!state.stats.tags.length ? '<p class="muted">まだカードがありません。</p>' : ""}</section><section class="learning-note"><span class="eyebrow">YOUR NEXT CHAPTER</span><span class="note-illustration">${icon("book", 66)}</span><h2>覚えるだけじゃなく、<br>つながりを見つけよう。</h2><p>同じタグのカードを並べると、<br>ひとつずつでは見えなかった<br>知識の流れが見えてきます。</p><button class="button primary" data-view="cards">カードをまとめて見る ${icon("arrow", 16)}</button></section></div><div class="sync-strip"><span class="status-dot"></span><span>${state.demo ? "デモデータ" : "最終データ受信"}：${esc(syncLabel())}</span><span>正解率は Again 以外の評価を集計しています。</span></div>`
  );
}

// Apply the same small formatting allowlist defensively in the browser.
function cardHTML(card, side) {
  return renderCardHTML(card, side, state.mediaURLs);
}

function groupingSelect(id) {
  return `<select id="${id}" aria-label="カードのまとめ方">${[
    ["none", "一覧"],
    ["deck", "デッキごと"],
    ["folder", "親フォルダごと"],
    ["added", "追加日ごと（新しい日から）"],
  ]
    .map(
      ([value, label]) =>
        `<option value="${value}" ${state.groupBy === value ? "selected" : ""}>${label}</option>`,
    )
    .join("")}</select>`;
}
function tagSyncPanel(help = false) {
  const count = state.tagChanges.size;
  return `<section class="panel tag-sync-panel" aria-label="Ankiへ戻すタグ変更"><div><h2>Ankiへ戻すタグ変更 <span class="chip">${count} ノート</span></h2><p>${state.tagRecoveryError ? "以前の下書きを復元できません。以前の閲覧パスワードで開くか、ファイルを保存してから取り消してください。" : state.tagStorageError ? "端末への保存に失敗しました。ページを閉じる前に変更ファイルを保存してください。" : count ? "タグを追加しました。端末には暗号化して保存済みです。「スマホから送信」で次の定期同期に回せます。" : "カードを読んで付けたタグを、スマホからAnkiWebへ送れます。"}</p></div><div class="tag-sync-actions"><button class="button primary small" data-queue-tags ${!count || state.tagRecoveryError || state.tagStorageError ? "disabled" : ""}>スマホから送信</button><button class="button subtle small" data-export-tags ${!count && !state.tagRecoveryError ? "disabled" : ""}>${icon("download", 16)}${state.tagRecoveryError ? "下書きファイルを保存" : "タグ変更ファイルを保存"}</button><button class="button subtle small" data-clear-tags ${!count && !state.tagRecoveryError ? "disabled" : ""}>下書きを取り消す</button></div>${help ? '<p class="small muted">「スマホから送信」でGitHubを開き、Create issueを押すと受け付けられます。定期同期がAnkiWebへ反映した後、スマホのAnkiで同期してください。初回はACTIONS_SETUP.mdに従って自動更新を有効化します。PCでのファイル取り込みも引き続き使えます。</p>' : '<button class="text-button" data-go-settings>取り込み方法を見る →</button><a class="text-button" href="https://github.com/kenken49-2401/anki-synchronizer/issues" target="_blank" rel="noopener noreferrer">送信済みリクエストを見る ↗</a>'}</section>`;
}

function tagEditor(c) {
  const pending = state.tagChanges.get(c.note_id)?.add_tags || [];
  return `<details class="tag-editor"><summary>${icon("tag", 15)}タグを追加${pending.length ? `（未反映 ${pending.length}個）` : ""}</summary><form data-note-tags="${c.note_id}"><label for="tags-${c.id}">追加するタグ（空白区切り）</label><div class="tag-input-row"><input id="tags-${c.id}" name="tags" required maxlength="13000" placeholder="例：要復習 理解できた" autocomplete="off"><button class="button subtle small" type="submit">追加</button></div><p class="small muted">同じノートのカードにも付きます。既存タグは削除しません。</p></form>${pending.length ? `<p class="pending-tags">追加予定：${pending.map(esc).join(" / ")}</p><button class="text-button" data-undo-tags="${c.note_id}">このノートの追加を取り消す</button>` : ""}</details>`;
}
function cardsView() {
  const stats = state.stats;
  return (
    heading(
      "EXPLORE YOUR KNOWLEDGE",
      "カードを、じっくり読み返す。",
      "タグやAnkiのフォルダでまとめて、知識をひとつのまとまりに。",
      '<div class="tag-sync-actions">' + syncButton() + '<button class="button subtle" id="export-cards">' +
        icon("download", 17) +
        "Markdownで保存</button></div>",
    ) +
    tagSyncPanel() +
    noteEditor.panel() +
    `
  <div class="card-workspace"><aside class="tag-sidebar"><div class="tag-sidebar-heading">タグ一覧<span>${stats.tags.length}</span></div><button class="tag-filter ${!state.tag ? "selected" : ""}" data-tag="">${icon("cards", 17)}<span>すべてのカード</span><small>${stats.cards}</small></button>${stats.tags.map((g, i) => `<button class="tag-filter ${state.tag === g.tag ? "selected" : ""}" data-tag="${esc(g.tag)}"><span class="tag-bullet tag-color-${i % 4}">#</span><span title="${esc(g.tag)}">${esc(g.tag.replaceAll("::", " / "))}</span><small>${g.count}</small></button>`).join("")}</aside>
  <section class="cards-main"><div class="card-toolbar"><label class="search-input">${icon("search", 18)}<input id="search" type="search" placeholder="質問・答え・タグを検索" aria-label="カードを検索" value="${esc(state.query)}"></label>
  ${deckPicker()}
  <select id="sort" aria-label="並び順"><option value="default">カード順</option><option value="accuracy" ${state.sort === "accuracy" ? "selected" : ""}>正解率が低い順</option><option value="recent" ${state.sort === "recent" ? "selected" : ""}>最近学習した順</option></select></div>
  <div class="folder-controls"><label>まとめ方 ${groupingSelect("grouping")}</label><label class="checkbox-label"><input type="checkbox" id="include-subdecks" ${state.includeSubdecks ? "checked" : ""}>サブデッキを含める</label><label class="checkbox-label"><input type="checkbox" id="due-only" ${state.dueOnly ? "checked" : ""}>今日までが期限</label></div>${state.dueOnly ? '<p class="small muted">期限日が今日以前の学習・復習カードを表示します。新規・休止・埋没カードと期限情報がないカードは含みません。「正解」「簡単」を送信したカードは、反映を待つ間この一覧から隠れます。送信状況はGitHubのIssuesで確認できます。</p>' : ''}<div id="card-results">${cardResults()}</div></section></div>
  <p class="data-note">${icon("check", 14)} 正解率：Again＝不正解、Hard / Good / Easy＝正解。未回答は「—」。フォルダはAnkiのデッキ／サブデッキに対応します。</p>`
  );
}
function groupSelectedCards(cards) {
  return groupCards(cards, state.groupBy, state.timezone);
}
function selectedCards() {
  const zone = state.snapshot.source.timezone || state.timezone;
  const rollover = state.snapshot.source.rollover_hour ?? 4;
  const visible = state.dueOnly ? state.snapshot.cards.filter((card) => state.hiddenReviews.get(card.id) !== card.review_version || !card.review_version || (failedTagReview(card) && !tagEntry(card))) : state.snapshot.cards;
  const cards = filterCards(visible, {...state,
    dueThrough: state.dueOnly ? dayKey(new Date(), zone, rollover) : null,
    dueTimezone: zone, dueRollover: rollover}, state.stats.byCard);
  return groupSelectedCards(cards).flatMap((g) => g.cards);
}
function cardAccuracyMarkup(c) {
  const base = state.stats.byCard.get(c.id);
  const entry = tagEntry(c);
  const s = entry ? {count:(base?.count || 0) + 1, correct:(base?.correct || 0) + Number(entry.rating !== "again"), time:base?.time} : base;
  const accuracy = s?.count ? Math.round((s.correct / s.count) * 100) : null;
  const label = entry?.status === "confirmed" ? "AnkiWeb反映済み" : entry ? (["pending","submitted"].includes(entry.status) ? "反映待ち" : "端末に仮記録") : failedTagReview(c) ? "未反映" : "";
  return `<div class="card-accuracy"><strong class="${accuracy === null ? "muted" : accuracy < 70 ? "needs-practice" : ""}">${accuracy === null ? "—" : accuracy + "%"}</strong><span>${s?.count || 0} 回回答</span><span>累計 ${minutes(s?.time || 0)} 分</span>${label ? `<small>${label}</small>` : ""}</div>`;
}
function renderStudyCard(c, index) {
  return `<article class="study-card"><div class="study-card-main"><span class="card-index">${String(index).padStart(2, "0")}</span><div class="card-content"><div class="card-meta"><span>${esc(c.deck)}</span><span>·</span><span>${esc(c.model)}</span>${c.suspended ? '<span class="suspended">休止中</span>' : ""}</div><div class="card-question rich-card">${cardHTML(c, "front")}</div><div class="card-tags">${c.tags.map((t) => `<button data-tag="${esc(t)}"># ${esc(t.replaceAll("::", " / "))}</button>`).join("")}</div></div>${cardAccuracyMarkup(c)}</div>${noteEditor.button(c)}${tagEditor(c)}<button class="answer-toggle" data-answer="${c.id}" aria-expanded="${state.expanded.has(c.id)}" aria-controls="answer-${c.id}">${state.expanded.has(c.id) ? "答えを隠す" : "答えを見る"}${icon("chevron", 13)}</button><div class="answer-content" id="answer-${c.id}" ${state.expanded.has(c.id) ? "" : "hidden"}><span>ANSWER</span><div class="rich-card">${cardHTML(c, "back")}</div>${
    Object.entries(c.fields || {}).length > 2
      ? `<details><summary>すべてのフィールド</summary>${Object.entries(
          c.fields,
        )
          .map(
            ([name, value]) =>
              `<dl><dt>${esc(name)}</dt><dd>${esc(value)}</dd></dl>`,
          )
          .join("")}</details>`
      : ""
  }${state.baseSnapshot?.source?.kind === "ankiweb" && c.review_version && [0, 1, 2, 3, 4].includes(c.queue) ? `<div class="review-ratings" role="group" aria-label="回答をAnkiへ送信">${[["again", "不正解"], ["hard", "難しい"], ["good", "正解"], ["easy", "簡単"]].map(([rating, label]) => `<button type="button" class="review-rating" data-review-card="${c.id}" data-review-rating="${rating}" ${tagEntry(c) && !(tagEntry(c).status === "blocked" && tagEntry(c).rating === rating) ? "disabled" : ""}>${label}</button>`).join("")}</div><p class="review-hint">${esc(tagReviewHint(tagEntry(c),c))}</p>` : ""}</div></article>`;
}
function cardResults() {
  const cards = selectedCards(),
    pageSize = 20;
  state.page = Math.min(
    state.page,
    Math.max(0, Math.ceil(cards.length / pageSize) - 1),
  );
  const shown = cards.slice(state.page * pageSize, (state.page + 1) * pageSize);
  const totals = new Map(
    groupSelectedCards(cards).map((g) => [g.name, g.cards.length]),
  );
  const content = groupSelectedCards(shown)
    .map(
      (group) =>
        `<section class="deck-group">${group.name ? `<h3 class="deck-group-heading">${icon(state.groupBy === "added" ? "calendar" : "book", 18)}${esc(group.name.replaceAll("::", " / "))}<small>${group.cards.length} / ${totals.get(group.name)} 枚</small></h3>` : ""}${group.cards.map((c) => renderStudyCard(c, cards.indexOf(c) + 1)).join("")}</section>`,
    )
    .join("");
  return `<div class="collection-heading"><div><span class="eyebrow">COLLECTION</span><h2>${esc((state.tag || (state.decks.length ? state.decks.join("・") : "すべてのカード")).replaceAll("::", " / "))}<span>${cards.length} 枚</span></h2></div><button class="text-button" id="toggle-all">${shown.length && shown.every((c) => state.expanded.has(c.id)) ? "答えをすべて隠す" : "答えをすべて表示"}</button></div><div class="cards-list">${cards.length ? content : '<div class="no-results">' + icon("search", 30) + "<h3>カードが見つかりませんでした</h3><p>検索語や絞り込みを変えてみてください。</p></div>"}</div>
  <div class="pagination"><span>${cards.length ? state.page * pageSize + 1 : 0}–${Math.min((state.page + 1) * pageSize, cards.length)} / ${cards.length} 枚</span><div><button class="button subtle small" id="prev-page" ${state.page === 0 ? "disabled" : ""}>前へ</button><button class="button subtle small" id="next-page" ${(state.page + 1) * pageSize >= cards.length ? "disabled" : ""}>次へ</button></div></div>`;
}
function insights() {
  const report = ankiStatistics(state.snapshot, {
    days: state.studyDays,
    timezone: state.timezone,
    decks: state.decks,
    includeSubdecks: state.includeSubdecks,
  });
  return (
    heading(
      "YOUR ANKI STUDY DATA",
      "Ankiの学習データ",
      "Ankiの復習履歴・カード状態・今後の期日をまとめて確認できます。",
      '<button class="button subtle" id="refresh">' +
        icon("refresh", 17) +
        "表示を更新</button>",
    ) +
    `<div class="study-controls"><label for="study-period">集計期間</label><select id="study-period">${[
      [7, "過去7日間"],
      [30, "過去30日間"],
      [90, "過去90日間"],
      [365, "過去1年間"],
      [0, "全期間"],
    ]
      .map(
        ([v, label]) =>
          `<option value="${v}" ${state.studyDays === v ? "selected" : ""}>${label}</option>`,
      )
      .join(
        "",
      )}</select>${deckPicker("insights-decks")}<label class="checkbox-label"><input type="checkbox" id="include-subdecks" ${state.includeSubdecks ? "checked" : ""}>サブデッキを含める</label></div><p class="muted small">最終データ受信：${esc(syncLabel())}・学習日は${report.rolloverHour}時に切り替わります。</p>` +
    renderAnkiInsights(report) +
    `<p class="data-note">Ankiの回答履歴に記録された学習時間を集計しています。アプリでカードを読んだ時間や休憩は含みません。学習した端末をAnkiWebへ同期し、公開データを更新すると反映されます。</p>`
  );
}

function settings() {
  return (
    heading(
      "MAKE IT YOURS",
      "Ankiと、GitHubでつながる。",
      "データはGitHub Pagesで暗号化配信され、このブラウザー内で復号されます。",
    ) +
    tagSyncPanel(true) +
    noteEditor.panel() +
    `
  <section class="panel theme-setting"><h2>表示テーマ</h2><label class="setting-label" for="anki-theme">カラーモード</label><select id="anki-theme" data-theme-select><option value="light" ${document.documentElement.dataset.theme !== "dark" ? "selected" : ""}>ライト</option><option value="dark" ${document.documentElement.dataset.theme === "dark" ? "selected" : ""}>ダーク</option></select><p class="muted small" data-theme-status role="status">この端末に保存し、Study Atlas と Anki Atlas に共通で適用します。</p></section>
  <div class="settings-grid"><section class="panel"><div class="panel-title"><div><h2>接続の状態</h2><p>閲覧パスワードはブラウザーの外へ送りません。</p></div><span class="pill connected">${state.demo ? "デモ" : "復号済み"}</span></div>
  <div class="device-login-setting"><h3>回答の自動送信・手動同期</h3><p>このリポジトリに限定した fine-grained token を設定します。回答送信には Issues: Read and write、今すぐ同期には Actions: Read and write が必要です。Actions権限ではこのリポジトリの他のワークフローも実行できます。トークンは閲覧パスワードで暗号化し、この端末に保存します。同じサイト上のスクリプトはログイン中に利用できます。共有端末では設定しないでください。</p><form id="review-token-form"><label for="review-token">GitHubトークン</label><input id="review-token" type="password" autocomplete="off" required><button class="button subtle" type="submit">この端末に設定</button></form><button class="button subtle" id="review-token-remove">送信設定を解除</button><details><summary>送信結果を確認できなかった場合</summary><p>GitHubのIssuesとAnkiの履歴を確認してください。処理待ちの回答を取り消す場合はGitHubのIssueを閉じてください。確認後にのみ、この端末の重複防止を解除できます。</p><button class="button subtle" id="review-guards-clear">確認後、送信状態を解除</button></details></div>
  <dl class="connection-info"><div><dt>プロフィール</dt><dd>${esc(state.snapshot?.source.profile || "未設定")}</dd></div><div><dt>最終データ受信</dt><dd>${esc(syncLabel())}</dd></div><div><dt>接続方式</dt><dd>AnkiWeb / AnkiConnect → 暗号化Pages</dd></div></dl>
  <div class="info-box">PC停止中もGitHub ActionsがAnkiWebから定期取得します。学習した端末でAnkiWebへ同期してください。「表示を更新」は最後に公開されたデータを読み込みます。</div>
  <div class="device-login-setting"><h3>この端末の自動ログイン</h3><p>${state.deviceRemembered ? "有効です。次回からパスワードなしで開きます。" : "保存されていません。"}</p><button class="button subtle" id="device-login" ${state.demo ? "disabled" : ""}>${state.deviceRemembered ? "この端末の自動ログインを解除" : "この端末で自動ログインを有効にする"}</button></div><label class="setting-label" for="settings-grouping">カードのまとめ方</label>${groupingSelect("settings-grouping")}<p class="muted small">親フォルダごとは最上位のデッキでまとめます。追加日は下のタイムゾーンで区切ります。カード一覧でも切り替えられます。</p><label class="setting-label" for="timezone">集計タイムゾーン</label><select id="timezone">${[
    ["Asia/Tokyo", "日本（Asia/Tokyo）"],
    ["UTC", "UTC"],
    ["America/New_York", "ニューヨーク"],
    ["Europe/London", "ロンドン"],
  ]
    .map(
      ([value, label]) =>
        `<option value="${value}" ${state.timezone === value ? "selected" : ""}>${label}</option>`,
    )
    .join(
      "",
    )}</select><p class="muted small">このブラウザーの表示設定として保存されます。</p>
  </section><section class="panel setup-panel"><span class="eyebrow">LOCAL + GITHUB</span><h2>サーバー契約は不要です。</h2><ol class="setup-steps"><li><span>1</span><div><h3>自分のPCで準備</h3><p>閲覧用パスワードを生成し、AnkiWebトークンを手元で取得します。AnkiConnectからのローカル取り込みも使えます。</p></div></li><li><span>2</span><div><h3>GitHubへ安全に設定</h3><p>パスワードとトークンはGitHub Secretsへ登録します。コードへ書き込みません。</p></div></li><li><span>3</span><div><h3>ActionsとPagesを有効化</h3><p>Actionsが暗号化して配信し、この画面で復号します。最初の設定はDASHBOARD.md、自動更新はACTIONS_SETUP.mdをご覧ください。</p></div></li></ol><div class="info-box">自動ログインを有効にした端末では、再読み込み後もパスワードなしで開きます。ログアウトすると、この端末に保存した自動ログイン情報も削除します。</div></section></div>`
  );
}
function paintCharts() {
  document.querySelectorAll("[data-height]").forEach((el) => {
    el.style.height = `${Math.min(100, Math.max(0, Number(el.dataset.height) || 0))}%`;
  });
  document.querySelectorAll("[data-width]").forEach((el) => {
    el.style.width = `${Math.min(100, Math.max(0, Number(el.dataset.width) || 0))}%`;
  });
}
function bindView() {
  const quiz = $("#anki-quiz");
  if (quiz) {
    practiceLifecycle = new AbortController();
    const key = state.masterKey;
    mountAnkiQuiz(quiz, {
      snapshot: state.baseSnapshot, key, cardHTML, bindMedia, cardAccuracyMarkup, autoSync: !state.demo, standardAnswer: true, cloudHistory: !state.demo, signal: practiceLifecycle.signal,
      practiceResume,
      isCurrent: () => state.masterKey === key,
      notify: toast,
    });
  }
  document.querySelectorAll("[data-sync-now]").forEach((button) => button.addEventListener("click", async () => {
    if (state.busy || state.demo || !state.masterKey) return;
    state.busy = true;
    button.disabled = true;
    try {
      await requestAnkiSync(state.masterKey);
      state.syncRequested = true;
      document.querySelectorAll("[data-sync-status]").forEach((el) => { el.hidden = false; });
      toast("同期を開始しました。完了後に「表示を更新」で最新データを読み込めます。");
    } catch (error) { toast(error.message || "同期を開始できませんでした。"); }
    finally { state.busy = false; button.disabled = false; }
  }));
  $("#review-token-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (state.demo || state.busy) return;
    state.busy = true;
    const input = $("#review-token");
    try {
      await configureReviewToken(state.masterKey, input.value.trim());
      input.value = "";
      toast("この端末で回答の自動送信を設定しました。");
      void resumeTagReviews();
    } catch (error) { toast(error.message || "設定できませんでした。"); }
    finally { state.busy = false; }
  });
  $("#review-token-remove")?.addEventListener("click", async () => {
    if (state.demo || state.busy) return;
    state.busy = true;
    try { await removeReviewToken(state.masterKey); toast("送信設定を解除しました。"); }
    catch (error) { toast(error.message || "設定を解除できませんでした。"); }
    finally { state.busy = false; }
  });
  $("#review-guards-clear")?.addEventListener("click", async () => {
    if (state.demo || state.busy || !confirm("GitHubの未処理IssueとAnkiの履歴を確認しましたか？未処理の回答を取り消す場合は先にGitHubでIssueを閉じてください。確認せずに解除すると二重記録のおそれがあります。")) return;
    state.busy = true;
    try { await clearReviewGuards(state.masterKey); state.hiddenReviews.clear(); toast("この端末の送信状態を解除しました。"); }
    catch (error) { toast(error.message || "送信状態を解除できませんでした。"); }
    finally { state.busy = false; }
  });
  bindDeckPickers();
  bindAnkiInsights($("#view"));
  document.querySelectorAll("[data-activity-label]").forEach((cell) => {
    const show = () => {
      $("#activity-detail").textContent = cell.dataset.activityLabel;
    };
    cell.addEventListener("mouseenter", show);
    cell.addEventListener("focus", show);
    cell.addEventListener("click", show);
  });
  $("#device-login")?.addEventListener("click", async () => {
    if (state.demo) return;
    try {
      if (state.deviceRemembered) await forgetDevice();
      else await rememberDevice(state.masterKey);
      state.deviceRemembered = !state.deviceRemembered;
      shell();
      toast(
        state.deviceRemembered
          ? "この端末で自動ログインを有効にしました。"
          : "この端末の自動ログインを解除しました。",
      );
    } catch {
      toast(
        "自動ログインの設定を保存できませんでした。ブラウザーの保存設定を確認してください。",
      );
    }
  });
  document
    .querySelectorAll("[data-queue-tags]")
    .forEach((el) => el.addEventListener("click", openTagQueue));
  document
    .querySelectorAll("[data-export-tags]")
    .forEach((el) => el.addEventListener("click", exportTags));
  document.querySelectorAll("[data-clear-tags]").forEach((el) =>
    el.addEventListener("click", async () => {
      if (
        state.tagBusy ||
        !confirm(
          "端末の下書きを取り消しますか？送信済みの変更は、GitHubのIssueを処理前に閉じて取り消してください。",
        )
      )
        return;
      try {
        if (
          localStorage.getItem("atlas-tag-draft") !== state.tagStoredVersion
        ) {
          toast(
            "別のタブで下書きが更新されました。必要な変更をファイルへ保存してから読み直してください。",
          );
          return;
        }
        localStorage.removeItem("atlas-tag-draft");
        state.tagStoredVersion = null;
      } catch {
        toast("端末の下書きを削除できませんでした。");
        return;
      }
      state.tagChanges.clear();
      state.tagRecoveryError = false;
      state.tagStorageError = false;
      setSnapshot(state.baseSnapshot);
      shell();
    }),
  );
  $("#study-period")?.addEventListener("change", (e) => {
    state.studyDays = Number(e.target.value);
    shell();
  });
  document
    .querySelectorAll("[data-go-settings]")
    .forEach((el) => el.addEventListener("click", () => navigate("settings")));
  document.querySelectorAll("#view [data-view]").forEach((el) => {
    if (!el.dataset.bound) {
      el.dataset.bound = "1";
      el.addEventListener("click", () => navigate(el.dataset.view));
    }
  });
  bindTags();
  $("#refresh")?.addEventListener("click", () => refresh(true));
  $("#search")?.addEventListener("input", (e) => {
    state.query = e.target.value;
    state.page = 0;
    updateCards();
  });
  for (const id of ["grouping", "settings-grouping"]) {
    document.getElementById(id)?.addEventListener("change", (e) => {
      state.groupBy = e.target.value;
      localStorage.setItem("atlas-grouping", state.groupBy);
      state.page = 0;
      if (state.view === "cards") updateCards();
      else toast("カードのまとめ方を保存しました。");
    });
  }
  $("#include-subdecks")?.addEventListener("change", (e) => {
    state.includeSubdecks = e.target.checked;
    localStorage.setItem("atlas-subdecks", String(state.includeSubdecks));
    state.page = 0;
    setSnapshot(state.baseSnapshot);
    shell();
  });
  $("#sort")?.addEventListener("change", (e) => {
    state.sort = e.target.value;
    state.page = 0;
    updateCards();
  });
  $("#due-only")?.addEventListener("change", (e) => {
    state.dueOnly = e.target.checked;
    state.page = 0;
    shell();
  });
  $("#export-cards")?.addEventListener("click", exportCards);
  bindCards();
  $("#timezone")?.addEventListener("change", (e) => {
    state.timezone = e.target.value;
    localStorage.setItem("atlas-timezone", state.timezone);
    setSnapshot(state.baseSnapshot);
    shell();
    toast("集計タイムゾーンを変更しました。");
  });
}

function bindTags() {
  document.querySelectorAll("[data-tag]").forEach((el) => {
    if (el.dataset.bound) return;
    el.dataset.bound = "1";
    el.addEventListener("click", () => {
      state.tag = el.dataset.tag;
      state.page = 0;
      navigate("cards");
    });
  });
}
function updateCards() {
  $("#card-results").innerHTML = cardResults();
  bindCards();
  bindTags();
}
let stopMediaObserver;
function bindMedia() {
  stopMediaObserver?.();
  const media = state.mediaURLs;
  if (!media.loadImage) return;
  media.isImageInUse = (id, url) => [...document.querySelectorAll('img')].some(image => image.dataset.mediaKey === id || image.dataset.mediaId === id || (url && image.getAttribute('src') === url));
  media.prune?.();
  stopMediaObserver = observeCardMedia(document, media, () => state.mediaURLs === media);
}

function bindCards() {
  bindMedia();
  document.querySelectorAll("[data-note-tags]").forEach((form) =>
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (state.tagBusy || state.busy || noteEditor.busy) return;
      if (noteEditor.has(Number(form.dataset.noteTags))) {
        toast(
          "このノートは本文変更が未反映です。本文の反映を確認してからタグを追加してください。",
        );
        return;
      }
      if (state.tagRecoveryError) {
        toast("以前の下書きを保存して取り消してから、タグを追加してください。");
        return;
      }
      try {
        const next = stageTags(
          state.baseSnapshot,
          state.tagChanges,
          Number(form.dataset.noteTags),
          form.elements.tags.value,
        );
        await saveTagChange(next);
      } catch (err) {
        toast(err.message);
      }
    }),
  );
  document.querySelectorAll("[data-undo-tags]").forEach((el) =>
    el.addEventListener("click", async () => {
      if (state.tagBusy || state.busy) return;
      const next = new Map(state.tagChanges);
      next.delete(Number(el.dataset.undoTags));
      await saveTagChange(next);
    }),
  );
  document.querySelectorAll("[data-answer]").forEach((el) =>
    el.addEventListener("click", () => {
      const id = Number(el.dataset.answer);
      state.expanded.has(id)
        ? state.expanded.delete(id)
        : state.expanded.add(id);
      updateCards();
      document.querySelector(`[data-answer="${id}"]`)?.focus();
    }),
  );
  document.querySelectorAll("[data-review-card]").forEach((el) =>
    el.addEventListener("click", () => submitReview(Number(el.dataset.reviewCard), el.dataset.reviewRating)),
  );
  $("#toggle-all")?.addEventListener("click", () => {
    const cards = selectedCards().slice(state.page * 20, (state.page + 1) * 20);
    const open = !cards.every((c) => state.expanded.has(c.id));
    cards.forEach((c) =>
      open ? state.expanded.add(c.id) : state.expanded.delete(c.id),
    );
    updateCards();
    $("#toggle-all")?.focus();
  });
  $("#prev-page")?.addEventListener("click", () => {
    state.page--;
    updateCards();
  });
  $("#next-page")?.addEventListener("click", () => {
    state.page++;
    updateCards();
  });
}
function exportCards() {
  const markdown =
    `# ${state.tag || state.decks.join("・") || "Anki カード一覧"}\n\n` +
    groupSelectedCards(selectedCards())
      .map(
        (group) =>
          `${group.name ? `## ${group.name.replaceAll("::", " / ")}\n\n` : ""}` +
          group.cards
            .map((c) => {
              const stat = state.stats.byCard.get(c.id);
              return `### ${c.front}\n\n${c.back}\n\nデッキ: ${c.deck} · タグ: ${c.tags.join(", ") || "なし"} · 正解率: ${percent(stat?.correct || 0, stat?.count || 0)}\n`;
            })
            .join("\n---\n\n"),
      )
      .join("\n\n");
  const url = URL.createObjectURL(
    new Blob([markdown], { type: "text/markdown;charset=utf-8" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = "anki-cards.md";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function refresh(notify = false) {
  if (noteEditor.busy || noteEditor.editing) {
    toast("本文の編集を閉じてから更新してください。");
    return;
  }
  if (state.busy) return;
  if (state.tagBusy) {
    toast("タグの保存が終わってから更新してください。");
    return;
  }
  state.busy = true;
  const key = state.masterKey;
  try {
    const snapshot = state.demo
      ? await demoSnapshot()
      : await decryptPackage(await fetchPackage(), key);
    if (state.masterKey !== key) return;
    if (
      state.tagChanges.size &&
      state.baseSnapshot &&
      (snapshot.source.kind !== state.baseSnapshot.source.kind ||
        snapshot.source.profile !== state.baseSnapshot.source.profile)
    )
      throw new Error(
        "公開データのプロフィールが変わりました。タグ変更を保存して取り消してから更新してください。",
      );
    noteEditor.checkSource(snapshot);
    await noteEditor.reconcile(snapshot);
    withTagChanges(snapshot, state.tagChanges);
    const urls = state.demo
      ? new Map()
      : await createMediaURLs(snapshot, key);
    if (state.masterKey !== key) {
      revokeMediaURLs(urls);
      return;
    }
    revokeMediaURLs(state.mediaURLs);
    state.mediaURLs = urls;
    await reconcileTagDraft(snapshot);
    if (state.masterKey !== key) return;
    setSnapshot(snapshot);
    void resumeTagReviews();
    shell();
    if (notify)
      toast(
        state.demo
          ? "デモデータを更新しました。"
          : "最後に届いたデータを読み込みました。",
      );
  } catch (err) {
    if (state.snapshot) toast(err.message);
    else login(err.message);
  } finally {
    state.busy = false;
  }
}
window.addEventListener("hashchange", () => {
  state.view = location.hash.slice(1);
  if (state.stats) shell();
});
if (state.demo) await refresh();
else {
  state.busy = true;
  try {
    const key = await loadDeviceKey();
    if (!key) login();
    else {
      state.deviceRemembered = true;
      await unlockSnapshot(key);
      shell();
    }
  } catch {
    // A network error or changed password must not erase the saved device key.
    login(
      "自動ログインできませんでした。通信状態を確認するか、閲覧パスワードでログインしてください。",
    );
  } finally {
    state.busy = false;
  }
}

const appBuild =
  document.querySelector('meta[name="anki-atlas-build"]')?.content || "";
watchUpdates({
  current: appBuild,
  safe: () =>
    !state.busy &&
    !state.tagBusy &&
    !$("#anki-quiz[aria-busy], #anki-quiz[data-round-active]") &&
    !(state.view !== "quiz" && practiceResume.current?.roundStarted && practiceResume.current?.selected) &&
    !$("#anki-quiz [data-answer-open]") &&
    !noteEditor.unsafe &&
    !(state.tagStorageError && state.tagChanges.size) &&
    !document.querySelector("dialog[open]") &&
    !$("#password")?.value &&
    !$("#login-form button")?.disabled &&
    ![...document.querySelectorAll(".tag-input-row input")].some((input) =>
      input.value.trim(),
    ),
  waiting: () =>
    toast("新しいアプリがあります。入力内容を保存すると自動で更新します。"),
  reload: (version) => {
    const url = new URL(location.href);
    url.searchParams.set("atlas-build", version);
    location.replace(url);
  },
  storage: sessionStorage,
});

function lockSession() {
  clearSharedReviews();
  practiceLifecycle?.abort();
  practiceResume.current = null;
  state.masterKey = null;
  tagReviewEntries.clear();
  revokeMediaURLs(state.mediaURLs);
  state.snapshot = null;
  state.stats = null;
  state.expanded.clear();
  state.tagChanges.clear();
  noteEditor.reset();
  state.baseSnapshot = null;
  $("#app").replaceChildren();
}
sessionChannel?.addEventListener("message", (event) => {
  if (event.data !== "logout" || state.demo || !state.masterKey) return;
  lockSession();
  state.deviceRemembered = false;
  login();
});
window.addEventListener("pagehide", () => { initialSnapshot.discard(); lockSession(); });
window.addEventListener("beforeunload", (event) => {
  if (
    state.tagBusy ||
    (state.tagStorageError && state.tagChanges.size) ||
    noteEditor.unsafe
  ) {
    event.preventDefault();
    event.returnValue = "";
  }
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted) location.reload();
});
