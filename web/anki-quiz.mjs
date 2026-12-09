import { decryptPackage, fetchPackage } from "./vault.mjs";
import { loadReviewStatus, submitAutomaticReview } from "./review-auto.mjs";
import {
  MAX_SNAPSHOT_AGE, SEND_LIMIT, hasSides, importCards, quizHistory, quizRate, rankCards,
  recordAnswer, reviewCounts, reviewKey, updateQuiz, writebackCandidates,
} from "./anki-quiz-state.mjs";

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

function rateText(rate) {
  return rate?.total ? Math.round(rate.correct / rate.total * 100) + "%（" + rate.correct + " / " + rate.total + "）" : "未回答";
}

const timestamp = (ms) => new Date(ms).toLocaleString("ja-JP", { dateStyle: "medium", timeStyle: "medium" });
const description = (card) => `${card.deck} · ${card.front?.trim().slice(0, 64) || "図・書式付きカード"} · #${card.id}`;
const sameSource = (a, b) => a.source.kind === b.source.kind && a.source.profile === b.source.profile;

export function mountAnkiQuiz(root, { snapshot, key, cardHTML, bindMedia, isCurrent, notify, mode = "all" }) {
  if (!key) {
    root.replaceChildren(el("p", "Ankiクイズは閲覧パスワードでログインすると利用できます。"));
    return;
  }
  const progress = el("p", "クイズ履歴を復号しています…", "muted");
  progress.setAttribute("role", "status");
  const practice = el("section", undefined, "panel anki-quiz-panel");
  const management = el("section", undefined, "panel anki-quiz-panel");
  const sync = el("section", undefined, "panel anki-quiz-panel");
  root.replaceChildren(progress, ...(mode === "practice" ? [practice] : mode === "stats" ? [management, sync] : [practice, management, sync]));

  const live = () => root.isConnected && isCurrent();
  const counts = reviewCounts(snapshot);
  const cards = new Map(snapshot.cards.map((card) => [card.id, card]));
  const seen = new Set();
  const decks = [...new Set(snapshot.cards.map((card) => card.deck))]
    .sort((a, b) => a.localeCompare(b, "ja"));
  let deckIndex = 0;
  let profile, history, selected, revealed = false, busy = false;
  let logLimit = 25;
  let reportFilter = "all";
  let reportLimit = 25;
  let reportDeck = "";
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
    history = quizHistory(value);
  }

  async function run(operation, forSync = false) {
    if (busy || !live()) return;
    busy = true;
    root.setAttribute("aria-busy", "true");
    root.querySelectorAll("button, select").forEach((control) => { control.disabled = true; });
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
    const scope = deckIndex === 0 ? snapshot :
      { ...snapshot, cards: snapshot.cards.filter((card) => card.deck === decks[deckIndex - 1]) };
    return rankCards(scope, profile, history, Date.now());
  }

  function selectNext() {
    selected = rankedForDeck().find(({ card }) => !seen.has(card.id));
    revealed = false;
  }

  function renderPractice() {
    const title = el("h2", "練習");
    const deckLabel = el("label", "出題デッキ");
    const deckPicker = el("select");
    deckPicker.append(new Option("すべてのデッキ"), ...decks.map((deck) => new Option(deck)));
    deckPicker.selectedIndex = deckIndex;
    deckPicker.addEventListener("change", () => {
      deckIndex = deckPicker.selectedIndex;
      seen.clear();
      selectNext();
      render();
      practice.querySelector("select")?.focus({ preventScroll: true });
    });
    deckLabel.append(deckPicker);
    practice.replaceChildren(title, deckLabel);
    if (!selected) {
      if (rankedForDeck().length) {
        practice.append(el("p", "この一巡の出題が終わりました。"),
          action("もう一巡する", () => { seen.clear(); selectNext(); render(); }, true));
      } else {
        practice.append(el("p", "現在出題できるカードがありません。"));
      }
      return;
    }
    const { card, reason } = selected;
    const rate = quizRate(profile, card.id, history.byCard.get(card.id) ?? []);
    practice.append(
      el("p", `${card.deck} · #${card.id} · ${reason}`, "muted"),
      el("p", `クイズ正答率${rate.initial ? "（初期値・初回取り込み時のAnki）" : ""} ${rateText(rate)}`),
      el("p", `Anki正答率（最新の読み込み） ${rateText(counts.get(card.id))}`),
    );

    const faces = el("div", undefined, "anki-quiz-card");
    const front = el("div", undefined, "anki-quiz-side");
    front.innerHTML = cardHTML(card, "front");
    faces.append(el("h3", "問題"), front);
    showContentNotes(faces, front);
    practice.append(faces);
    const buttons = el("div", undefined, "anki-quiz-actions");
    if (revealed) {
      const back = el("div", undefined, "anki-quiz-side");
      back.innerHTML = cardHTML(card, "back");
      faces.append(el("h3", "答え"), back);
      showContentNotes(faces, back);
      buttons.append(action("正解", () => grade(card, true), true), action("不正解", () => grade(card, false)));
    } else {
      buttons.append(action("答えを見る", () => {
        revealed = true;
        renderPractice();
        buttonsFirstFocus();
        bindMedia();
      }, true));
    }
    buttons.append(
      action("次のカード", () => { seen.add(card.id); selectNext(); render(); buttonsFirstFocus(); }),
      action("しばらく出さない", () => changePause(card, true)),
    );
    practice.append(buttons);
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

  async function grade(card, correct) {
    const event = { id: crypto.randomUUID(), cardId: card.id, reviewVersion: card.review_version ?? null,
      answeredAt: Date.now(), correct };
    preview = null;
    await run(async () => {
      const value = await withProfile(snapshot, counts, (data) => recordAnswer(data, event));
      if (!live()) return;
      rememberProfile(value);
      seen.add(card.id);
      selectNext();
      progress.textContent = correct ? "正解をクイズ履歴に保存しました。" : "不正解をクイズ履歴に保存しました。";
    });
    if (live()) buttonsFirstFocus();
  }

  async function changePause(card, paused) {
    preview = null;
    await run(async () => {
      const value = await withProfile(snapshot, counts, (data) => {
        if (paused) data.paused[card.id] = true;
        else delete data.paused[card.id];
        return true;
      });
      if (!live()) return;
      rememberProfile(value);
      if (!paused) seen.delete(card.id);
      if (paused || !selected) selectNext();
      progress.textContent = paused ? "出題を休止しました。「出題休止中」から復帰できます。" : "出題を再開しました。";
    });
  }

  function renderManagement() {
    const open = [...management.querySelectorAll("details")].map((element) => element.open);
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
        list.append(el("li", `${timestamp(event.answeredAt)} · ${event.correct ? "正解" : "不正解"} · ${label ? description(label) : "#" + event.cardId + "（今回の公開データにありません）"}`));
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
      management.querySelectorAll("select")[1]?.focus();
    });
    label.append(filter);
    const deckLabel = el("label", "成績のデッキ ");
    const deckFilter = el("select");
    deckFilter.append(new Option("すべてのデッキ", ""), ...decks.filter(Boolean).map(deck => new Option(deck, deck)));
    deckFilter.value = reportDeck;
    deckFilter.addEventListener("change", () => {
      reportDeck = deckFilter.value;
      reportLimit = 25;
      renderManagement();
      management.querySelector("select")?.focus();
    });
    deckLabel.append(deckFilter);
    results.append(deckLabel, label);
    const matches = snapshot.cards.filter((card) => {
      if (reportDeck && card.deck !== reportDeck) return false;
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
    if (mode !== "practice") {
      renderManagement();
      renderSync();
    }
    bindMedia();
  }

  void run(async () => {
    rememberProfile(await withProfile(snapshot, counts));
    if (mode !== "practice") reviewStatus = await loadReviewStatus(key).catch(() => undefined);
    if (!live()) return;
    selectNext();
    progress.textContent = `公開データ更新 ${timestamp(Date.parse(snapshot.synced_at))} · クイズ履歴はこの端末に暗号化保存`;
  });
}
