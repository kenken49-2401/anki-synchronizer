import { requireAccess, showApp } from "./atlas-access.mjs";

import * as quizQuestionComments from "./quiz-comments.mjs";

const mediaRoot = "https://raw.githubusercontent.com/kenken49-2401/anki-synchronizer/8f275c4567915bcd63d1e149e3bf3c2605506dc6/";
const encoder = new TextEncoder();
const pathOf = path => path.split("?")[0].replace(/^\.\//, "");

async function encryptedFile(url, cache = "default") {
  const response = await fetch(url, {cache, credentials: "omit", redirect: "error"});
  if (!response.ok) throw new Error("教材を取得できません。");
  return response.arrayBuffer();
}

async function unpack(key, name, ciphertext) {
  const bytes = new Uint8Array(await ciphertext);
  if (bytes.length < 28 || bytes.length > 32 * 1024 * 1024) throw new Error("教材の形式が正しくありません。");
  const clear = await crypto.subtle.decrypt({
    name: "AES-GCM", iv: bytes.subarray(0, 12), additionalData: encoder.encode(name),
  }, key, bytes.subarray(12));
  const blob = new Blob([clear]);
  new Uint8Array(clear).fill(0);
  if (name.endsWith(".webp")) return new Response(blob);
  return new Response(blob.stream().pipeThrough(new DecompressionStream("gzip")));
}


// Enrich the feedback only on the two source banks after the normal sign-in.
// Changing neither the prompts nor the answers keeps variant and attempt keys stable.
function addPeaceTreatyContext(name, bank) {
  const stem = "s-center-seikei-";
  const affected = ["2014-follow-q31-tf-1", "2012-main-q32-tf-1",
    "2018-follow-q20-tf-4", "2013-follow-q32-tf-1"].map(s => stem + s);
  const context = "用語の背景：ウェストファリア条約は、1648年にヨーロッパの三十年戦争を終わらせた一連の講和条約。神聖ローマ帝国内では、宗派の対立を武力で決着させるのでなく、異なる宗派の共存と諸侯の権限を条約で認めた。ヨーロッパで主権国家が並び立つ秩序の節目とされるのはそのためで、世界各地の国がこの条約に参加したわけではない。";
  function extend(q) {
    if (typeof q?.explanation === "string" && !q.explanation.includes(context))
      q.explanation += "\n\n" + context;
  }
  if (name === "politics-economics-choice-practice.json") {
    for (const section of bank?.sections ?? []) {
      for (const q of section.questions ?? []) if (affected.includes(q.id)) extend(q);
    }
  } else if (name === "politics-economics-choice-variants.json") {
    for (const id of affected) extend(bank?.variants?.[id]);
  }
}

function assetReader(key, {banks, media}, masterKey) {
  const loading = new Map();
  function load(name) {
    if (!Object.hasOwn(media, name)) throw new Error("教材が見つかりません。");
    if (!loading.has(name)) {
      const request = unpack(key, name, encryptedFile(mediaRoot + media[name] + ".bin"))
        .finally(() => loading.delete(name));
      loading.set(name, request);
    }
    return loading.get(name);
  }
  // Share in-flight fetches for a cropped scan, its full-size view and zoom
  // link. Keep a blob URL alive only while a rendered element is using it.
  const gallery = new Map();
  const owners = new Map();
  const visible = typeof IntersectionObserver === "function" ?
    new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        visible.unobserve(entry.target);
        const owner = owners.get(entry.target);
        if (owner) void attach(entry.target, owner);
      }
    }, { rootMargin: "250px" }) : null;

  function prune() {
    for (const [node, owner] of owners) {
      if (!node.isConnected) {
        visible?.unobserve(node);
        owners.delete(node);
        owner.retry?.remove();
      }
    }
    const active = new Set(Array.from(owners.values(), owner => owner.name));
    for (const [name, entry] of gallery) {
      if (entry.url && !active.has(name)) {
        URL.revokeObjectURL(entry.url);
        gallery.delete(name);
      }
    }
  }
  function offerRetry(name) {
    const matches = [...owners].filter(([node, item]) =>
      item.name === name && node.isConnected && item.failed);
    if (!matches.length || matches.some(([, item]) => item.retry?.isConnected)) return;
    const [node, item] = matches[0];
    const retry = document.createElement("button");
    retry.className = "secondary";
    retry.type = "button";
    retry.textContent = "画像を再読み込み";
    retry.onclick = () => {
      retry.remove();
      for (const [target, current] of owners) {
        if (current.name !== name || !current.failed || !target.isConnected) continue;
        current.failed = false;
        target.setAttribute("aria-busy", "true");
        void attach(target, current);
      }
    };
    item.retry = retry;
    // The scan itself may be wrapped in its zoom link.
    (node.closest("a") ?? node).after(retry);
  }
  async function attach(node, owner) {
    const { name, attribute } = owner;
    try {
      if (!gallery.has(name)) {
        const entry = {};
        entry.request = load(name).then(async response => {
          const type = name.endsWith(".svg") ? "image/svg+xml" : "image/webp";
          entry.url = URL.createObjectURL(new Blob([await response.arrayBuffer()], {type}));
          return entry.url;
        }).catch(error => {
          gallery.delete(name);
          throw error;
        });
        gallery.set(name, entry);
      }
      const url = await gallery.get(name).request;
      if (owners.get(node) === owner && node.isConnected) {
        node[attribute] = url;
        node.removeAttribute("aria-busy");
      }
    } catch {
      if (owners.get(node) === owner && node.isConnected) {
        node.removeAttribute("aria-busy");
        owner.failed = true;
        offerRetry(name);
      }
    } finally {
      prune();
    }
  }
  function bind(node, path, attribute) {
    const owner = {name: pathOf(path), attribute};
    owners.get(node)?.retry?.remove();
    owners.set(node, owner);
    node.removeAttribute(attribute);
    node.setAttribute("aria-busy", "true");
    // A link inside a closed details element must not start a full-page
    // download. Images needed to determine the layout load immediately.
    if (visible && !gallery.has(owner.name) && (attribute === "href" || node.loading === "lazy")) visible.observe(node);
    else void attach(node, owner);
  }
  new MutationObserver(prune).observe(document.getElementById("app"), {childList: true, subtree: true});
  return {
    async fetch(path) {
      const name = pathOf(path);
      if (Object.hasOwn(banks, name)) {
        const data = banks[name];
        if (name.startsWith("politics-economics-choice-")) addPeaceTreatyContext(name, data);
        // Preserve the original fetch contract without serializing the bank again.
        return {ok: true, json: async () => data};
      }
      if (Object.hasOwn(media, name)) return (await load(name)).clone();
      return new Response(null, {status: 404});
    },
    image: (node, path) => bind(node, path, "src"),
    link: (node, path) => bind(node, path, "href"),
    async loadAnki() {
      const { mountIntegratedAnki } = await import("./quiz-integration.mjs");
      return { mountIntegratedAnki: (root, mode, signal) => mountIntegratedAnki(root, mode, signal, masterKey) };
    },
  };
}

const startupFiles = ["./quiz-code.bin", "./quiz-bank.bin"];
let files;
function preload() {
  files ??= startupFiles.map(url => encryptedFile(url));
  for (const file of files) file.catch(() => {}); // handled by start() after authentication
}
function takeStartupFiles() {
  preload();
  const downloads = files;
  files = null;
  // A failed speculative request must not prevent a signed-in user from
  // starting the quiz. Retry the failed download only; preserve validation.
  return downloads.map((download, index) =>
    download.catch(() => encryptedFile(startupFiles[index], "reload")));
}
async function importQuizKey(encoded) {
  const raw = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
  try {
    return await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
  } finally {
    raw.fill(0);
  }
}

async function start() {
  const { access, masterKey } = await requireAccess("一問一答クイズ", preload);
  showApp();
  if (!access.quiz) throw new Error("教材の公開準備が完了していません。");
  preload();
  const [key, program] = await Promise.all([
    importQuizKey(access.quiz),
    access.program ? importQuizKey(access.program) : null,
  ]);
  delete access.quiz;
  delete access.program;
  const [code, bank] = takeStartupFiles();
  const [app, data] = await Promise.all([
    unpack(program ?? key, "quiz-code.bin", code).then(async response => {
      const url = URL.createObjectURL(new Blob([await response.blob()], {type: "text/javascript"}));
      try { return await import(url); } finally { URL.revokeObjectURL(url); }
    }),
    unpack(key, "quiz-bank.bin", bank).then(response => response.json()),
  ]);
  // Bind after access succeeds and before starting the comment-enabled exercise screens.
  globalThis.quizQuestionComments = quizQuestionComments;
  app.start(assetReader(key, data, masterKey));
}

start().catch(() => {
  const root = document.getElementById("app");
  root.textContent = "教材を読み込めませんでした。通信状態を確認してください。";
  const retry = document.createElement("button");
  retry.className = "secondary";
  retry.textContent = "再読み込み";
  retry.onclick = () => location.reload();
  root.append(retry);
});
