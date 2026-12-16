import { dayKey, dueByStudyDay, studyReviews } from "./stats.mjs";
import { decryptData, encryptData } from "./vault.mjs";

const HOUR = 60 * 60 * 1000;
export const MAX_SNAPSHOT_AGE = HOUR;
export const SEND_LIMIT = 5;
const ACTIVE_QUEUES = [0, 1, 2, 3, 4];

export const activeCard = (card) => !card.suspended && ACTIVE_QUEUES.includes(card.queue);
export const hasSides = (card) => ["front", "back"].every(
  (side) => card[side]?.replace(/\[sound:[^\]]*\]/gi, "").trim() ||
  /<(?:img|math)(?:\s|>)/i.test(card[side + "_html"] ?? ""),
);
export const reviewKey = (card) => card.id + ":" + card.review_version;
const newestFirst = (a, b) => b.answeredAt - a.answeredAt || b.id.localeCompare(a.id);

export function reviewCounts(snapshot) {
  const counts = new Map();
  for (const review of studyReviews(snapshot)) {
    if (!counts.has(review.card_id)) counts.set(review.card_id, { correct: 0, total: 0 });
    const count = counts.get(review.card_id);
    count.total++;
    count.correct += Number(review.ease > 1);
  }
  return counts;
}

export function emptyQuiz() {
  return { format: "anki-atlas-quiz", version: 1, profiles: {} };
}

export function importCards(quiz, snapshot, counts = reviewCounts(snapshot)) {
  const scope = JSON.stringify([snapshot.source.kind, snapshot.source.profile]);
  const syncedAt = Date.parse(snapshot.synced_at);
  if (!Number.isFinite(syncedAt)) throw new Error("Ankiの更新時刻を確認できません。");
  const existing = quiz.profiles[scope];
  const profile = quiz.profiles[scope] ??= { baseline: {}, events: {}, paused: {}, syncedAt };
  if (syncedAt < profile.syncedAt) throw new Error("以前より古いAnkiデータです。表示を更新してください。");
  let changed = !existing || syncedAt > profile.syncedAt;
  profile.syncedAt = syncedAt;
  for (const card of snapshot.cards) {
    if (!Object.hasOwn(profile.baseline, card.id)) {
      profile.baseline[card.id] = counts.get(card.id) ?? { correct: 0, total: 0 };
      changed = true;
    }
  }
  return { profile, changed };
}

export function recordAnswer(profile, event) {
  if (Object.hasOwn(profile.events, event.id)) return false;
  profile.events[event.id] = event;
  return true;
}

export function quizHistory(profile) {
  const events = Object.values(profile.events).sort(newestFirst);
  const byCard = new Map();
  for (const event of events) {
    if (!byCard.has(event.cardId)) byCard.set(event.cardId, []);
    byCard.get(event.cardId).push(event);
  }
  return { events, byCard };
}

export function quizRate(profile, cardId, events) {
  if (!events.length) return { ...profile.baseline[cardId], initial: true };
  const graded = events.filter(event => !event.needsReview);
  return { correct: graded.filter((event) => event.correct).length, total: graded.length, initial: false };
}

export function rankCards(snapshot, profile, history, now) {
  const zone = snapshot.source.timezone || "Asia/Tokyo";
  const rollover = snapshot.source.rollover_hour ?? 4;
  const today = dayKey(now, zone, rollover);
  const ranked = [];
  for (const card of snapshot.cards) {
    // Older snapshots may lack queues. Allow quiz practice, while write-back
    // always requires an explicitly active scheduler queue.
    if (card.suspended || card.queue < 0 || profile.paused[card.id] || !hasSides(card)) continue;
    const events = history.byCard.get(card.id) ?? [];
    const last = events[0];
    const streak = events.findIndex((event) => !event.correct);
    const consecutive = streak < 0 ? events.length : streak;
    const due = dueByStudyDay(card, today, zone, rollover);
    const recentMiss = last && !last.correct && now - last.answeredAt <= 7 * 24 * HOUR;
    const cooling = last && now - last.answeredAt < (last.correct ? HOUR : 10 * 60 * 1000);
    const reason = cooling ? "続けて出題しないため待機中"
      : recentMiss ? "最近のクイズで不正解"
      : due ? "Ankiの期限に到達"
      : consecutive >= 3 ? "クイズで3回以上連続正解"
      : last ? "クイズの復習" : "クイズ未回答";
    const priority = cooling ? 5 : recentMiss ? 0 : due ? 1 : cumulativePriority(consecutive, last);
    ranked.push({ card, reason, priority, last: last?.answeredAt ?? 0 });
  }
  return ranked.sort((a, b) => a.priority - b.priority || a.last - b.last || a.card.id - b.card.id);
}

function cumulativePriority(consecutive, last) {
  if (consecutive >= 3) return 4;
  return last ? 3 : 2;
}

export function writebackCandidates(snapshot, profile, history, guards, now) {
  const age = now - Date.parse(snapshot.synced_at);
  if (snapshot.source.kind !== "ankiweb") return { rows: [], reason: "AnkiWebの公開データが必要です。" };
  if (!Number.isFinite(age) || age < -5 * 60 * 1000 || age > MAX_SNAPSHOT_AGE)
    return { rows: [], reason: "公開データの更新時刻が古いか不正です。直近1時間のAnkiWebデータが必要です。" };
  if (!guards.configured) return { rows: [], reason: "接続・設定で回答送信用のGitHubトークンを設定してください。" };
  const rows = [];
  for (const card of snapshot.cards) {
    const event = history.byCard.get(card.id)?.[0];
    if (!event || event.needsReview || !activeCard(card) || !hasSides(card) || profile.paused[card.id] ||
        !/^[a-f0-9]{64}$/.test(card.review_version ?? "") || event.reviewVersion !== card.review_version ||
        guards.pending.get(card.id) === card.review_version || guards.quizAttempts.has(reviewKey(card))) continue;
    rows.push({ card, event, rating: event.correct ? "good" : "again" });
  }
  return { rows: rows.sort((a, b) => newestFirst(a.event, b.event)), reason: "" };
}

export async function updateQuiz(key, action) {
  const slot = "anki-atlas-quiz:v1:" + new URL("./", import.meta.url).pathname;
  if (!navigator.locks) throw new Error("このブラウザーではクイズの競合を防止できません。");
  return navigator.locks.request(slot, async () => {
    const saved = localStorage.getItem(slot);
    const quiz = saved ? await decryptData(JSON.parse(saved), key) : emptyQuiz();
    if (quiz?.format !== "anki-atlas-quiz" || quiz.version !== 1 ||
        !quiz.profiles || typeof quiz.profiles !== "object" || Array.isArray(quiz.profiles))
      throw new Error("Ankiクイズの履歴を読み込めません。");
    const { result, changed } = await action(quiz);
    if (changed) localStorage.setItem(slot, JSON.stringify(await encryptData(quiz, key)));
    return result;
  });
}
