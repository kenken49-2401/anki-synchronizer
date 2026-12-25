import { installAutoWordOrder, constrainedOrderForm } from "./quiz-word-order.mjs";
import { questionCatalog } from "./quiz-catalog.mjs";
import { tickLimit } from "./quiz-time-limits.mjs";
import { requireAccess, showApp } from "./atlas-access.mjs";

import {createPeArchive} from "./quiz-pe-archive.mjs";
import { organizePublicCenter } from "./quiz-public-center.mjs";

import {examCredits, mountImport} from "./quiz-exam-credit.mjs";
import * as quizQuestionComments from "./quiz-comments.mjs";

// The assets are public ciphertext at a fixed revision; all three transports
// return the same bytes and AES-GCM checks every asset before it is rendered.
const mediaRepo = "kenken49-2401/anki-synchronizer";
const mediaRevision = "8f275c4567915bcd63d1e149e3bf3c2605506dc6";
const mediaRoot = `https://raw.githubusercontent.com/${mediaRepo}/${mediaRevision}/`;
const mediaCdn = `https://cdn.jsdelivr.net/gh/${mediaRepo}@${mediaRevision}/`;
const mediaApi = `https://api.github.com/repos/${mediaRepo}/contents/`;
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
const teachingContexts = new Map();
for (const [keys, note] of [
  [["2014-follow-q31-tf-1","2012-main-q32-tf-1","2018-follow-q20-tf-4","2013-follow-q32-tf-1"], "用語の背景：ウェストファリア条約は、1648年にヨーロッパの三十年戦争を終わらせた一連の講和条約。神聖ローマ帝国内では、宗派の対立を武力で決着させるのでなく、異なる宗派の共存と諸侯の権限を条約で認めた。ヨーロッパで主権国家が並び立つ秩序の節目とされるのはそのためで、世界各地の国がこの条約に参加したわけではない。"],
  [["2012-follow-q28-tf-1","2020-follow-q13-tf-2"], "用語の背景：違憲審査とは、国の決まりや行為が憲法に反しないかを裁判所が判断すること。日本では、具体的な事件を解決するのに必要な範囲で審査する。審査対象は法律だけでなく、命令・規則・処分にも及ぶ。"],
  [["2017-main-q17-tf-3"], "用語の背景：統治行為論とは、国家の統治の基本に関わり政治性が特に高い行為について、司法が判断を控えるという考え方。政治に関係する法令ならすべて違憲審査できない、ということではない。"],
  [["2018-main-q6-tf-3","2014-main-q29-tf-2","2020-main-q28-tf-1"], "用語の背景：国政調査権とは、衆参各議院が立法や行政監視に必要な事実を調べる権限（憲法62条）。証人の出頭・証言や記録の提出を求められるため、国会は政策の背景まで調べて判断できる。"],
  [["2017-main-q6-tf-3","2011-main-q16-tf-2","2014-follow-q28-tf-2"], "用語の背景：弾劾裁判所は、罷免の訴追を受けた裁判官を辞めさせるかどうか、両院の国会議員が裁く機関（憲法64条）。内閣が判決を気に入らないだけで裁判官を解任できないしくみになっている。"],
  [["2014-main-q10-tf-3","2016-main-q16-tf-3"], "用語の背景：条例の制定・改廃の直接請求とは、有権者が署名を集めて、条例案を議会で審議するよう求める制度。住民が決定そのものを代行するのではなく、提案の入口を開くので、否決もありうる。"],
  [["2014-follow-q30-tf-4"], "用語の背景：住民監査請求は、自治体のお金や財産の扱いに違法・不当な点があると考える住民が、監査委員に調査と是正を求める手続。監視される側の首長が許可する制度ではなく、住民一人でも請求できる。"],
  [["2013-main-q8-tf-4","2010-main-q22-tf-3","2019-follow-q3-tf-2"], "用語の背景：オンブズマンは、住民などの苦情をきっかけに、行政から距離を置いた立場で対応を調べ、必要なら改善を勧告する。勧告は、裁判所が判決で行政処分を取り消すこととは違う。"],
  [["2014-main-q4-tf-3","2013-main-q19-tf-3","2014-follow-q29-tf-2"], "用語の背景：条例とは、自治体が法令に違反しない範囲で地域のルールを定めるもの。地域で先に問題が表れれば、国の一律の制度を待たず、地域の実情に合わせて対応できる。"],
  [["2015-main-q9-tf-3"], "用語の背景：固定資本減耗とは、生産に使った機械や建物の価値が、摩耗や老朽化などで目減りした分。「総」は目減りに相当する生産まで含むので、総額から減耗を引くと、新たに増えた分である「純」になる。"],
  [["2015-main-q9-tf-4"], "用語の背景：工場が新たな価値を生むと、その価値は賃金や利益など、誰かの所得になる。同じ活動を『いくら生産したか』と『誰に所得が分配されたか』という二つの側から見るので、生産と所得の総額は対応する。"],
  [["2017-follow-q27-tf-4"], "用語の背景：名目GDPはその年の価格で生産額を数える。パンの個数が変わらず値段だけが上がっても金額は増えるため、実際に生産が増えたかを見る実質GDPでは価格変動の影響を除く。"],
  [["2015-follow-q4-tf-2"], "用語の背景：円安は外国通貨に対して円の価値が下がること。1ドル100円から125円なら、同じドルを買うのにより多くの円が必要になる。逆に円建て1万円の商品は100ドルから80ドルになり、外国から見れば割安になる。"],
  [["2017-main-q29-tf-3","2017-main-q29-tf-4"], "用語の背景：値上がりの出発点を比べる。原材料高などで作る費用が増えて価格が上がるのがコスト・プッシュ型。買いたい量に供給が追いつかず価格が上がるのがディマンド・プル型で、供給過剰とは逆。"],
  [["2016-follow-q30-tf-1"], "用語の背景：貨幣の実質価値とは、そのお金で買える物やサービスの量。1個100円の物が125円なら、同じ1,000円で10個から8個に減る。物価が上がると、同じ額面のお金の購買力は下がる。"],
  [["2013-follow-q10-tf-3","2013-main-q6-tf-3"], "用語の背景：預金準備率とは、対象となる預金残高に応じて銀行が中央銀行に準備として置く割合。他の条件が同じなら、この割合を下げると必要な準備が減る。教科書の単純なモデルでは、それだけ貸出を通じて預金を増やせる余地が広がる。"],
  [["2017-main-q28-tf-4","2014-main-q20-tf-3"], "用語の背景：信用創造は、銀行が貸出を行い、借り手の口座に預金を記帳することで新しい預金通貨が生まれる仕組み。「きちんと返済して企業の信用が高まる」という日常語の信用とは違う。"],
  [["2014-main-q20-tf-1"], "用語の背景：公開市場操作とは、中央銀行が国債などを売買して市場の資金量に働きかける手段。金融機関に直接貸す際の金利を決める仕組みとは、資金を供給する経路が異なる。"],
  [["2011-main-q38-tf-3"], "用語の背景：累進課税は、課税所得が大きくなるにつれて、追加の所得にかかる税率を高くする仕組み。超過累進方式では、税率の高い帯に入っても、以前の帯の所得まで全部その高い税率に変わるわけではない。"],
  [["2019-main-q4-tf-4","2012-follow-q1-tf-2"], "用語の背景：国際司法裁判所は国連の主要な司法機関。国家間の争いを裁く手続は、原則として当事国が裁判を受け入れていることが前提。一方の勧告的意見は、権限を与えられた国連機関などの求めに応じて法律上の問いに答えるもので、紛争当事国への判決とは異なる。"],
  [["2012-main-q32-tf-3","2011-main-q20-tf-1","2013-main-q35-tf-3","2018-follow-q20-tf-3"], "用語の背景：集団安全保障とは、平和を破る行為を全体の問題とみなし、参加国が共同で対処する仕組み。特定の仮想敵に対抗する同盟や、対立する国の力をつり合わせる勢力均衡とは違う。国連で具体的な強制措置を決めるには安保理の決定が必要で、自動発動ではない。"],
  [["2012-follow-q1-tf-4"], "用語の背景：国連安保理の拒否権とは、手続事項以外の決議案を常任理事国一国の反対票で成立させなくできる仕組み。棄権は反対票ではない。全加盟国からなる総会には、この特別な投票権はない。"],
  [["2013-main-q32-tf-2","2012-follow-q8-tf-3"], "用語の背景：最恵国待遇とは、ある貿易相手に与えた関税上などの有利な条件を、原則として他の加盟国にも与えること。FTAなど一定要件を満たす地域貿易協定は例外なので、部外の国に同じ特恵関税が必ず広がるわけではない。"],
  [["2012-main-q19-tf-2"], "用語の背景：関税同盟は、加盟国の間で関税をなくすだけでなく、加盟していない国からの輸入に共通の関税をかける。域外向けの関税を各国が別々に決める自由貿易地域との違いはここ。"],
]) for (const key of keys) teachingContexts.set("s-center-seikei-" + key, note);

const enrichedBanks = new WeakSet();
function addTeachingContext(name, bank) {
  if (!bank || typeof bank !== "object" || enrichedBanks.has(bank)) return;
  function extend(q, note) {
    if (note && typeof q?.explanation === "string" && !q.explanation.includes(note))
      q.explanation += "\n\n" + note;
  }
  if (name === "politics-economics-choice-practice.json") {
    for (const section of bank.sections ?? [])
      for (const q of section.questions ?? []) extend(q, teachingContexts.get(q.id));
  } else if (name === "politics-economics-choice-variants.json") {
    for (const [id, note] of teachingContexts) extend(bank.variants?.[id], note);
  } else return;
  enrichedBanks.add(bank);
}

// Retry only the affected encrypted asset, not the entire quiz. A stalled
// transport has a bounded timeout so the alternative can start promptly.
async function loadMedia(key, name, id) {
  const file = id + ".bin";
  const sources = [
    {url: mediaRoot + file, timeout: 3500},
    {url: mediaCdn + file, timeout: 5500},
    {url: mediaApi + file + "?ref=" + mediaRevision, timeout: 6500,
      headers: {Accept: "application/vnd.github.raw+json"}},
  ];
  let lastError;
  for (const {url, timeout, headers} of sources) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch(url, {cache: "default", credentials: "omit",
        redirect: "error", headers, signal: controller.signal});
      if (!response.ok) throw new Error("画像を取得できません。");
      // Authentication precedes returning any bytes or creating an object URL.
      return await unpack(key, name, response.arrayBuffer());
    } catch (error) {
      lastError = error;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError ?? new Error("画像を取得できません。");
}

function assetReader(key, {banks, media}, masterKey) {
  const loading = new Map();
  const englishFigureName="question-diagrams/en-seminar-9-3b-1c.svg";
  const fig=(banks?.["english-tw26-exercises.json"]?.sections??[]).flatMap(s=>s.questions??[]).find(q=>q.id==="tw26-9-3b-free-1")?.originalFigurePng;
  const bindEnglishFigure=(node,path,attr)=>{
    if(!fig||!String(path).endsWith(englishFigureName))return false;
    node[attr]="data:image/png;base64,"+fig;
    return true;
  };
  function load(name) {
    const id = Object.hasOwn(media, name) ? media[name] : null;
    if (typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id)) throw new Error("教材が見つかりません。");
    if (!loading.has(name)) {
      const request = loadMedia(key, name, id).finally(() => loading.delete(name));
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
        const data = name === "public-studies.json" ? organizePublicCenter(banks[name]) : banks[name];
        if (name.startsWith("politics-economics-choice-")) addTeachingContext(name, data);
        // Preserve the original fetch contract without serializing the bank again.
        return {ok: true, json: async () => data};
      }
      if (Object.hasOwn(media, name)) return (await load(name)).clone();
      return new Response(null, {status: 404});
    },
    image: (node, path) => bindEnglishFigure(node,path,"src") || bind(node, path, "src"),
    link: (node, path) => bindEnglishFigure(node,path,"href") || bind(node, path, "href"),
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
  let local; try { local=window.localStorage; } catch {}
  const credits=examCredits(data.banks["english-tw26-exercises.json"],local);
  globalThis.quizExamCredit=credits;
  globalThis.quizQuestionComments={...quizQuestionComments,mergeSnapshot(snapshot){
    globalThis.quizPeArchive?.observe(snapshot);
    const comments=quizQuestionComments.mergeSnapshot(snapshot);
    const exam=credits.merge(snapshot);
    return comments || exam;
  }};
  mountImport(credits,document.getElementById("app"));
  const {installSyncHelp} = await import("./quiz-sync-help.mjs");
  installSyncHelp(document.getElementById("app"),masterKey);
  globalThis.quizPeArchive=createPeArchive();
  globalThis.quizTickLimit=tickLimit;
  globalThis.quizQuestionCatalog=questionCatalog;
  globalThis.quizConstrainedOrder=constrainedOrderForm;
  installAutoWordOrder();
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
