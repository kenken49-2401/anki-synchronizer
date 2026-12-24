export function catalogProgress(counts, title) {
  const result = document.createElement("small");
  result.className = "catalog-progress";
  const track = document.createElement("span");
  track.className = "catalog-track";
  track.setAttribute("aria-hidden", "true");
  const legend = document.createElement("span");
  legend.className = "catalog-legend";
  const states = [["correct","正解"],["wrong","不正解"],["review","要復習"],["pending","未回答"]];
  const total = states.reduce((n,[key]) => n + (counts?.[key] ?? 0), 0);
  result.setAttribute("aria-label", title + " 全" + total + "問");
  for (const [key,label] of states) {
    const n = counts?.[key] ?? 0;
    const segment = document.createElement("span");
    segment.dataset.state = key;
    segment.style.width = (total ? 100 * n / total : 0) + "%";
    track.append(segment);
    const item = document.createElement("span");
    item.dataset.state = key;
    item.textContent = label + " " + n;
    legend.append(item);
  }
  result.append(legend, track);
  return result;
}

export function questionCatalog(questions, title, read) {
  const counts = {correct:0, wrong:0, review:0, pending:0};
  const unique = new Map(questions.map(q => [q.id,q]));
  for (const q of unique.values()) {
    const s = read(q);
    const key = s.review?.marked ? "review" : !s.attempts ? "pending" : s.lastCorrect ? "correct" : "wrong";
    counts[key]++;
  }
  return catalogProgress(counts,title);
}
