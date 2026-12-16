import { configureQuizCloud, quizCloudSettings, syncAtlasHistory } from "./anki-history-cloud.mjs?v=2";
import { deckTree, filterCards } from "./stats.mjs";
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

function deckPracticeStats(snapshot, history) {
  const summary = new Map(), direct = new Map();
  function add(map, name, events) {
    const stats = map.get(name) ?? { cards: 0, answered: 0, latestCorrect: 0, attempts: 0, correct: 0 };
    stats.cards++;
    if (events.length) {
      stats.answered++;
      stats.latestCorrect += Number(events[0].correct);
      stats.attempts += events.filter(event => !event.needsReview).length;
      for (const event of events) stats.correct += Number(event.correct);
    }
    map.set(name, stats);
  }
  for (const card of snapshot.cards) {
    if (card.suspended || card.queue < 0 || !hasSides(card)) continue;
    const events = history.byCard.get(card.id) ?? [];
    add(summary, null, events);
    add(direct, card.deck, events);
    const parts = card.deck.split("::");
    for (let i = 1; i <= parts.length; i++) add(summary, parts.slice(0, i).join("::"), events);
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
  ["unseen", "未回答"],
];

function matchesPracticeFilter(events, filter, threshold) {
  const last = events[0];
  const lastWrong = last?.correct === false && !last.needsReview;
  switch (filter) {
    case "answered": return events.length > 0;
    case "missed": return lastWrong;
    case "review": return lastWrong || Boolean(last?.needsReview);
    case "ever-missed": return events.some(event => !event.correct && !event.needsReview);
    case "low": {
      const graded = events.filter(event => !event.needsReview);
      return graded.length > 0 && graded.filter(event => event.correct).length * 100 < threshold * graded.length;
    }
    case "unseen": return events.length === 0;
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
      sent && `Ankiへの送信受付 ${sent}件（定期同期で反映）`,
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
  const practicePicker = makeDeckPicker(nodes, "出題デッキ");
  const reportPicker = makeDeckPicker(nodes, "成績のデッキ");
  let practiceDeck = null;
  let practiceSubdecks = true;
  let practiceFilter = "all", practiceThreshold = 80;
  let profile, history, selected, revealed = false, busy = false;
  const trail = [];
  let reviewIndex = null, reviewOpened = null, roundSize = 0;
  let roundQueue = [], roundCursor = 0, timerText, timerId;
  let draft = '', started = performance.now(), elapsed = 0, done = 0, right = 0, reviewCount = 0;
  let logLimit = 25;
  let reportFilter = "all";
  let reportLimit = 25;
  let reportDeck = null;
  let reportSubdecks = true;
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
        const remote = await syncAtlasHistory(settings, scope, device,
          async () => (await withProfile(snapshot, counts)).events, fetch, controller.signal);
        if (!live() || controller.signal.aborted || !syncToggle.checked) return;
        // Cache separately. Remote grades must never enter Anki's write queue.
        const updated = await withProfile(snapshot, counts, (data) => {
          if (controller.signal.aborted || !syncToggle.checked) return false;
          if (JSON.stringify(data.cloudEvents ?? {}) === JSON.stringify(remote)) return false;
          data.cloudEvents = remote;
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
    root.querySelectorAll("button, select, .anki-deck-picker input").forEach((control) => {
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
    const deckScope = practiceDeck === null ? snapshot : {
      ...snapshot, cards: filterCards(snapshot.cards, { decks: [practiceDeck], includeSubdecks: practiceSubdecks }),
    };
    return rankCards(deckScope, profile, history, Date.now());
  }

  function updateTimer() {
    if (!timerText?.isConnected) return;
    const active = standardAnswer && selected ? Math.max(0, (reviewOpened ?? performance.now()) - started) : 0;
    const label = "解答時間 " + Math.floor((elapsed + active) / 1000) + "秒";
    if (timerText.textContent !== label) timerText.textContent = label;
  }

  function selectNext() {
    selected = standardAnswer ? roundQueue[roundCursor++] : rankedForDeck().find(({ card }) => !seen.has(card.id));
    revealed = false;
    reviewIndex = reviewOpened = null;
    draft = '';
    started = performance.now();
  }

  function filteredRound(ranked) {
    return ranked.filter(({card}) => matchesPracticeFilter(history.byCard.get(card.id) ?? [], practiceFilter, practiceThreshold));
  }

  function resetRound(ranked = standardAnswer ? filteredRound(rankedForDeck()) : rankedForDeck()) {
    seen.clear();
    trail.length = 0;
    roundSize = ranked.length;
    roundQueue = standardAnswer ? ranked : [];
    roundCursor = 0;
    elapsed = done = right = reviewCount = 0;
    selectNext();
  }

  let roundStarted = !standardAnswer, mountedPractice = false;
  let pendingAnswer, pendingPause;

  function checkpointPractice() {
    if (!mountedPractice || !standardAnswer || !practiceResume) return;
    const now = performance.now();
    practiceResume.current = {
      key, scope, snapshotAt: snapshot.synced_at, roundStarted,
      practiceDeck, practiceSubdecks, practiceFilter, practiceThreshold,
      roundQueue, roundCursor, roundSize, selected, seen: [...seen], trail: [...trail],
      draft, revealed, reviewIndex, elapsed, done, right, reviewCount, pendingAnswer, pendingPause,
      activeMs: selected ? Math.max(0, (reviewOpened ?? now) - started) : 0,
    };
  }

  function restorePractice() {
    const saved = practiceResume?.current;
    if (!standardAnswer || !saved || saved.key !== key || saved.scope !== scope ||
        saved.snapshotAt !== snapshot.synced_at) return;
    ({roundStarted, practiceDeck, practiceSubdecks, practiceFilter, practiceThreshold,
      roundQueue, roundCursor, roundSize, selected, draft, revealed, reviewIndex,
      elapsed, done, right, reviewCount} = saved);
    for (const id of saved.seen) seen.add(id);
    trail.push(...saved.trail);
    const now = performance.now();
    started = now - saved.activeMs;
    reviewOpened = reviewIndex === null ? null : now;
    if (saved.pendingAnswer && selected?.card.id === saved.pendingAnswer.cardId &&
        Object.hasOwn(profile.events, saved.pendingAnswer.id)) {
      finishGrade(selected.card, saved.pendingAnswer);
    } else if (saved.pendingPause === selected?.card.id && selected && profile.paused[selected.card.id]) {
      leaveStandardCard(selected.card);
    }
    if (roundStarted && selected) notify("演習の続きから再開しました。");
  }

  signal?.addEventListener("abort", () => {
    checkpointPractice();
    if (timerId != null) { clearInterval(timerId); timerId = undefined; }
  }, {once: true});
  const rangeDrawer = el("details", undefined, "atlas-range-tree");
  function renderPractice() {
    const title = el("h2", "練習");
    practice.classList.toggle("anki-standard-practice", standardAnswer);
    if (standardAnswer) practice.toggleAttribute("data-answer-open", reviewIndex !== null || revealed || Boolean(draft.trim()));
    const deckStats = standardAnswer && !roundStarted ? deckPracticeStats(snapshot, history) : null;
    const picker = (!standardAnswer || !roundStarted) && practicePicker(practiceDeck, practiceSubdecks, (name, includeSubdecks) => {
      if (busy || !live() || (name === practiceDeck && includeSubdecks === practiceSubdecks)) return;
      practiceDeck = name;
      practiceSubdecks = includeSubdecks;
      if (!standardAnswer) resetRound();
      render();
    }, deckStats);
    if (standardAnswer && !roundStarted) {
      const heading = el("summary");
      heading.append(el("strong", "範囲"), el("span", practiceDeck === null
        ? "すべてのデッキ" : practiceDeck.replaceAll("::", " / "), "muted"));
      rangeDrawer.replaceChildren(heading, picker);
      const ranked = rankedForDeck();
      let matching = filteredRound(ranked);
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
      const fields = el("div", undefined, "atlas-range-actions");
      fields.append(filterLabel, thresholdLabel);
      const shortcuts = el("div", undefined, "atlas-range-actions");
      const chips = ["all", "answered", "review", "unseen"].map(id => {
        const title = PRACTICE_FILTERS.find(([value]) => value === id)[1];
        const button = action(title, () => { filterField.value = id; updateFilter(); });
        shortcuts.append(button);
        return [id, button];
      });
      const status = el("span", "", "muted");
      status.setAttribute("role", "status");
      const start = action("演習を始める", () => {
        if (busy || !live() || !matching.length) return;
        roundStarted = true;
        resetRound(matching);
        render();
        const prompt = practice.querySelector(".prompt");
        prompt?.focus({ preventScroll: true });
        prompt?.scrollIntoView({ block: "nearest" });
      }, true);
      function updateFilter() {
        practiceFilter = filterField.value;
        practiceThreshold = Number(thresholdField.value);
        thresholdLabel.hidden = practiceFilter !== "low";
        matching = filteredRound(ranked);
        status.textContent = matching.length ? `対象 ${matching.length} 問` : "条件に合う問題がありません";
        start.disabled = !matching.length;
        for (const [id, button] of chips) {
          const active = id === practiceFilter;
          button.setAttribute("aria-pressed", String(active));
          button.classList.toggle("primary", active);
          button.classList.toggle("subtle", !active);
        }
      }
      filterField.addEventListener("change", updateFilter);
      thresholdField.addEventListener("change", updateFilter);
      updateFilter();
      const controls = el("div", undefined, "atlas-range-actions");
      controls.append(status, start);
      const setup = el("section", undefined, "atlas-range-setup");
      setup.append(el("h2", "絞り込み練習"), rangeDrawer, shortcuts, fields, el("small", "正答率は演習で採点した回答のみ。バーは直近で正解した問題の割合。", "muted"), controls);
      practice.replaceChildren(setup);
      return;
    }
    const total = standardAnswer ? roundSize : Math.max(rankedForDeck().length, seen.size);
    const bar = el("progress");
    bar.max = Math.max(1, total);
    bar.value = seen.size;
    bar.setAttribute("aria-label", "演習進捗");
    const changeRange = action("範囲を変更", () => {
      roundStarted = false;
      rangeDrawer.open = false;
      reviewIndex = reviewOpened = null;
      revealed = false;
      draft = "";
      render();
      practice.querySelector(".atlas-range-tree > summary")?.focus({ preventScroll: true });
    });
    const top = el("div", undefined, "atlas-range-actions");
    top.append(changeRange);
    if (standardAnswer && selected && reviewIndex === null) {
      const { card } = selected;
      const menu = el("details", undefined, "atlas-range-tree");
      const extras = el("div", undefined, "atlas-range-actions");
      extras.append(
        action("スキップ", () => { if (!busy && live() && selected?.card === card) { leaveStandardCard(card); render(); focusPrompt(); } }),
        action("しばらく出さない", () => changePause(card, true))
      );
      menu.append(el("summary", "カードの操作"), extras);
      top.append(menu);
    }
    const stats = el("p", `進捗 ${seen.size} / ${total} · 今回の正答率 ${done > reviewCount ? rateText({correct: right, total: done - reviewCount}) : "未採点"} · `, "muted");
    timerText = el("span");
    stats.append(timerText);
    practice.replaceChildren(...(standardAnswer ? [top] : [title, picker]),
      ...(writeable && !standardAnswer ? [el("p", "正解・不正解を確定したカードだけAnkiに送ります。答えを見る・スキップでは送信しません。", "muted")] : []), ...(standardAnswer ? [] : [bar]), stats);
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
      if (standardAnswer ? trail.length : rankedForDeck().length) {
        const completed = el("p", "この一巡の出題が終わりました。");
        completed.tabIndex = -1;
        completed.dataset.quizComplete = "";
        practice.append(completed, action("もう一巡する", () => { resetRound(); render(); }, true));
        if (standardAnswer && trail.length) practice.append(reviewActions());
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
    if (index !== null && reviewIndex === null) reviewOpened = performance.now();
    if (index === null && reviewOpened !== null) {
      started += performance.now() - reviewOpened;
      reviewOpened = null;
    }
    reviewIndex = index;
    render();
    focusPrompt();
  }

  function focusPrompt() {
    const anchor = practice.querySelector(".prompt") ?? practice.querySelector("[data-quiz-complete]");
    anchor?.focus({preventScroll: true});
    anchor?.scrollIntoView({block:"nearest"});
  }

  function reviewActions() {
    const actions = el("div", undefined, "quiz-actions");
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
    if (correct === null) elapsed += Math.max(0, performance.now() - started);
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
    meta.append(el("p", `${card.deck} · ${position} / ${total}問`, "muted"), accuracy);
    const showAnswer = previous ? previous.correct !== null || previous.revealed : revealed;
    const front = el("div", undefined, "prompt anki-quiz-side");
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
    const review = action("要復習", () => grade(card, false, true));
    review.className = "secondary";
    grades.append(yes, no, review);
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
        if (state === "review") part.style.background = "#d5a140";
        track.append(part);
      }
      legend.append(el("span", `${label} ${size}`, state));
    }
    progressView.append(track, legend);
    panel.append(meta, progressView, el("p", `演習の正答率 ${rateText(rate)}${rate.initial ? "（Ankiを初期値に使用）" : ""}`, "muted"), front);
    showContentNotes(panel, front);
    panel.append(form, feedback);
    const actions = reviewActions();
    actions.className = "atlas-range-actions";
    page.append(actions, panel);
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
      answeredAt: Date.now(), correct, elapsedMs: Math.max(0, Math.round(performance.now() - started)),
      ...(needsReview ? {needsReview: true} : writeable && cardVersions?.has(card.id) ? {syncRequested: true} : {}) };
    preview = null;
    pendingAnswer = event;
    await run(async () => {
      const value = await withProfile(snapshot, counts, (data) => recordAnswer(data, event));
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
      new Option("クイズ未回答", "new"), new Option("出題休止中", "paused"));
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
      const last = history.byCard.get(card.id)?.[0];
      return reportFilter === "all" || (reportFilter === "wrong" && last?.correct === false) ||
        (reportFilter === "new" && !last) || (reportFilter === "paused" && profile.paused[card.id]);
    });
    const rows = el("ul");
    for (const card of matches.slice(0, reportLimit)) {
      const quiz = quizRate(profile, card.id, history.byCard.get(card.id) ?? []);
      rows.append(el("li", `${description(card)} · クイズ${quiz.initial ? "（Anki初期値）" : ""} ${rateText(quiz)} · Anki ${rateText(counts.get(card.id))}`));
    }
    results.append(el("p", `${matches.length}枚`), rows);
    if (matches.length > reportLimit) results.append(action("カードをさらに表示", () => {
      reportLimit += 25;
      renderManagement();
    }));
    management.append(pauses, unsupported, logs, results);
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
      el("p", "受付後は定期同期を待ちます。Ankiには処理時刻で記録され、実際の回答時刻はクイズ履歴に残ります。Anki側でカードが変わっていれば反映を見送ります。先にAnkiを同期し、反映を確認するまで対象カードの学習は控えてください。", "muted"),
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
      syncMessage = `${sent}件の送信を受け付けました。定期同期後にAnkiとGitHubのIssuesで反映を確認してください。`;
      notify(syncMessage);
    }, true);
  }

  function render() {
    if (mode !== "stats") renderPractice();
    root.toggleAttribute("data-round-active", standardAnswer && roundStarted && Boolean(selected));
    // Keep the exercise focused. Building the card-management lists on each
    // answer is expensive for large decks and serves no purpose mid-round.
    const inQuestion = standardAnswer && roundStarted && Boolean(selected);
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
    progress.textContent = `公開データ更新 ${timestamp(Date.parse(snapshot.synced_at))} · クイズ履歴はこの端末に暗号化保存`;
  });
}
