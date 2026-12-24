import { limitSeconds, countdown } from "./quiz-time-limits.mjs";
import { configureQuizCloud, quizCloudSettings, syncAtlasHistory } from "./anki-history-cloud.mjs?v=3";
import { combineReviewMarks, needsPracticeReview, makePracticeClock, aggregatePracticeDays } from "./anki-practice-tools.mjs?v=1";
import { dayKey, deckTree, filterCards } from "./stats.mjs";
import { decryptPackage, fetchPackage } from "./vault.mjs";
import { enqueueQuizReview, flushQuizReviews, loadQuizReviewOutbox, loadReviewStatus, submitAutomaticReview } from "./review-auto.mjs?v=4";
import {
  MAX_SNAPSHOT_AGE, SEND_LIMIT, activeCard, hasSides, importCards, quizHistory, quizRate, rankCards,
  recordAnswer, reviewCounts, reviewKey, updateQuiz, writebackCandidates,
} from "./anki-quiz-state.mjs?v=2";

function el(tag, value, className) {
  const node = document.createElement(tag);
  if (value !== undefined) node.textContent = value;
  if (className) node.className = className;
  return node;
}

function action(label, handler, primary = false) {
  const button = el("button", label, "button " + (primary ? "primary" : "subtle"));
  button.type = "button";
  button.addEventListener("click", handler);
  return button;
}

function makeDeckPicker(nodes, label) {
  const badges = [];
  function addBadge(element, deck, children) {
    const badge = el("span", undefined, "atlas-deck-stats");
    badge.hidden = true;
    badge.style.cssText = "margin-inline-start:auto;text-align:end;font-variant-numeric:tabular-nums;flex-shrink:0";
    element.append(badge);
    badges.push({badge, deck, children});
  }
  const root = el("div", undefined, "anki-deck-picker");
  root.setAttribute("role", "group");
  root.setAttribute("aria-label", label);
  const selected = new Map();
  const branches = new Map();
  let change;

  function choice(name, title, accessibleName = title) {
    const button = action(title, () => change(name));
    button.classList.add("anki-deck-choice");
    button.setAttribute("aria-label", accessibleName);
    selected.set(name, button);
    addBadge(button, name, name === null);
    return button;
  }

  function appendNodes(container, parent) {
    for (const node of nodes.get(parent) ?? []) {
      const title = node.name.split("::").at(-1) || "名前なし";
      const path = node.name.replaceAll("::", " / ") || title;
      if (!nodes.has(node.name)) {
        container.append(choice(node.name, title, path));
        continue;
      }
      const branch = el("details", undefined, parent === null ? "section-group" : "section-topic");
      const summary = el("summary", title);
      summary.setAttribute("aria-label", path + "の子デッキ");
      addBadge(summary, node.name, true);
      branch.append(summary);
      branches.set(node.name, branch);
      const children = el("div", undefined, node.depth < 5 ? "anki-deck-children indented" : "anki-deck-children");
      if (node.directCount) children.append(choice(node.name, title + "を選択", path + "を選択"));
      appendNodes(children, node.name);
      branch.append(children);
      container.append(branch);
    }
  }

  const heading = el("p");
  root.append(heading, choice(null, "すべてのデッキ"));
  appendNodes(root, null);
  const scope = el("label", "子デッキも含める");
  const include = el("input");
  include.type = "checkbox";
  include.addEventListener("change", () => change(current, include.checked));
  scope.prepend(include);
  root.append(scope);

  let current;
  return (name, includeSubdecks, handler, statsFor) => {
    current = name;
    heading.textContent = label + " · " + (name === null ? "すべてのデッキ" : name.replaceAll("::", " / ") || "名前なし");
    include.checked = includeSubdecks;
    include.disabled = name === null || !branches.has(name);
    change = (next, nextInclude = include.checked) => {
      const focused = root.contains(document.activeElement) ? document.activeElement : null;
      handler(next, nextInclude);
      focused?.focus({ preventScroll: true });
    };
    for (const [id, button] of selected) {
      button.disabled = false;
      button.setAttribute("aria-pressed", String(id === name));
    }
    for (const {badge, deck, children} of badges) {
      const stats = statsFor?.(deck, children || (includeSubdecks && branches.has(deck)));
      badge.hidden = !stats?.cards;
      if (badge.hidden) continue;
      const label = stats.attempts ? `正答率 ${Math.round(stats.correct / stats.attempts * 100)}% · ${stats.answered}/${stats.cards}問` : `未採点 · ${stats.answered}/${stats.cards}問`;
      badge.replaceChildren(el("small", label));
      const bar = el("progress");
      bar.style.cssText = "display:block;width:100%;height:5px;min-width:70px;margin-top:3px;accent-color:var(--accent)";
      bar.max = stats.cards;
      bar.value = stats.latestCorrect;
      bar.setAttribute("aria-label", `直近正解 ${stats.latestCorrect} / ${stats.cards}問`);
      badge.append(bar);
    }
    return root;
  };
}

function practiceButton(label, handler, style = "secondary") {
  const button = action(label, handler);
  button.className = style;
  return button;
}

function catalogProgress(stats, title) {
  const result = el("small", undefined, "catalog-progress");
  const correct = stats?.solved ?? 0, total = stats?.cards ?? 0;
  const bar = el("progress");
  bar.max = Math.max(1, total);
  bar.value = correct;
  bar.hidden = !total;
  bar.setAttribute("aria-label", title + " の正解済み問題数");
  result.append(`正解済み ${correct} / ${total} 問`, bar);
  return result;
}

// The range tree selects multiple decks. The catalog starts one deck directly.
// Build them together so a parent with its own cards has the same scope in both.
function makeMultiPracticePicker(nodes, statsFor, scope, onChange, branchState, catalogState, openDeck) {
  const root = el("div");
  root.setAttribute("role", "group");
  root.setAttribute("aria-label", "出題デッキ");
  const deckNames = [...nodes.values()].flat().filter(node => node.directCount).map(node => node.name);
  // null means all decks. An empty array is an explicit empty selection.
  const selected = new Set(scope ?? deckNames);
  const descendants = new Map();
  for (const name of deckNames) {
    const parts = name.split("::");
    for (let n = 1; n <= parts.length; n++) {
      const key = parts.slice(0, n).join("::");
      if (!descendants.has(key)) descendants.set(key, []);
      descendants.get(key).push(name);
    }
  }
  const choices = [], rows = [], branches = [];
  const actions = el("div", undefined, "scope-actions");
  const search = el("input");
  search.type = "search";
  search.placeholder = "デッキを検索";
  search.setAttribute("aria-label", search.placeholder);
  search.autocomplete = "off";
  const tree = el("ul", undefined, "scope-list");
  const empty = el("p", "該当するデッキがありません", "muted");
  empty.hidden = true;
  const catalog = el("section", undefined, "stack deck-catalog");
  catalog.append(el("h2", "デッキから始める"));
  function refresh() {
    for (const {box, keys} of choices) {
      const count = keys.filter(key => selected.has(key)).length;
      box.checked = count === keys.length;
      box.indeterminate = count > 0 && count < keys.length;
    }
  }
  function update() {
    refresh();
    onChange(selected.size === deckNames.length ? null : [...selected]);
  }
  actions.append(
    practiceButton("全選択", () => { deckNames.forEach(name => selected.add(name)); update(); }),
    practiceButton("選択をクリア", () => { selected.clear(); update(); }),
    search,
  );
  root.append(actions, tree, empty);
  function checkbox(title, name, keys, includeChildren) {
    const label = el("label", undefined, "scope-choice");
    const box = el("input");
    box.type = "checkbox";
    box.setAttribute("aria-label", name.replaceAll("::", " / ") + (includeChildren ? "（子デッキを含む）" : ""));
    box.addEventListener("change", () => {
      for (const key of keys) box.checked ? selected.add(key) : selected.delete(key);
      update();
    });
    choices.push({box, keys});
    label.append(box, el("span", title), catalogProgress(statsFor(name, includeChildren), title));
    return label;
  }
  function append(container, section, parent, directCount = 0) {
    const siblings = nodes.get(parent) ?? [];
    const list = el("ul", undefined, "section-list");
    function link(title, name, keys, includeChildren = false) {
      const item = el("li");
      const button = practiceButton("", () => openDeck(title, keys), "section-link");
      const heading = el("span", undefined, "section-title");
      heading.append(el("strong", title));
      button.setAttribute("aria-label", name.replaceAll("::", " / ") + (includeChildren ? "と子デッキ" : "") + "の練習");
      button.append(heading, catalogProgress(statsFor(name, includeChildren), title));
      item.append(button);
      list.append(item);
    }
    function leaf(title, name) {
      const row = el("li");
      row.append(checkbox(title, name, [name], false));
      rows.push({row, name});
      container.append(row);
      link(title, name, [name]);
    }
    if (parent) {
      const title = parent.split("::").at(-1);
      const keys = descendants.get(parent);
      link(title + "をまとめて練習", parent, keys, true);
      if (directCount) leaf(title + "（このデッキのみ）", parent);
    }
    for (const node of siblings) {
      const name = node.name;
      const title = name.split("::").at(-1) || "名前なし";
      if (!nodes.has(name)) {
        leaf(title, name);
        continue;
      }
      const group = el("li", undefined, "scope-group");
      const head = el("div", undefined, "scope-head");
      const children = el("ul", undefined, "scope-list");
      children.id = "atlas-range-group-" + choices.length;
      const toggle = practiceButton("", () => setOpen(children.hidden, true), "scope-chevron");
      toggle.setAttribute("aria-controls", children.id);
      function setOpen(open, remember = false) {
        children.hidden = !open;
        toggle.textContent = open ? "▾" : "▸";
        toggle.setAttribute("aria-expanded", String(open));
        toggle.setAttribute("aria-label", title + (open ? "を折りたたむ" : "を展開"));
        if (remember && !search.value.trim()) branchState.set(name, open);
      }
      setOpen(branchState.get(name) ?? false);
      const keys = descendants.get(name);
      head.append(toggle, checkbox(title, name, keys, true));
      group.append(head, children);
      container.append(group);
      branches.push({group, keys, setOpen, name});

      const details = el("details", undefined, (parent ? "section-topic" : "section-group") + " catalog-group");
      details.open = catalogState.get(name) ?? siblings.length === 1;
      details.addEventListener("toggle", () => catalogState.set(name, details.open));
      const summary = el("summary", title);
      summary.append(catalogProgress(statsFor(name, true), title));
      details.append(summary);
      append(children, details, name, node.directCount);
      section.append(details);
    }
    if (list.childElementCount) section.insertBefore(list, section.querySelector("details"));
  }
  function normalize(value) {
    return value.normalize("NFKC").toLocaleLowerCase("ja").replaceAll("::", " ");
  }
  search.addEventListener("input", () => {
    const terms = normalize(search.value).trim().split(/\s+/u).filter(Boolean);
    const visibleKeys = new Set(deckNames.filter(name => terms.every(term => normalize(name).includes(term))));
    for (const {row, name} of rows) row.hidden = !visibleKeys.has(name);
    for (const {group, name, keys, setOpen} of branches) {
      group.hidden = !keys.some(key => visibleKeys.has(key));
      setOpen(terms.length ? !group.hidden : (branchState.get(name) ?? false));
    }
    empty.hidden = visibleKeys.size !== 0;
  });
  append(tree, catalog, null);
  refresh();
  return {root, catalog};
}

function deckPracticeStats(snapshot, history, paused) {
  const summary = new Map(), direct = new Map();
  function add(map, name, solved) {
    const stats = map.get(name) ?? { cards: 0, solved: 0 };
    stats.cards++;
    if (solved) stats.solved++;
    map.set(name, stats);
  }
  for (const card of snapshot.cards) {
    if (card.suspended || card.queue < 0 || paused[card.id] || !hasSides(card)) continue;
    const solved = history.byCard.get(card.id)?.some(event => event.correct && !event.needsReview);
    add(direct, card.deck, solved);
    const parts = card.deck.split("::");
    for (let i = 1; i <= parts.length; i++) add(summary, parts.slice(0, i).join("::"), solved);
  }
  return (deck, children) => (children ? summary : direct).get(deck);
}

const PRACTICE_FILTERS = [
  ["all", "すべての問題"],
  ["answered", "一度以上解いた問題"],
  ["missed", "前回不正解"],
  ["review", "前回不正解・要復習"],
  ["ever-missed", "一度でも不正解"],
  ["low", "正答率が低い"],
  ["unseen", "未回答のみ"],
];

function matchesPracticeFilter(events, filter, threshold, needsReview) {
  const last = events.find(event => !event.needsReview);
  const lastWrong = last?.correct === false;
  switch (filter) {
    case "answered": return Boolean(last);
    case "missed": return lastWrong;
    case "review": return lastWrong || needsReview;
    case "ever-missed": return events.some(event => !event.correct && !event.needsReview);
    case "low": {
      const graded = events.filter(event => !event.needsReview);
      return graded.length > 0 && graded.filter(event => event.correct).length * 100 < threshold * graded.length;
    }
    case "unseen": return !last;
    default: return true;
  }
}

function rateText(rate) {
  return rate?.total ? Math.round(rate.correct / rate.total * 100) + "%（" + rate.correct + " / " + rate.total + "）" : "未回答";
}

const timestamp = (ms) => new Date(ms).toLocaleString("ja-JP", { dateStyle: "medium", timeStyle: "medium" });
const description = (card) => `${card.deck} · ${card.front?.trim().slice(0, 64) || "図・書式付きカード"} · #${card.id}`;
const sameSource = (a, b) => a.source.kind === b.source.kind && a.source.profile === b.source.profile;

export function mountAnkiQuiz(root, { snapshot, key, cardHTML, bindMedia, cardAccuracyMarkup, isCurrent, notify, mode = "all", autoSync = false, standardAnswer = false, cloudHistory = false, signal, practiceResume }) {
  if (!key) {
    root.replaceChildren(el("p", "Ankiクイズは閲覧パスワードでログインすると利用できます。"));
    return;
  }
  const progress = el("p", "クイズ履歴を復号しています…", "muted");
  progress.setAttribute("role", "status");
  const syncStatus = el("p", "", "muted anki-quiz-grade-status");
  syncStatus.setAttribute("role", "status");
  const practice = el("section", undefined, "panel anki-quiz-panel");
  const management = el("section", undefined, "panel anki-quiz-panel");
  const sync = el("section", undefined, "panel anki-quiz-panel");
  const cloudStatus = el("p", "", "muted");
  cloudStatus.setAttribute("role", "status");
  const cloudDetails = el("details", undefined, "anki-quiz-cloud-settings");
  cloudDetails.append(el("summary", "GitHub成績同期"));
  const syncLabel = el("label", "一問一答クイズと同じGitHub設定で演習成績を同期");
  const syncToggle = el("input");
  syncToggle.type = "checkbox";
  syncLabel.prepend(syncToggle);
  const cloudForm = el("form", undefined, "anki-quiz-cloud-form");
  const tokenLabel = el("label", "成績同期用GitHubトークン");
  const recoveryLabel = el("label", "成績同期用の復号キー");
  const token = el("input");
  const recovery = el("input");
  for (const input of [token, recovery]) {
    input.type = "password";
    input.autocomplete = "off";
    input.required = true;
  }
  tokenLabel.append(token);
  recoveryLabel.append(recovery);
  const cloudSave = el("button", "検証してこのタブに設定", "button subtle");
  cloudSave.type = "submit";
  cloudForm.append(tokenLabel, recoveryLabel, cloudSave);
  cloudForm.hidden = Boolean(quizCloudSettings());
  const cloudEdit = action("同期設定を変更", () => {
    cloudForm.hidden = !cloudForm.hidden;
    if (!cloudForm.hidden) token.focus();
  });
  cloudEdit.hidden = !cloudForm.hidden;
  cloudDetails.append(syncLabel, cloudEdit, cloudForm, cloudStatus);
  const cloudOptIn = "anki-atlas:quiz-history-sync:v1";
  try { syncToggle.checked = localStorage.getItem(cloudOptIn) === "yes"; } catch {}
  cloudStatus.textContent = "一問一答クイズと同じGitHubトークン・復号キーを使用。Ankiへの回答送信とは別です。";
  root.replaceChildren(progress, ...(autoSync ? [syncStatus] : []), ...(mode === "practice" ? [practice] : mode === "stats" ? [management, sync] : [practice, management, sync]), ...(cloudHistory ? [cloudDetails] : []));

  const live = () => !signal?.aborted && root.isConnected && isCurrent();
  const counts = reviewCounts(snapshot);
  const cards = new Map(snapshot.cards.map((card) => [card.id, card]));
  const seen = new Set();
  const writeable = autoSync && snapshot.source.kind === "ankiweb";
  const scope = JSON.stringify([snapshot.source.kind, snapshot.source.profile]);
  const cardVersions = writeable
    ? new Map(snapshot.cards.filter(card => activeCard(card) && /^[a-f0-9]{64}$/.test(card.review_version ?? "")).map(card => [card.id, card.review_version]))
    : null;
  const freshVersions = () => {
    const age = Date.now() - Date.parse(snapshot.synced_at);
    return Number.isFinite(age) && age >= -5 * 60_000 && age <= MAX_SNAPSHOT_AGE ? cardVersions : null;
  };
  let draining = false;
  const onlineListener = () => {
    if (!live()) window.removeEventListener("online", onlineListener);
    else void drain();
  };
  if (writeable) {
    window.addEventListener("online", onlineListener);
    signal?.addEventListener("abort", () => window.removeEventListener("online", onlineListener), {once: true});
  }
  function showQueue(queue) {
    if (!live()) return;
    const items = queue.entries ?? [];
    const queued = items.filter(item => item.status === "queued" || item.status === "blocked").length;
    const blocked = items.filter(item => item.status === "blocked" && item.message).at(-1);
    const unknown = items.filter(item => item.status === "unknown").length;
    const stale = items.filter(item => item.status === "stale").length;
    const sent = items.filter(item => item.status === "submitted").length;
    const parts = [
      queued && (!queue.configured ? `送信待ち ${queued}件（成績の「Ankiへの送信設定」でトークンを設定）`
        : !freshVersions() ? `送信待ち ${queued}件（Ankiデータを更新してください）` : `送信待ち ${queued}件`),
      blocked?.message,
      unknown && `送信結果未確認 ${unknown}件（自動で再送しません）`,
      stale && `Anki側で更新されたため送信せず ${stale}件`,
      sent && `送信受付 ${sent}件（AnkiWebへの反映は別途確認）`,
    ].filter(Boolean);
    syncStatus.textContent = parts.length ? parts.join(" · ") :
      queue.configured ? "採点を確定したカードだけAnkiへ送ります。" : "採点を確定した回答はこの端末に保存します。Ankiへの送信にはトークンの設定が必要です。";
  }
  const nodes = new Map();
  for (const node of deckTree(snapshot.cards)) {
    const parent = node.depth ? node.name.slice(0, node.name.lastIndexOf("::")) : null;
    if (!nodes.has(parent)) nodes.set(parent, []);
    nodes.get(parent).push(node);
  }
  const practicePicker = !standardAnswer && makeDeckPicker(nodes, "出題デッキ");
  const reportPicker = makeDeckPicker(nodes, "成績のデッキ");
  let practiceDeck = null;
  let practiceSubdecks = true;
  let practiceScope = null;
  const rangeBranchState = new Map(), catalogState = new Map();
  let practiceFilter = "all", practiceThreshold = 80;
  let profile, history, selected, revealed = false, busy = false;
  const trail = [];
  let reviewIndex = null, resultOpener = null, roundSize = 0;
  let roundQueue = [], roundCursor = 0, timerText, remainingText, timerId;
  let draft = '', started = performance.now(), elapsed = 0, done = 0, right = 0, reviewCount = 0;
  let draftReview, marks = Object.create(null);
  const practiceClock = makePracticeClock(), roundClock = makePracticeClock();
  let logLimit = 25;
  let reportFilter = "all";
  let reportLimit = 25;
  let reportDeck = null;
  let reportSubdecks = true;
  let dailyDeck = "", dailyDate = "";
  let reviewStatus;
  let preview;
  let syncMessage = "";

  function withProfile(source, currentCounts, change = () => false) {
    return updateQuiz(key, (quiz) => {
      if (!live()) throw new Error("クイズを開き直してください。");
      const imported = importCards(quiz, source, currentCounts);
      const saved = change(imported.profile);
      return { result: imported.profile, changed: imported.changed || saved };
    });
  }

  function rememberProfile(value) {
    profile = value;
    history = quizHistory({...value, events: {...value.cloudEvents, ...value.events}});
    marks = combineReviewMarks(value.cloudReviewMarks, value.reviewMarks);
  }

  function practiceNeedsReview(cardId) {
    return needsPracticeReview(cardId, marks, history.byCard.get(cardId) ?? []);
  }

  function setPracticeReview(data, cardId, marked) {
    const merged = combineReviewMarks(data.cloudReviewMarks, data.reviewMarks);
    const prior = merged[cardId];
    data.reviewMarks ??= {};
    data.reviewMarks[cardId] = {marked, updatedAt: Math.max(Date.now(), (prior?.updatedAt ?? 0) + 1)};
  }

  async function togglePracticeReview(card, button, desired) {
    if (busy || !live()) return;
    const marked = desired ?? !practiceNeedsReview(card.id);
    let saved = false;
    await run(async () => {
      const value = await withProfile(snapshot, counts, data => {
        setPracticeReview(data, card.id, marked);
        return true;
      });
      if (!live()) return;
      rememberProfile(value);
      saved = true;
    });
    if (saved) {
      notify(marked ? "要復習を付けました。" : "要復習を解除しました。");
      const row = button?.dataset.reviewMarkRow;
      const fromManagement = button?.dataset.reviewMarkCard !== undefined;
      const restored = fromManagement ? management.querySelector(`[data-review-mark-card="${card.id}"]`) :
        row === undefined ? practice.querySelector("[data-review-mark-current]") :
        practice.querySelector(`[data-review-mark-row="${row}"]`);
      restored?.focus({preventScroll:true});
      void synchronizeHistory();
    }
  }

  let cloudRunning = false, cloudPending = false;
  let cloudRequest, cloudSetup;
  const stopCloud = () => { cloudRequest?.abort(); cloudSetup?.abort(); cloudPending = false; };
  async function synchronizeHistory() {
    if (!cloudHistory || !live() || !profile || !syncToggle.checked) return;
    const settings = quizCloudSettings();
    if (!settings) {
      cloudStatus.textContent = "一問一答クイズと同じトークン・復号キーを設定してください。演習成績は端末に保存済みです。";
      cloudForm.hidden = false;
      return;
    }
    cloudPending = true;
    if (cloudRunning) return;
    cloudRunning = true;
    const controller = cloudRequest = new AbortController();
    try {
      while (cloudPending && live() && syncToggle.checked) {
        cloudPending = false;
        cloudStatus.textContent = "GitHubと成績を同期中…";
        const localKey = "anki-atlas:quiz-history-device:v1";
        const device = localStorage.getItem(localKey) || crypto.randomUUID();
        localStorage.setItem(localKey, device);
        let local;
        const remote = await syncAtlasHistory(settings, scope, device,
          async () => (local = await withProfile(snapshot, counts)).events, fetch, controller.signal,
          () => local?.reviewMarks ?? {});
        if (!live() || controller.signal.aborted || !syncToggle.checked) return;
        // Cache separately. Remote grades must never enter Anki's write queue.
        const updated = await withProfile(snapshot, counts, (data) => {
          if (controller.signal.aborted || !syncToggle.checked) return false;
          if (JSON.stringify(data.cloudEvents ?? {}) === JSON.stringify(remote.events) &&
              JSON.stringify(data.cloudReviewMarks ?? {}) === JSON.stringify(remote.reviewMarks)) return false;
          data.cloudEvents = remote.events;
          data.cloudReviewMarks = remote.reviewMarks;
          return true;
        });
        if (live()) {
          rememberProfile(updated);
          if (standardAnswer && !roundStarted && !busy) renderPractice();
        }
      }
      if (live() && !controller.signal.aborted && syncToggle.checked)
        cloudStatus.textContent = "GitHubに成績を同期しました。";
    } catch (error) {
      if (live() && !controller.signal.aborted && syncToggle.checked)
        cloudStatus.textContent = error.message + " この端末の成績は保存済みです。";
    } finally {
      cloudRunning = false;
      if (live() && cloudPending && syncToggle.checked) void synchronizeHistory();
    }
  }
  if (cloudHistory) {
    const retry = () => { if (live()) void synchronizeHistory(); };
    window.addEventListener("online", retry);
    signal?.addEventListener("abort", () => { window.removeEventListener("online", retry); stopCloud(); }, {once:true});
    cloudForm.addEventListener("submit", async event => {
      event.preventDefault();
      if (!live() || cloudSave.disabled) return;
      cloudSave.disabled = true;
      const controller = cloudSetup = new AbortController();
      try {
        await configureQuizCloud({token:token.value.trim(), recoveryKey:recovery.value.trim()}, fetch, controller.signal);
        if (!live()) return;
        cloudForm.hidden = true;
        cloudEdit.hidden = false;
        cloudStatus.textContent = "このタブのGitHub成績同期設定を確認しました。";
        retry();
      } catch (error) {
        if (live() && !controller.signal.aborted) cloudStatus.textContent = error.message;
      } finally {
        token.value = recovery.value = "";
        cloudSave.disabled = false;
      }
    });
    syncToggle.addEventListener("change", () => {
      try { localStorage.setItem(cloudOptIn, syncToggle.checked ? "yes" : "no"); }
      catch { syncToggle.checked = false; }
      if (syncToggle.checked) retry();
      else { stopCloud(); cloudStatus.textContent = "この端末からのGitHub成績同期はオフです。"; }
    });
  }

  async function run(operation, forSync = false) {
    if (busy || !live()) return;
    busy = true;
    root.setAttribute("aria-busy", "true");
    root.querySelectorAll("button, select, .anki-deck-picker input, .practice-scope input").forEach((control) => {
      if (!cloudDetails.contains(control)) control.disabled = true;
    });
    try {
      await operation();
    } catch (error) {
      if (live()) {
        const message = error.message || "Ankiクイズの処理に失敗しました。";
        if (forSync) syncMessage = message;
        else progress.textContent = message;
      }
    } finally {
      busy = false;
      if (live()) {
        root.removeAttribute("aria-busy");
        if (profile) render();
      }
    }
  }

  function rankedForDeck() {
    const exact = standardAnswer && practiceScope !== null ? new Set(practiceScope) : null;
    const deckScope = exact ? { ...snapshot, cards: snapshot.cards.filter(card => exact.has(card.deck)) } : practiceDeck === null ? snapshot : {
      ...snapshot, cards: filterCards(snapshot.cards, { decks: [practiceDeck], includeSubdecks: practiceSubdecks }),
    };
    return rankCards(deckScope, profile, history, Date.now());
  }

  function refreshPracticeClock(focused = document.hasFocus()) {
    if (!standardAnswer) return;
    const active = Boolean(live() && roundStarted && selected && focused && document.visibilityState !== "hidden");
    roundClock.running(active);
    practiceClock.running(active && !revealed && reviewIndex === null);
  }

  function updateTimer() {
    if (!timerText?.isConnected) return;
    const totalMs = standardAnswer ? roundClock.value() : elapsed;
    if (remainingText?.isConnected && selected && reviewIndex === null) {
      const limit = limitSeconds(selected.card);
      const ms = practiceClock.value();
      remainingText.textContent = countdown(limit, ms);
      remainingText.classList.toggle("low-time", limit - ms / 1000 <= 5);
      if (ms >= limit * 1000 && !revealed && !busy && live() && document.hasFocus() && !document.hidden) {
        practice.querySelector(".anki-standard button.unknown:enabled")?.click();
      }
    }
    const label = "解答時間 " + Math.floor(totalMs / 1000) + "秒";
    if (timerText.textContent !== label) timerText.textContent = label;
  }

  function selectNext() {
    selected = standardAnswer ? roundQueue[roundCursor++] : rankedForDeck().find(({ card }) => !seen.has(card.id));
    revealed = false;
    reviewIndex = null;
    draft = '';
    draftReview = undefined;
    started = performance.now();
    practiceClock.reset();
    refreshPracticeClock();
  }

  function filteredRound(ranked) {
    return ranked.filter(({card}) => matchesPracticeFilter(history.byCard.get(card.id) ?? [], practiceFilter, practiceThreshold, practiceNeedsReview(card.id)));
  }

  function resetRound(ranked = standardAnswer ? filteredRound(rankedForDeck()) : rankedForDeck()) {
    seen.clear();
    trail.length = 0;
    resultOpener = null;
    roundSize = ranked.length;
    roundQueue = standardAnswer ? ranked : [];
    roundCursor = 0;
    elapsed = done = right = reviewCount = 0;
    roundClock.reset();
    selectNext();
  }

  let roundStarted = !standardAnswer, mountedPractice = false;
  let pendingAnswer, pendingPause;

  function checkpointPractice() {
    if (!mountedPractice || !standardAnswer || !practiceResume) return;
    practiceClock.running(false);
    roundClock.running(false);
    practiceResume.current = {
      key, scope, snapshotAt: snapshot.synced_at, roundStarted,
      practiceDeck, practiceSubdecks, practiceScope, practiceFilter, practiceThreshold,
      roundQueue, roundCursor, roundSize, selected, seen: [...seen], trail: [...trail],
      draft, draftReview, revealed, reviewIndex, resultOpener, elapsed, done, right, reviewCount, pendingAnswer, pendingPause,
      activeMs: selected ? practiceClock.value() : 0, roundMs: roundClock.value(),
    };
  }

  function restorePractice() {
    const saved = practiceResume?.current;
    if (!standardAnswer || !saved || saved.key !== key || saved.scope !== scope ||
        saved.snapshotAt !== snapshot.synced_at) return;
    ({roundStarted, practiceDeck, practiceSubdecks, practiceScope, practiceFilter, practiceThreshold,
      roundQueue, roundCursor, roundSize, selected, draft, draftReview, revealed, reviewIndex,
      elapsed, done, right, reviewCount} = saved);
    practiceScope ??= null;
    resultOpener = saved.resultOpener ?? null;
    for (const id of saved.seen) seen.add(id);
    trail.push(...saved.trail);
    practiceClock.reset(saved.activeMs);
    roundClock.reset(saved.roundMs ?? (elapsed + saved.activeMs));
    refreshPracticeClock();
    if (saved.pendingAnswer && selected?.card.id === saved.pendingAnswer.cardId &&
        Object.hasOwn(profile.events, saved.pendingAnswer.id)) {
      finishGrade(selected.card, saved.pendingAnswer);
    } else if (saved.pendingPause === selected?.card.id && selected && profile.paused[selected.card.id]) {
      leaveStandardCard(selected.card);
    }
    if (roundStarted && selected) notify("演習の続きから再開しました。");
  }

  const onPracticeFocus = () => { refreshPracticeClock(); updateTimer(); };
  const onPracticeBlur = () => { refreshPracticeClock(false); updateTimer(); };
  if (standardAnswer) {
    window.addEventListener("focus", onPracticeFocus);
    window.addEventListener("blur", onPracticeBlur);
    document.addEventListener("visibilitychange", onPracticeFocus);
  }
  signal?.addEventListener("abort", () => {
    checkpointPractice();
    if (timerId != null) { clearInterval(timerId); timerId = undefined; }
    if (standardAnswer) {
      window.removeEventListener("focus", onPracticeFocus);
      window.removeEventListener("blur", onPracticeBlur);
      document.removeEventListener("visibilitychange", onPracticeFocus);
    }
  }, {once: true});
  const rangeDrawer = el("details", undefined, "practice-scope atlas-range-tree");
  function renderPractice() {
    const title = el("h2", "練習");
    practice.classList.toggle("anki-standard-practice", standardAnswer);
    if (standardAnswer) practice.toggleAttribute("data-answer-open", reviewIndex !== null || revealed || Boolean(draft.trim()));
    const deckStats = standardAnswer && !roundStarted ? deckPracticeStats(snapshot, history, profile.paused) : null;
    const picker = !standardAnswer && practicePicker(practiceDeck, practiceSubdecks, (name, includeSubdecks) => {
      if (busy || !live() || (name === practiceDeck && includeSubdecks === practiceSubdecks)) return;
      practiceDeck = name;
      practiceSubdecks = includeSubdecks;
      resetRound();
      render();
    }, deckStats);
    if (standardAnswer && !roundStarted) {
      const heading = el("summary");
      const rangeSummary = el("span", "", "muted");
      heading.append(el("strong", "範囲"), rangeSummary);
      const multiplePicker = makeMultiPracticePicker(nodes, deckStats, practiceScope, scope => {
        if (busy || !live()) return;
        practiceScope = scope;
        updateFilter();
      }, rangeBranchState, catalogState, openDeck);
      rangeDrawer.replaceChildren(heading, multiplePicker.root);
      let matching;
      const filterLabel = el("label", "出題条件");
      const filterField = el("select");
      for (const [value, label] of PRACTICE_FILTERS) filterField.append(new Option(label, value));
      filterField.value = practiceFilter;
      filterLabel.append(filterField);
      const thresholdLabel = el("label", "正答率がこの値未満");
      const thresholdField = el("select");
      for (const value of [50, 60, 70, 80, 90, 100]) thresholdField.append(new Option(value + "%", String(value)));
      thresholdField.value = String(practiceThreshold);
      thresholdLabel.append(thresholdField);
      const fields = el("div", undefined, "controls");
      fields.append(filterLabel, thresholdLabel);
      const shortcuts = el("div", undefined, "quick-filters");
      const chips = ["all", "review", "unseen"].map(id => {
        const title = PRACTICE_FILTERS.find(([value]) => value === id)[1];
        const button = practiceButton(title, () => { filterField.value = id; updateFilter(); }, "filter-chip");
        shortcuts.append(button);
        return [id, button];
      });
      const status = el("div", undefined, "practice-target");
      status.setAttribute("role", "status");
      const preview = el("details");
      const previewList = el("ul", undefined, "results");
      preview.append(el("summary", "対象の問題を見る"), previewList);
      function populatePreview() {
        if (!preview.open) return;
        previewList.replaceChildren();
        let offset = 0;
        const more = el("li");
        more.append(action("さらに表示", () => fill()));
        function fill() {
          more.remove();
          for (const {card} of matching.slice(offset, offset + 100)) {
            const row = el("li", undefined, "row result-row");
            const events = history.byCard.get(card.id) ?? [];
            row.append(el("span", description(card), "stat-name"),
              el("span", events.length ? rateText(quizRate(profile, card.id, events)) : "未回答", "muted"));
            previewList.append(row);
          }
          offset += 100;
          if (offset < matching.length) previewList.append(more);
        }
        fill();
      }
      preview.addEventListener("toggle", populatePreview);
      function beginPractice(picks) {
        if (busy || !live() || !picks.length) return;
        roundStarted = true;
        resetRound(picks);
        render();
        const prompt = practice.querySelector(".prompt");
        prompt?.focus({ preventScroll: true });
        prompt?.scrollIntoView({ block: "nearest" });
      }
      function openDeck(title, keys) {
        const decks = new Set(keys);
        const scope = {...snapshot, cards: snapshot.cards.filter(card => decks.has(card.deck))};
        const picks = rankCards(scope, profile, history, Date.now());
        const last = [], ever = [], unanswered = [];
        for (const entry of picks) {
          const events = (history.byCard.get(entry.card.id) ?? []).filter(event => !event.needsReview);
          const marked = practiceNeedsReview(entry.card.id);
          if (!events.length) unanswered.push(entry);
          if (!events.length || marked || !events[0].correct) last.push(entry);
          if (!events.length || marked || events.some(event => !event.correct)) ever.push(entry);
        }
        const dialog = el("dialog", undefined, "panel stack section-start");
        const heading = el("h2", title + " の練習方法");
        heading.id = "atlas-deck-practice-dialog";
        dialog.setAttribute("aria-labelledby", heading.id);
        dialog.append(heading);
        function option(label, deckPicks, primary) {
          const button = practiceButton(`${label}（${deckPicks.length}問）`, () => {
            dialog.close();
            beginPractice(deckPicks);
          }, primary ? "primary" : "secondary");
          button.disabled = !deckPicks.length;
          dialog.append(button);
        }
        option("前回不正解・未回答・要復習", last, Boolean(last.length));
        option("一度以上不正解・未回答・要復習", ever, false);
        option("未回答のみ", unanswered, false);
        option("すべて", picks, !last.length);
        dialog.append(practiceButton("戻る", () => dialog.close()));
        dialog.addEventListener("close", () => dialog.remove(), {once: true});
        practice.append(dialog);
        dialog.showModal();
      }
      const start = practiceButton("練習を始める", () => beginPractice(matching), "primary");
      function updateFilter() {
        practiceFilter = filterField.value;
        practiceThreshold = Number(thresholdField.value);
        thresholdLabel.hidden = practiceFilter !== "low";
        matching = filteredRound(rankedForDeck());
        const first = practiceScope?.[0]?.split("::").at(-1);
        rangeSummary.textContent = practiceScope === null ? "全デッキ"
          : !practiceScope.length ? "未選択" : practiceScope.length === 1 ? first
          : `${practiceScope.length}デッキ（${first} ほか）`;
        preview.hidden = !matching.length;
        if (preview.hidden) preview.open = false;
        populatePreview();
        const scope = el("span", rangeSummary.textContent, "muted");
        scope.title = scope.textContent;
        const condition = practiceFilter === "low" ? `正答率${practiceThreshold}%未満` : filterField.selectedOptions[0].textContent;
        status.replaceChildren(scope, el("strong", matching.length + "問"), el("span", condition, "muted"));
        start.disabled = !matching.length;
        for (const [id, button] of chips) {
          const active = id === practiceFilter;
          button.setAttribute("aria-pressed", String(active));
        }
      }
      filterField.addEventListener("change", updateFilter);
      thresholdField.addEventListener("change", updateFilter);
      updateFilter();
      const controls = el("div", undefined, "practice-actions");
      controls.append(status, start);
      const setup = el("section", undefined, "panel stack atlas-range-setup");
      setup.append(el("h2", "絞り込み練習"), rangeDrawer, shortcuts, fields, controls, preview);
      practice.replaceChildren(setup, multiplePicker.catalog);
      return;
    }
    const total = standardAnswer ? roundSize : Math.max(rankedForDeck().length, seen.size);
    const changeRange = practiceButton("範囲を変更", () => {
      roundStarted = false;
      reviewIndex = null;
      revealed = false;
      draft = "";
      render();
      practice.querySelector(".atlas-range-tree > summary")?.focus();
    });
    timerText = el("span");
    if (standardAnswer) {
      const timer = el("div", undefined, "quiz-timer-bar");
      timerText.setAttribute("role", "timer");
      if (document.body.hasAttribute("data-quiz") && selected && reviewIndex === null) {
        remainingText = el("strong", undefined, "quiz-countdown");
        timer.append(remainingText, " ");
      }
      timer.append(timerText);
      const top = el("div", undefined, "atlas-range-actions");
      top.append(changeRange);
      if (selected && reviewIndex === null) {
        const {card} = selected;
        const menu = el("details");
        menu.append(el("summary", "カードの操作"), practiceButton("しばらく出さない", () => changePause(card, true)));
        top.append(menu);
      }
      practice.replaceChildren(timer, top);
    } else {
      const bar = el("progress");
      bar.max = Math.max(1, total);
      bar.value = seen.size;
      bar.setAttribute("aria-label", "演習進捗");
      const stats = el("p", `進捗 ${seen.size} / ${total} · 今回の正答率 ${done > reviewCount ? rateText({correct: right, total: done - reviewCount}) : "未採点"} · `, "muted");
      stats.append(timerText);
      practice.replaceChildren(title, picker,
        ...(writeable ? [el("p", "正解・不正解を確定したカードだけAnkiに送ります。答えを見る・スキップでは送信しません。", "muted")] : []), bar, stats);
    }
    updateTimer();
    if (standardAnswer && selected && timerId == null) {
      timerId = setInterval(() => {
        if (!live() || !roundStarted || !selected) { clearInterval(timerId); timerId = undefined; return; }
        updateTimer();
      }, 250);
    }
    const previous = standardAnswer && reviewIndex !== null ? trail[reviewIndex] : null;
    if (previous) {
      const { card } = previous;
      const rate = quizRate(profile, card.id, history.byCard.get(card.id) ?? []);
      renderStandardAnswer({card, rate, total, previous});
      return;
    }
    if (!selected) {
      if (standardAnswer && trail.length) {
        renderPracticeResult(changeRange);
        return;
      }
      if (rankedForDeck().length) {
        const completed = el("p", "この一巡の出題が終わりました。");
        completed.tabIndex = -1;
        completed.dataset.quizComplete = "";
        practice.append(completed, action("もう一巡する", () => { resetRound(); render(); }, true));
      } else {
        practice.append(el("p", "現在出題できるカードがありません。"));
      }
      return;
    }
    const { card, reason } = selected;
    const rate = quizRate(profile, card.id, history.byCard.get(card.id) ?? []);
    if (standardAnswer) {
      renderStandardAnswer({ card, rate, total });
      return;
    }
    const heading = el("div");
    Object.assign(heading.style, {display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "0.5rem"});
    const anki = counts.get(card.id);
    const ratio = anki?.total ? anki.correct / anki.total : null;
    const badge = el("span", `Anki ${rateText(anki)}`);
    Object.assign(badge.style, {padding: "0.25rem 0.5rem", borderRadius: "0.5rem", color: "#172033",
      backgroundColor: ratio === null ? "#e2e8f0" : ratio >= .7 ? "#cce9df" : "#f6dfcc"});
    heading.append(el("span", `${card.deck} · #${card.id} · ${reason}`, "muted"), badge);
    practice.append(heading,
      el("p", `クイズ正答率${rate.initial ? "（初期値・初回取り込み時のAnki）" : ""} ${rateText(rate)}`),
    );
    const faces = el("div", undefined, "anki-quiz-card");
    const front = el("div", undefined, "anki-quiz-side");
    front.innerHTML = cardHTML(card, "front");
    faces.append(el("h3", "問題"), front);
    showContentNotes(faces, front);
    practice.append(faces);
    const buttons = el("div", undefined, "anki-quiz-actions");
    const form = el("form");
    const label = el("label", "自分の解答（任意）");
    const input = el("input");
    input.type = "text";
    input.autocomplete = "off";
    input.style.fontSize = "16px";
    input.value = draft;
    input.readOnly = revealed;
    input.addEventListener("input", () => { draft = input.value; });
    label.append(input);
    form.append(label);
    faces.append(form);
    if (revealed) {
      const back = el("div", undefined, "anki-quiz-side");
      back.innerHTML = cardHTML(card, "back");
      faces.append(el("h3", "答え"), back);
      showContentNotes(faces, back);
      buttons.append(action("正解", () => grade(card, true), true), action("不正解", () => grade(card, false)));
    } else {
      function reveal() {
        draft = input.value;
        revealed = true;
        renderPractice();
        practice.querySelector(".anki-quiz-actions button")?.focus({preventScroll: true});
        bindMedia();
      }
      form.addEventListener("submit", event => { event.preventDefault(); reveal(); });
      buttons.append(action("答えを見る", reveal, true));
    }
    buttons.append(
      action("次のカード", () => { seen.add(card.id); selectNext(); render(); buttonsFirstFocus(); }),
      action("しばらく出さない", () => changePause(card, true)),
    );
    practice.append(buttons);
  }

  // Port of review-test-app's ordinary selfGradedAnswerForm and result flow.
  // Keep Anki storage/media/sync in the caller, not in the answer form.
  function openHistory(index) {
    if (busy || !live()) return;
    if (index !== null && !trail[index]) return;
    if (!selected && reviewIndex === null && index !== null) resultOpener = index;
    const origin = !selected && index === null ? resultOpener : null;
    reviewIndex = index;
    if (index === null) resultOpener = null;
    refreshPracticeClock();
    render();
    const returnButton = origin === null ? null : practice.querySelector(`[data-quiz-review-index="${origin}"]`);
    if (returnButton && !returnButton.disabled) {
      returnButton.focus({preventScroll:true});
      returnButton.scrollIntoView({block:"nearest"});
    } else focusPrompt();
  }

  function focusPrompt() {
    const anchor = practice.querySelector(".prompt") ?? practice.querySelector("[data-quiz-complete]");
    anchor?.focus({preventScroll: true});
    anchor?.scrollIntoView({block:"nearest"});
  }

  const isResultMiss = row => row.correct !== null &&
    ((row.correct === false && !row.needsReview) || practiceNeedsReview(row.card.id));

  function renderPracticeResult(changeRange) {
    const heading = el("h2", "練習結果");
    heading.tabIndex = -1;
    heading.dataset.quizComplete = "";
    const rows = el("ol", undefined, "results quiz-result-list");
    const misses = trail.flatMap((row, i) => isResultMiss(row) ? [i] : []);
    const skipped = trail.flatMap((row, i) => row.correct === null ? [i] : []);
    const retryQueue = (indexes = misses) => {
      const relevant = new Set(indexes.map(i => trail[i].card.id));
      const available = new Map(rankCards({...snapshot, cards:snapshot.cards.filter(card => relevant.has(card.id))},
        profile, history, Date.now()).map(row => [row.card.id, row]));
      return indexes.map(i => available.get(trail[i].card.id)).filter(Boolean);
    };
    const options = el("div", undefined, "panel stack");
    if (misses.length) options.append(practiceButton(`誤答を順に見る（${misses.length}問）`, () => openHistory(misses[0])));
    const count = retryQueue().length;
    if (count) options.append(practiceButton(`間違えた・要復習の${count}問を練習`, () => {
      if (busy || !live()) return;
      const next = retryQueue();
      if (!next.length) return;
      resetRound(next); render(); focusPrompt();
    }, "primary"));
    const pending = retryQueue(skipped);
    if (pending.length) options.prepend(practiceButton("未回答の" + pending.length + "問を練習", () => {
      if (busy || !live()) return;
      resetRound(pending); render(); focusPrompt();
    }, "primary"));
    options.append(practiceButton("問題一覧に戻る", () => changeRange.click()));
    trail.forEach((outcome, index) => {
      const row = el("li", undefined, "quiz-result-row");
      const state = outcome.correct === null || outcome.needsReview ? "unanswered" : outcome.correct ? "correct" : "wrong";
      const status = {correct:"○ 正解", wrong:"× 不正解", unanswered:"未回答"}[state];
      const mark = el("span", status, "quiz-result-mark");
      mark.dataset.result = state;
      const caption = el("div", undefined, "quiz-result-caption");
      caption.append(el("strong", `${index + 1}問目`), mark);
      if (outcome.correct !== null && practiceNeedsReview(outcome.card.id)) {
        const flag = el("span", "要復習", "quiz-result-mark");
        flag.dataset.result = "review";
        caption.append(flag);
      }
      caption.append(el("span", outcome.card.front?.trim().slice(0, 100) || outcome.card.deck, "quiz-result-prompt"));
      const actions = el("div", undefined, "quiz-result-actions");
      const view = action("問題を見る", () => openHistory(index));
      view.className = "secondary quiz-result-review";
      view.dataset.quizReviewIndex = String(index);
      view.setAttribute("aria-label", `${index + 1}問目の問題を見る`);
      // All cards in this round can be revisited, including unanswered ones.
      actions.append(view);
      if (outcome.correct !== null) {
        const marked = practiceNeedsReview(outcome.card.id);
        const markButton = action(marked ? "要復習を解除" : "要復習", () => togglePracticeReview(outcome.card, markButton));
        markButton.className = "secondary";
        markButton.dataset.reviewMarkRow = String(index);
        markButton.setAttribute("aria-pressed", String(marked));
        markButton.setAttribute("aria-label", `${index + 1}問目の${marked ? "要復習を解除" : "要復習を付ける"}`);
        actions.append(markButton);
      }
      row.append(caption, actions); rows.append(row);
    });
    const duration = roundClock.value();
    const minutes = Math.floor(duration / 60000), seconds = Math.floor(duration / 1000) % 60;
    const graded = done - reviewCount;
    options.prepend(el("h2", graded ? Math.round(100 * right / graded) + "%" : "未採点"),
      el("p", `${right} / ${graded}問正解` + (skipped.length ? ` · 未回答 ${skipped.length}問` : "")),
      el("p", `所要時間 ${minutes ? minutes + "分" : ""}${seconds}秒`));
    const list = el("section", undefined, "panel stack");
    list.append(el("h2", "問題ごとの結果"), rows);
    practice.replaceChildren(heading, options, list);
  }

  function reviewActions() {
    const actions = el("div", undefined, "quiz-actions");
    if (reviewIndex !== null && !selected) {
      const nextWrong = trail.findIndex((r, i) => i > reviewIndex && isResultMiss(r));
      if (nextWrong >= 0) actions.append(practiceButton("次の誤答へ", () => openHistory(nextWrong), "primary"));
      actions.append(practiceButton("結果一覧に戻る", () => openHistory(null)));
      return actions;
    }
    const previousIndex = reviewIndex === null ? trail.length - 1 : reviewIndex - 1;
    if (previousIndex >= 0) {
      const back = action("前の問題", () => openHistory(previousIndex));
      back.className = "secondary";
      actions.append(back);
    }
    if (reviewIndex !== null) {
      const resume = action(selected ? "演習に戻る" : "結果に戻る", () => openHistory(null));
      resume.className = "primary";
      actions.append(resume);
    }
    actions.hidden = !actions.childElementCount;
    return actions;
  }

  function leaveStandardCard(card, correct = null, needsReview = false) {
    if (correct === null) elapsed += practiceClock.value();
    trail.push({card, correct, needsReview, draft, revealed, position: seen.size + 1});
    seen.add(card.id);
    selectNext();
  }

  function editedAnswer(card) {
    const overrides = profile?.answerEdits;
    const value = overrides && Object.hasOwn(overrides, card.id) ? overrides[card.id] : null;
    return typeof value === "string" ? value : null;
  }

  function openAnswerEditor(card, originalText) {
    if (!live() || busy || root.querySelector("dialog.anki-answer-editor[open]")) return;
    const dialog = el("dialog", undefined, "note-edit-dialog anki-answer-editor");
    dialog.style.color = "var(--ink)";
    dialog.style.background = "var(--bg)";
    const heading = el("h2", "模範解答を編集");
    heading.id = "anki-answer-editor-title";
    dialog.setAttribute("aria-labelledby", heading.id);
    const form = el("form", undefined, "stack");
    const label = el("label", "このカードの模範解答");
    const field = el("textarea");
    field.maxLength = 20000;
    field.rows = 5;
    field.required = true;
    const existing = editedAnswer(card);
    field.value = existing ?? originalText.slice(0, field.maxLength);
    label.append(field);
    const note = el("p", "編集はこの端末のAnki Atlasにだけ保存します。元のAnkiカードや、それまでの採点結果は変更しません。", "muted");
    const status = el("p");
    status.setAttribute("role", "status");
    const actions = el("div", undefined, "atlas-range-actions");
    const cancel = action("キャンセル", () => dialog.close());
    const restore = action("元の解答に戻す", () => persist(null));
    restore.hidden = existing === null;
    const save = el("button", "保存", "button primary");
    save.type = "submit";
    actions.append(cancel, ...(existing === null ? [] : [restore]), save);
    form.append(heading, label, note, status, actions);
    dialog.append(form);
    let saving = false;
    async function persist(value) {
      if (saving || busy || !live()) return;
      saving = true;
      field.disabled = cancel.disabled = restore.disabled = save.disabled = true;
      status.textContent = "保存中…";
      try {
        const result = await withProfile(snapshot, counts, (data) => {
          if (value === null) {
            if (!data.answerEdits || !Object.hasOwn(data.answerEdits, card.id)) return false;
            delete data.answerEdits[card.id];
          } else {
            data.answerEdits ??= {};
            if (data.answerEdits[card.id] === value) return false;
            data.answerEdits[card.id] = value;
          }
          return true;
        });
        if (!live()) return;
        rememberProfile(result);
        dialog.close();
        renderPractice();
        bindMedia();
        practice.querySelector(".anki-answer-pencil")?.focus({preventScroll: true});
      } catch {
        status.textContent = "保存できませんでした。もう一度お試しください。";
        field.disabled = cancel.disabled = restore.disabled = save.disabled = false;
      } finally {
        saving = false;
      }
    }
    form.addEventListener("submit", event => {
      event.preventDefault();
      const value = field.value.trim();
      if (!value) { status.textContent = "解答を入力してください。"; field.focus(); return; }
      void persist(value);
    });
    dialog.addEventListener("cancel", event => { if (saving) event.preventDefault(); });
    dialog.addEventListener("close", () => dialog.remove(), {once: true});
    root.append(dialog);
    dialog.showModal();
    field.focus({preventScroll: true});
  }

  function renderStandardAnswer({ card, rate, total, previous = null }) {
    const page = el("div", undefined, "roomy quiz-page anki-standard");
    const panel = el("article", undefined, "panel stack quiz-card");
    const meta = el("div", undefined, "anki-answer-context");
    const position = previous?.position ?? Math.min(total, seen.size + 1);
    const accuracy = el("div", undefined, "anki-standard-accuracy");
    accuracy.setAttribute("aria-label", "Ankiでの正答率");
    if (cardAccuracyMarkup) {
      accuracy.innerHTML = cardAccuracyMarkup(card);
      accuracy.prepend(el("small", "Anki", "muted"));
    }
    const context = el("p", `${card.deck} · ${position} / ${total}問`, "muted");
    if (!previous) {
      const skip = practiceButton("問題を飛ばす", () => {
        if (busy || !live() || selected?.card !== card) return;
        leaveStandardCard(card);
        render();
        focusPrompt();
      }, "secondary quiz-skip");
      skip.title = "採点せず、未回答のまま次へ";
      context.append(" ", skip);
    }
    meta.append(context, accuracy);
    const showAnswer = previous ? previous.correct !== null || previous.revealed : revealed;
    const front = el("div", undefined, "prompt anki-quiz-side");
    front.setAttribute("role", "heading");
    front.setAttribute("aria-level", "2");
    front.tabIndex = -1;
    front.innerHTML = cardHTML(card, "front");
    const form = el("form", undefined, "stack");
    const fieldset = el("fieldset", undefined, "exam-fields");
    const label = el("label", "解答");
    const input = el("input");
    input.type = "text";
    input.autocomplete = "off";
    input.value = previous?.draft ?? draft;
    label.append(input);
    const check = el("button", "解答を表示", "primary");
    check.type = "submit";
    const unknown = action("分からない", revealAnswer);
    unknown.className = "secondary unknown";
    const answerActions = el("div", undefined, "answer-actions");
    answerActions.append(check, unknown);
    fieldset.append(el("legend", "記述式・自己採点"), label, answerActions);

    const example = el("section", undefined, "explanation stack");
    const answerHeading = el("div", undefined, "atlas-range-actions");
    answerHeading.append(el("h3", "模範解答"));
    const back = el("div", undefined, "sample-answer anki-quiz-side");
    if (showAnswer) {
      const edited = editedAnswer(card);
      if (edited !== null) back.textContent = edited;
      else back.innerHTML = cardHTML(card, "back");
      const edit = action("✎", () => openAnswerEditor(card, edited ?? back.innerText.trim()));
      edit.className = "secondary paper-result-edit anki-answer-pencil";
      edit.style.cssText = "min-width:32px;min-height:32px;padding:2px 6px;line-height:1";
      edit.title = "模範解答を編集";
      edit.setAttribute("aria-label", edit.title);
      answerHeading.append(edit);
    }
    example.append(answerHeading, back);
    if (showAnswer) showContentNotes(example, back);
    const grades = el("div", undefined, "controls");
    const yes = action("正解として記録", () => grade(card, true));
    yes.className = "primary";
    const no = action("不正解として記録", () => grade(card, false));
    no.className = "secondary";

    grades.append(yes, no);
    if (standardAnswer) {
      const initialMark = (previous ? undefined : draftReview) ?? practiceNeedsReview(card.id);
      const applyLabel = (button, value) => {
        button.textContent = value ? "要復習を解除" : "要復習";
        button.setAttribute("aria-pressed", String(value));
      };
      if (!previous || previous.correct !== null) {
        const flag = action("", () => {
          if (busy || !live()) return;
          if (previous) void togglePracticeReview(card, flag);
          else {
            draftReview = !((draftReview ?? practiceNeedsReview(card.id)));
            applyLabel(flag, draftReview);
          }
        });
        flag.className = "secondary";
        flag.dataset.reviewMarkCurrent = "";
        applyLabel(flag, initialMark);
        if (previous) example.append(flag);
        else grades.append(flag);
      }
    }
    example.append(grades);
    example.hidden = !showAnswer;
    grades.hidden = Boolean(previous);
    check.disabled = input.disabled = unknown.disabled = Boolean(previous) || revealed;

    input.addEventListener("input", () => {
      draft = input.value;
      practice.toggleAttribute("data-answer-open", Boolean(draft.trim()));
    });
    function revealAnswer() {
      if (previous || revealed || busy || !live() || selected?.card !== card) return;
      draft = input.value;
      revealed = true;
      refreshPracticeClock();
      renderPractice();
      bindMedia();
      const answer = practice.querySelector(".anki-standard .explanation");
      answer?.scrollIntoView({ block: "nearest" });
      answer?.querySelector("button")?.focus({preventScroll: true});
    }
    form.addEventListener("submit", event => {
      event.preventDefault();
      revealAnswer();
    });
    form.append(fieldset, example);
    const feedback = el("p", previous?.needsReview ? "要復習として記録しました。" : previous?.correct === null ? "この問題は採点していません。" : previous?.correct ? "正解として記録しました。" : "不正解として記録しました。", "feedback");
    feedback.hidden = !previous;
    if (previous?.correct !== null) feedback.dataset.result = previous?.needsReview ? "review" : previous?.correct ? "correct" : "wrong";
    if (previous && previous.correct !== null && practiceNeedsReview(card.id)) {
      feedback.append(el("span", " · 要復習", "muted"));
    }
    const progressView = el("div", undefined, "quiz-progress");
    const track = el("div", undefined, "quiz-track");
    track.setAttribute("role", "progressbar");
    track.setAttribute("aria-label", "演習進捗");
    track.setAttribute("aria-valuemax", String(total));
    track.setAttribute("aria-valuenow", String(done));
    track.setAttribute("aria-valuetext", `正解 ${right}問、不正解 ${done - right - reviewCount}問、要復習 ${reviewCount}問、未回答 ${total - done}問`);
    const legend = el("div", undefined, "quiz-legend");
    legend.setAttribute("aria-hidden", "true");
    for (const [state, size, label] of [["correct", right, "正解"], ["wrong", done - right - reviewCount, "不正解"], ["review", reviewCount, "要復習"], ["pending", total - done, "未回答"]]) {
      if (size > 0) {
        const part = el("span", undefined, state);
        part.style.flexGrow = size;
        track.append(part);
      }
      legend.append(el("span", `${label} ${size}`, state));
    }
    progressView.append(track, legend);
    panel.append(meta, progressView, el("p", `演習の正答率 ${rateText(rate)}${rate.initial ? "（Ankiを初期値に使用）" : ""}`, "muted"), front);
    showContentNotes(panel, front);
    panel.append(form, feedback);
    const actions = reviewActions();
    page.classList.toggle("has-quiz-actions", !actions.hidden);
    page.append(panel, actions);
    practice.append(page);
  }

  function showContentNotes(root, side) {
    if (/\\\(|\\\[|\\begin\{|\[latex\]/i.test(side.textContent))
      root.append(el("p", "数式の一部はTeXの記述で表示しています。", "muted"));
    if (/\[sound:/i.test(side.textContent))
      root.append(el("p", "音声はAnki本体で再生してください。", "muted"));
  }

  function buttonsFirstFocus() {
    practice.querySelector("button")?.focus({ preventScroll: true });
  }

  // A confirmed grade is saved before any request. If the tab closes before
  // outbox persistence, its explicit intent is recovered from encrypted history.
  async function drain() {
    if (!writeable || !live() || draining || !profile) return;
    draining = true;
    try {
      let durable = await loadQuizReviewOutbox(key, {scope});
      if (!live()) return;
      showQueue(durable);
      const seenEvents = new Set((durable.entries ?? []).map(item => item.eventId));
      const persisted = new Set();
      for (const event of quizHistory(profile).events) {
        if (!event.syncRequested) continue;
        if (!live()) break;
        if (seenEvents.has(event.id)) { persisted.add(event.id); continue; }
        const card = cards.get(event.cardId);
        // The saved revision, not the latest revision, is part of the intent.
        // If the snapshot changed, retain the answer and do not submit it.
        if (!card || !activeCard(card) || card.review_version !== event.reviewVersion) continue;
        await enqueueQuizReview(key, card, event.correct ? "good" : "again", {quizEventId: event.id, isCurrent: live, scope});
        persisted.add(event.id);
      }
      if (persisted.size && live()) {
        await withProfile(snapshot, counts, (data) => {
          let changed = false;
          for (const id of persisted) if (data.events[id]?.syncRequested) {
            delete data.events[id].syncRequested;
            changed = true;
          }
          return changed;
        });
      }
      if (!live()) return;
      durable = freshVersions()
        ? await flushQuizReviews(key, {isCurrent: live, scope, cardVersions: freshVersions()})
        : await loadQuizReviewOutbox(key, {scope});
      showQueue(durable);
    } catch {
      if (live()) syncStatus.textContent = "Ankiに送れませんでした。回答は保存済みです。設定や通信を確認してください。";
    } finally {
      draining = false;
      if (profile && live() && queuedDrain) { queuedDrain = false; void drain(); }
    }
  }
  let queuedDrain = false;
  function gradeDrain() {
    if (draining) queuedDrain = true;
    else void drain();
  }
  function finishGrade(card, event) {
    done++;
    right += Number(event.correct);
    reviewCount += Number(Boolean(event.needsReview));
    elapsed += event.elapsedMs;
    if (standardAnswer) leaveStandardCard(card, event.correct, Boolean(event.needsReview));
    else { seen.add(card.id); selectNext(); }
  }

  async function grade(card, correct, needsReview = false) {
    if (busy || !live() || selected?.card !== card || reviewIndex !== null) return;
    let saved = false;
    const event = { id: crypto.randomUUID(), cardId: card.id, reviewVersion: card.review_version ?? null,
      answeredAt: Date.now(), correct, elapsedMs: Math.max(0, Math.round(standardAnswer ? practiceClock.value() : performance.now() - started)),
      ...(needsReview ? {needsReview: true} : writeable && cardVersions?.has(card.id) ? {syncRequested: true} : {}) };
    preview = null;
    pendingAnswer = event;
    const marked = standardAnswer ? draftReview : undefined;
    await run(async () => {
      const value = await withProfile(snapshot, counts, (data) => {
        if (!recordAnswer(data, event)) return false;
        if (marked !== undefined) setPracticeReview(data, card.id, marked);
        return true;
      });
      if (!live()) return;
      rememberProfile(value);
      finishGrade(card, event);
      pendingAnswer = undefined;
      if (!standardAnswer) progress.textContent = correct ? "正解をクイズ履歴に保存しました。" : "不正解をクイズ履歴に保存しました。";
      saved = true;
    });
    if (live()) {
      pendingAnswer = undefined;
      if (standardAnswer) focusPrompt();
      else buttonsFirstFocus();
      if (saved) {
        // Encrypted local save already succeeded; remote work is not on the navigation path.
        const startSync = () => {
          if (!live()) return;
          if (event.syncRequested) gradeDrain();
          void synchronizeHistory();
        };
        let ran = false;
        const once = () => { if (!ran) { ran = true; startSync(); } };
        setTimeout(once, 100);
        if (document.visibilityState === "visible" && typeof requestAnimationFrame === "function")
          requestAnimationFrame(() => setTimeout(once, 0));
      }
    }
  }

  async function changePause(card, paused) {
    if (busy || !live()) return;
    preview = null;
    pendingPause = paused && standardAnswer && selected?.card === card ? card.id : undefined;
    await run(async () => {
      const value = await withProfile(snapshot, counts, (data) => {
        if (paused) data.paused[card.id] = true;
        else delete data.paused[card.id];
        return true;
      });
      if (!live()) return;
      rememberProfile(value);
      if (!paused) seen.delete(card.id);
      if (paused && standardAnswer) leaveStandardCard(card);
      else if (paused || !selected) selectNext();
      progress.textContent = paused ? "出題を休止しました。「出題休止中」から復帰できます。" : "出題を再開しました。";
    });
    if (live()) pendingPause = undefined;
  }

  function renderPracticeDays(open) {
    const panel = el("details");
    panel.open = open;
    panel.append(el("summary", "日別の記録"));
    function init() {
      if (!panel.open || panel.children.length > 1) return;
      const filter = el("select");
      filter.setAttribute("aria-label", "日別のデッキ");
      filter.append(new Option("全デッキ", ""));
      for (const deck of deckTree(snapshot.cards)) filter.append(new Option(deck.name.replaceAll("::", " / "), deck.name));
      filter.value = dailyDeck;
      const zone = snapshot.source.timezone || "Asia/Tokyo";
      const date = el("input");
      date.type = "date";
      date.setAttribute("aria-label", "記録の日付");
      date.max = dayKey(Date.now(), zone);
      date.value = dailyDate || date.max;
      const nav = el("div", undefined, "atlas-range-actions");
      const stats = el("p", undefined, "muted");
      stats.setAttribute("role", "status");
      const chart = el("div", undefined, "atlas-practice-days");
      function shift(key, offset) {
        const d = new Date(key + "T12:00:00Z");
        d.setUTCDate(d.getUTCDate() + offset);
        return d.toISOString().slice(0, 10);
      }
      const prev = action("前の7日間", () => {date.value = shift(date.value, -7); update();});
      const next = action("次の7日間", () => {date.value = [shift(date.value, 7), date.max].sort()[0]; update();});
      const today = action("今日", () => {date.value = date.max; update();});
      nav.append(filter, prev, date, next, today);
      function update() {
        if (!date.value || !date.validity.valid) date.value = date.max;
        dailyDate = date.value;
        dailyDeck = filter.value;
        const days = aggregatePracticeDays(history.events, time => dayKey(time, zone), id => {
          if (!dailyDeck) return true;
          const deck = cards.get(id)?.deck;
          return deck === dailyDeck || Boolean(deck?.startsWith(dailyDeck + "::"));
        });
        const d = days.get(dailyDate);
        next.disabled = today.disabled = dailyDate === date.max;
        stats.textContent = d ? `解いた問題 ${d.cards.size}問 · 解答時間 ${Math.round(d.ms / 1000)}秒 · 正答率 ${Math.round(d.correct / d.attempts * 100)}%（${d.correct}/${d.attempts}回）· 平均 ${(d.ms / d.attempts / 1000).toFixed(1)}秒` : "この日の回答記録はありません";
        const dates = Array.from({length:7}, (_, i) => shift(dailyDate, i - 6));
        const max = Math.max(1, ...dates.map(key => days.get(key)?.cards.size ?? 0));
        chart.replaceChildren();
        for (const key of dates) {
          const count = days.get(key)?.cards.size ?? 0;
          const bar = el("progress");
          bar.max = max; bar.value = count;
          const button = action("", () => {date.value = key; update(); chart.querySelector('[aria-pressed="true"]')?.focus();});
          button.setAttribute("aria-label", key + " " + count + "問");
          button.setAttribute("aria-pressed", String(key === dailyDate));
          button.append(el("small", key.slice(5).replace("-", "/")), bar, el("small", count + "問"));
          chart.append(button);
        }
      }
      date.addEventListener("change", update);
      filter.addEventListener("change", update);
      panel.append(nav, stats, chart, el("small", "演習で採点した分だけ。Anki本体の回答と要復習の付け外しは別集計。", "muted"));
      update();
    }
    panel.addEventListener("toggle", init);
    init();
    return panel;
  }

  function renderManagement() {
    const open = [...management.querySelectorAll(":scope > details")].map((element) => element.open);
    const paused = snapshot.cards.filter((card) => profile.paused[card.id]);
    const unavailable = snapshot.cards.filter((card) => !hasSides(card));
    const inactive = snapshot.cards.filter((card) => card.suspended || card.queue < 0).length;
    management.replaceChildren(el("h2", "カードとクイズ履歴"),
      el("p", `取り込み ${cards.size}枚 · Ankiで休止・埋没 ${inactive}枚`),
      el("p", "最近の誤答と期限のカードを優先します。3回連続正解は、期限のカードや未回答カードの後に回します。1巡で各カードは1回までです。", "muted"));

    const pauses = el("details");
    pauses.open = Boolean(open[0]);
    pauses.append(el("summary", `出題休止中（${paused.length}枚）`));
    for (const card of paused) {
      const row = el("div", undefined, "anki-quiz-actions");
      row.append(el("span", description(card)), action("出題を再開", () => changePause(card, false)));
      pauses.append(row);
    }
    const unsupported = el("details");
    unsupported.open = Boolean(open[1]);
    unsupported.append(el("summary", `前面または背面が表示できないカード（${unavailable.length}枚）`));
    if (unavailable.length) unsupported.append(el("p", "テキストや画像を表示できないため、出題・送信の対象外です。Anki本体で確認してください。"));
    for (const card of unavailable) unsupported.append(el("p", description(card)));

    const logs = el("details");
    logs.open = Boolean(open[2]);
    logs.append(el("summary", `クイズの回答履歴（${history.events.length}件）`));
    if (history.events.length) {
      const list = el("ol");
      for (const event of history.events.slice(0, logLimit)) {
        const label = cards.get(event.cardId);
        list.append(el("li", `${timestamp(event.answeredAt)} · ${event.needsReview ? "要復習" : event.correct ? "正解" : "不正解"} · ${label ? description(label) : "#" + event.cardId + "（今回の公開データにありません）"}`));
      }
      logs.append(list);
      if (history.events.length > logLimit) logs.append(action("さらに表示", () => { logLimit += 25; renderManagement(); }));
    } else {
      logs.append(el("p", "クイズの回答はまだありません。"));
    }
    const results = el("details");
    results.open = Boolean(open[3]);
    results.append(el("summary", "カード別の成績"));
    const label = el("label", "表示するカード ");
    const filter = el("select");
    filter.append(new Option("すべて", "all"), new Option("前回不正解", "wrong"),
      new Option("要復習", "review"), new Option("クイズ未回答", "new"), new Option("出題休止中", "paused"));
    filter.value = reportFilter;
    filter.addEventListener("change", () => {
      reportFilter = filter.value;
      reportLimit = 25;
      renderManagement();
      management.querySelector("select")?.focus();
    });
    label.append(filter);
    const picker = reportPicker(reportDeck, reportSubdecks, (name, includeSubdecks) => {
      if (busy || !live() || (name === reportDeck && includeSubdecks === reportSubdecks)) return;
      reportDeck = name;
      reportSubdecks = includeSubdecks;
      reportLimit = 25;
      renderManagement();
    });
    results.append(picker, label);
    const deckCards = reportDeck === null ? snapshot.cards :
      filterCards(snapshot.cards, { decks: [reportDeck], includeSubdecks: reportSubdecks });
    const matches = deckCards.filter((card) => {
      const last = history.byCard.get(card.id)?.find(event => !event.needsReview);
      return reportFilter === "all" || (reportFilter === "wrong" && last?.correct === false) ||
        (reportFilter === "review" && practiceNeedsReview(card.id)) || (reportFilter === "new" && !last) ||
        (reportFilter === "paused" && profile.paused[card.id]);
    });
    const rows = el("ul");
    for (const card of matches.slice(0, reportLimit)) {
      const quiz = quizRate(profile, card.id, history.byCard.get(card.id) ?? []);
      const row = el("li", undefined, "atlas-range-actions");
      const marked = practiceNeedsReview(card.id);
      row.append(el("span", `${description(card)} · クイズ${quiz.initial ? "（Anki初期値）" : ""} ${rateText(quiz)} · Anki ${rateText(counts.get(card.id))}`));
      if (standardAnswer && mode !== "stats" && !card.suspended && card.queue >= 0 &&
          !profile.paused[card.id] && hasSides(card)) {
        const launch = action("解く", () => {
          if (busy || !live()) return;
          roundStarted = true;
          resetRound([{card}]); render(); focusPrompt();
        });
        launch.setAttribute("aria-label", `カード ${card.id} を解く`);
        row.append(launch);
      }
      if (standardAnswer && (history.byCard.has(card.id) || marked)) {
        const flag = action(marked ? "要復習を解除" : "要復習", () => togglePracticeReview(card, flag));
        flag.dataset.reviewMarkCard = String(card.id);
        flag.setAttribute("aria-pressed", String(marked));
        row.append(flag);
      }
      rows.append(row);
    }
    results.append(el("p", `${matches.length}枚`), rows);
    if (matches.length > reportLimit) results.append(action("カードをさらに表示", () => {
      reportLimit += 25;
      renderManagement();
    }));
    management.append(pauses, unsupported, logs, results);
    if (standardAnswer) management.append(renderPracticeDays(Boolean(open[4])));
  }

  async function currentCandidates() {
    const fresh = await decryptPackage(await fetchPackage(new URL("./snapshot.enc.json", import.meta.url)), key);
    if (!live()) throw new Error("クイズを開き直してください。");
    if (!sameSource(fresh, snapshot) || Date.parse(fresh.synced_at) < Date.parse(snapshot.synced_at))
      throw new Error("公開データが変わりました。「表示を更新」で最新のカードを確認してください。");
    const guards = await loadReviewStatus(key);
    reviewStatus = guards;
    const value = await withProfile(snapshot, counts);
    return { ...writebackCandidates(fresh, value, quizHistory(value), guards, Date.now()), syncedAt: Date.parse(fresh.synced_at) };
  }

  function renderSync() {
    sync.replaceChildren(el("h2", "Ankiに回答を送る"),
      el("p", "カード版ごとに最新のクイズ回答を送ります。正解は Good、不正解は Again です。"),
      el("p", "受付済みの回答は、5分おきの定期同期でまとめてAnkiWebに反映します。Ankiには処理時刻で記録され、実際の回答時刻はクイズ履歴に残ります。Anki側でカードが変わっていれば反映を見送ります。先にAnkiを同期し、反映を確認するまで対象カードの学習は控えてください。", "muted"),
      action("同期候補を確認", () => run(async () => {
        preview = null;
        syncMessage = "";
        const result = await currentCandidates();
        if (!live()) return;
        preview = result;
      }, true)));
    if (reviewStatus) {
      const held = snapshot.cards.filter((card) => card.review_version &&
        (reviewStatus.pending.get(card.id) === card.review_version ||
         reviewStatus.quizAttempts.has(reviewKey(card)))).length;
      sync.append(el("p", `この端末の送信済み・確認待ち（現在のカード版） ${held}枚`, "muted"));
    }
    if (syncMessage) {
      const status = el("p", syncMessage);
      status.setAttribute("role", "status");
      sync.append(status);
    }
    if (!preview) return;
    if (preview.reason || !preview.rows.length) {
      sync.append(el("p", preview.reason || "送信できる新しい回答はありません。送信済み・休止中・カード版の変わった回答は候補から外れます。"));
      return;
    }
    const batch = preview.rows.slice(0, SEND_LIMIT);
    const previewRows = el("ol");
    for (const { card, event, rating } of batch) {
      previewRows.append(el("li", `${description(card)} · ${timestamp(event.answeredAt)} · ${rating === "good" ? "正解 → Good" : "不正解 → Again"}`));
    }
    sync.append(el("p", `${preview.rows.length}件の候補のうち、今回は最新${batch.length}件を送信します。`),
      previewRows, action(`内容を確定して${batch.length}件送信`, () => confirm(batch), true));
  }

  async function confirm(batch) {
    await run(async () => {
      preview = null;
      syncMessage = "";
      const result = await currentCandidates();
      const current = new Map(result.rows.map((row) => [reviewKey(row.card), row.event.id]));
      if (batch.some(({ card, event }) => current.get(reviewKey(card)) !== event.id)) {
        throw new Error("公開データ・最新の回答・送信状態のいずれかが変わりました。同期候補を確認し直してください。");
      }
      let sent = 0;
      try {
        for (const { card, event, rating } of batch) {
          if (!live()) return;
          await updateQuiz(key, async (quiz) => {
            if (!live() || Date.now() - result.syncedAt > MAX_SNAPSHOT_AGE)
              throw new Error("公開データを更新して同期候補を確認し直してください。");
            const { profile: latest } = importCards(quiz, snapshot, counts);
            if (latest.paused[card.id] || quizHistory(latest).byCard.get(card.id)?.[0]?.id !== event.id)
              throw new Error("最新のクイズ回答か出題休止の状態が変わりました。");
            await submitAutomaticReview(key, card, rating, { quizEventId: event.id, isCurrent: live });
            return { changed: false };
          });
          sent++;
        }
      } catch (error) {
        reviewStatus = await loadReviewStatus(key).catch(() => reviewStatus);
        throw new Error(`${sent}件を受け付け、残りは停止しました。 ${error.message}`);
      }
      if (!live()) return;
      reviewStatus = await loadReviewStatus(key).catch(() => reviewStatus);
      if (!live()) return;
      syncMessage = `${sent}件の送信を受け付けました。受付だけでは反映は未確定です。GitHubのIssuesで処理結果を確認できます。`;
      notify(syncMessage);
    }, true);
  }

  const publicationStatus = `公開データ更新 ${timestamp(Date.parse(snapshot.synced_at))} · クイズ履歴はこの端末に暗号化保存`;
  function render() {
    refreshPracticeClock();
    if (mode !== "stats") renderPractice();
    root.toggleAttribute("data-round-active", standardAnswer && roundStarted && Boolean(selected));
    // Keep the exercise focused. Building the card-management lists on each
    // answer is expensive for large decks and serves no purpose mid-round.
    const inQuestion = standardAnswer && roundStarted && Boolean(selected);
    progress.hidden = inQuestion && progress.textContent === publicationStatus;
    management.hidden = sync.hidden = cloudDetails.hidden = inQuestion;
    if (mode !== "practice" && !inQuestion) {
      renderManagement();
      renderSync();
    }
    bindMedia();
  }

  void run(async () => {
    rememberProfile(await withProfile(snapshot, counts));
    if (mode !== "practice") reviewStatus = await loadReviewStatus(key).catch(() => undefined);
    if (!live()) return;
    if (!standardAnswer) selectNext();
    else restorePractice();
    mountedPractice = true;
    if (writeable) gradeDrain();
    void synchronizeHistory();
    progress.textContent = publicationStatus;
  });
}
