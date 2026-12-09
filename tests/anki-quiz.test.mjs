import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_SNAPSHOT_AGE, emptyQuiz, importCards, quizHistory, quizRate, rankCards,
  recordAnswer, reviewCounts, writebackCandidates,
} from "../web/anki-quiz-state.mjs";

const now = Date.parse("2026-12-09T10:00:00Z");
const version = "a".repeat(64);
const card = (id, options = {}) => ({
  id, note_id: 90, front: "Question " + id, back: "Answer " + id, queue: 2,
  review_version: version, ...options,
});
const snapshot = (cards, reviews = [], time = now) => ({
  source: { kind: "ankiweb", profile: "Synthetic", timezone: "UTC", rollover_hour: 0 },
  cards, reviews, synced_at: new Date(time).toISOString(),
});
const review = (id, card_id, ease, type = 1) => ({ id, card_id, ease, type });
const answer = (id, cardId, correct, answeredAt = now, reviewVersion = version) =>
  ({ id, cardId, correct, answeredAt, reviewVersion });

test("captures Anki successes once per card ID and preserves ungraded cards and history", () => {
  const collection = snapshot([card(1), card(2), card(3)], [
    review(1, 1, 1), review(2, 1, 2), review(3, 1, 3), review(4, 1, 4),
    review(5, 1, 4, 4), review(6, 1, 0), review(7, 2, 1),
  ]);
  const quiz = emptyQuiz();
  const { profile } = importCards(quiz, collection);
  assert.deepEqual(profile.baseline, {
    1: { correct: 3, total: 4 }, 2: { correct: 0, total: 1 }, 3: { correct: 0, total: 0 },
  });
  assert.deepEqual(quizRate(profile, 3, []), { correct: 0, total: 0, initial: true });

  const first = answer("first", 1, true, now - 2000);
  assert.equal(recordAnswer(profile, first), true);
  assert.equal(recordAnswer(profile, { ...first, correct: false }), false);
  recordAnswer(profile, answer("latest", 1, false));
  recordAnswer(profile, answer("middle", 2, true, now - 1000));
  assert.deepEqual(quizHistory(profile).events.map((event) => event.id), ["latest", "middle", "first"]);
  assert.deepEqual(quizRate(profile, 1, quizHistory(profile).byCard.get(1)), { correct: 1, total: 2, initial: false });

  const newer = snapshot([card(2), card(3), card(4)], [review(8, 3, 4), review(9, 4, 4)], now + 1000);
  assert.equal(importCards(quiz, newer).profile, profile);
  assert.equal(importCards(quiz, newer).changed, false);
  assert.deepEqual(reviewCounts(newer).get(3), { correct: 1, total: 1 });
  assert.deepEqual(profile.baseline[3], { correct: 0, total: 0 });
  assert.deepEqual(profile.baseline[4], { correct: 1, total: 1 });
  assert.equal(quizHistory(profile).events.length, 3);
  assert.throws(() => importCards(quiz, collection), /古いAnkiデータ/);
  assert.equal(Object.keys(importCards(quiz, { ...collection, source: { ...collection.source, profile: "Other" } }).profile.events).length, 0);
});

test("ranks errors and due dates above mastered cards, supports pause, and cools down immediately repeated cards", () => {
  const collection = snapshot([
    card(1, { due_date: "2026-12-09" }), card(2), card(3), card(4), card(5),
    card(6, { queue: -2 }), card(7, { back: "" }), card(8),
  ]);
  const { profile } = importCards(emptyQuiz(), collection);
  recordAnswer(profile, answer("wrong", 3, false, now - 20 * 60 * 1000));
  for (let n = 1; n <= 3; n++) recordAnswer(profile, answer("correct" + n, 4, true, now - n * 7200000));
  recordAnswer(profile, answer("cooling", 8, false, now - 10));
  profile.paused[5] = true;
  let ranked = rankCards(collection, profile, quizHistory(profile), now);
  assert.deepEqual(ranked.map(({ card }) => card.id), [3, 1, 2, 4, 8]);
  delete profile.paused[5];
  ranked = rankCards(collection, profile, quizHistory(profile), now);
  assert.deepEqual(ranked.map(({ card }) => card.id), [3, 1, 2, 5, 4, 8]);
});

test("writeback chooses the latest matching quiz event, never sends baseline or an obsolete version", () => {
  const collection = snapshot([
    card(1), card(2), card(3), card(4), card(5, { queue: -2 }),
    card(6, { suspended: true }), card(7), card(8, { review_version: "b".repeat(64) }),
    card(9), card(10),
  ], [review(1, 10, 4)]);
  const { profile } = importCards(emptyQuiz(), collection);
  profile.paused[7] = true;
  for (let id = 1; id <= 9; id++) recordAnswer(profile, answer("answer-" + id, id, id === 2, now - id));
  recordAnswer(profile, answer("newest", 1, false));
  recordAnswer(profile, answer("previous version", 9, true, now, "b".repeat(64)));
  const guards = { configured: true, pending: new Map([[3, version]]), quizAttempts: new Set(["4:" + version]) };
  const history = quizHistory(profile);
  const result = writebackCandidates(collection, profile, history, guards, now);
  assert.deepEqual(result.rows.map(({ event, rating }) => [event.id, rating]), [
    ["newest", "again"], ["answer-2", "good"],
  ]);
  assert.match(writebackCandidates(collection, profile, history, guards, now + MAX_SNAPSHOT_AGE + 1).reason, /直近1時間/);
  assert.match(writebackCandidates(collection, profile, history, { ...guards, configured: false }, now).reason, /トークン/);
});
