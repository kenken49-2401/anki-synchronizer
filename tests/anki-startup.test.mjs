import test from "node:test";
import assert from "node:assert/strict";
import { snapshotPrefetch } from "../web/anki-startup.mjs";
import { dayKey, summarize, ankiStatistics } from "../web/stats.mjs";

test("startup revalidates ciphertext once, then falls back to the ordinary snapshot", async () => {
  const calls = [];
  const load = snapshotPrefetch(async (...args) => {
    calls.push(args);
    return calls.length;
  }, Date.now, "./snapshot-startup.enc.json");
  load.start();
  load.start();
  assert.equal(await load.take(), 1);
  assert.equal(calls[0][0], "./snapshot-startup.enc.json");
  assert.equal(calls[0][2].cache, "no-cache");
  assert.equal(await load.take(), 2);
  assert.deepEqual(calls[1], []);
});

test("an unavailable or expired startup package never prevents a fresh download", async () => {
  let time = 0;
  const load = snapshotPrefetch(async url => {
    if (url) throw new Error("not deployed");
    return "fresh";
  }, () => time, "./snapshot-startup.enc.json");
  load.start();
  assert.equal(await load.take(), "fresh");
  load.start();
  time += 300000;
  assert.equal(await load.take(), "fresh");
});

test("dashboard retention matches the detailed report across day boundaries", () => {
  const now = Date.parse("2026-11-02T12:00Z");
  const snapshot = {
    source: { history_scope: "collection" },
    cards: [{ id: 1, tags: [], deck: "Test" }],
    reviews: [0, 1, 2, 3, 4, 5, 6].map((i) => ({
      card_id: 1, id: Date.parse("2026-11-01T19:00Z") + (i - 2) * 3600000,
      ease: (i % 4) + 1, type: i % 4, last_interval: [0, 0, -86400, -1, 1, 21, null][i],
    })),
    orphan_reviews: [
      { card_id: 9, id: now, ease: 1, type: 1, last_interval: 1 },
      { card_id: 9, id: now + 1, ease: 3, type: 1, last_interval: 30 },
    ],
  };
  for (const timezone of ["Asia/Tokyo", "UTC", "America/New_York"]) {
    const options = { timezone, now, rolloverHour: 4 };
    const summary = summarize(snapshot, options);
    const report = ankiStatistics(snapshot, options).retention.find(r => r.period === "all").all;
    assert.deepEqual(summary.retention, { count: 5, correct: 3 });
    assert.deepEqual(summary.retention, { count: report.count, correct: report.correct });
    const counts = new Map();
    for (const r of [...snapshot.reviews, ...snapshot.orphan_reviews]) {
      const date = dayKey(r.id, timezone, 4);
      counts.set(date, (counts.get(date) || 0) + 1);
    }
    assert.deepEqual([...summary.byDay].map(([k, v]) => [k, v.count]), [...counts]);
  }
});
