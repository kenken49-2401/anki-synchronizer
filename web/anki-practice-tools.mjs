// Anki review flags are independent from graded attempts. A false mark is
// retained so an older mark from another device cannot resurrect it.
export function combineReviewMarks(...sources) {
  const merged = Object.create(null);
  for (const source of sources) {
    for (const [id, mark] of Object.entries(source ?? {})) {
      const current = merged[id];
      if (!current || mark.updatedAt > current.updatedAt ||
          (mark.updatedAt === current.updatedAt && !mark.marked)) merged[id] = mark;
    }
  }
  return merged;
}

export function needsPracticeReview(cardId, marks, events) {
  return marks[cardId]?.marked ?? Boolean(events[0]?.needsReview);
}

export function makePracticeClock(now = () => performance.now()) {
  let held = 0, since = null;
  const value = () => held + (since === null ? 0 : Math.max(0, now() - since));
  return {
    value,
    running(shouldRun) {
      if (shouldRun && since === null) since = now();
      else if (!shouldRun && since !== null) { held = value(); since = null; }
    },
    reset(ms = 0) { held = Math.max(0, Number(ms) || 0); since = null; },
  };
}

export function aggregatePracticeDays(events, getDay, accepts = () => true) {
  const result = new Map();
  for (const event of events) {
    if (event.needsReview || !accepts(event.cardId)) continue;
    const day = getDay(event.answeredAt);
    if (!day) continue;
    if (!result.has(day)) result.set(day,{cards:new Set(), attempts:0, correct:0, ms:0});
    const data = result.get(day);
    data.cards.add(event.cardId);
    data.attempts++;
    data.correct += Number(event.correct);
    data.ms += Number(event.elapsedMs) || 0;
  }
  return result;
}
