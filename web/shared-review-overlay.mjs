import { decryptData } from "./vault.mjs";
import { REVIEW_MARKER, REVIEW_TITLE, TAG_REPOSITORY } from "./tag-queue.mjs";
import { fetchReviewFeed } from "./review-auto.mjs";

const API = "https://api.github.com/repos/" + TAG_REPOSITORY + "/issues";
const OWNER = TAG_REPOSITORY.split("/")[0];
const CLAIM = "[Anki Atlas] Review processing - check Anki before retrying";
const SUCCESS = "回答のAnkiWebへの反映を確認しました。Ankiで同期してください。";
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const hash = /^[a-f0-9]{64}$/;
const ratings = new Set(["again","hard","good","easy"]);
const prefix = REVIEW_MARKER + "\n```json\n", suffix = "\n```";
const maxPages = 4, maxCache = 600;

function requestShape(p) {
  return p?.format === "anki-atlas-review" && p.version === 1 &&
    Object.keys(p).length === 6 && typeof p.request_id === "string" && uuid.test(p.request_id) &&
    Number.isSafeInteger(p.card_id) && p.card_id > 0 &&
    typeof p.review_version === "string" && hash.test(p.review_version) && ratings.has(p.rating);
}

export function selectSharedReview(card, records, localEntry) {
  const rows = (records || []).filter(r => r.cardId === card.id && r.version === card.review_version);
  const rank = {confirmed: 0, pending: 1};
  const live = rows.filter(r => Object.hasOwn(rank,r.status) && ratings.has(r.rating));
  live.sort((a,b) => rank[a.status]-rank[b.status] || a.issueNumber-b.issueNumber);
  if (live.length) return live[0];
  if (!localEntry || localEntry.version !== card.review_version || localEntry.status === "stale" ||
      localEntry.status === "failed" || (localEntry.cardId != null && localEntry.cardId !== card.id)) return null;
  const eid = localEntry.eventId ?? localEntry.request_id;
  if (eid && rows.some(r => r.status === "failed" && r.eventId === eid)) return null;
  return localEntry;
}

export function createSharedReviewReader({key, fetchImpl = (url, opts) => fetchReviewFeed(key,url,opts),
  now = Date.now, decrypt = decryptData} = {}) {
  const known = new Map(), receipts = new Set();
  let live = true, first = true, cursor = 0, holding = null, running, retryAt = 0;
  const result = () => live ? [...known.values()].flatMap(e => e.record ? [{...e.record}] : []) : [];
  async function pages(endpoint, params, signal) {
    const rows = [];
    for (let page = 1; page <= maxPages; ++page) {
      const url = new URL(endpoint);
      url.search = new URLSearchParams({...params,per_page:"100",page:String(page)}).toString();
      const res = await fetchImpl(url.href, {method:"GET", signal, credentials:"omit", redirect:"error", cache:"no-store"});
      if (!res.ok) {
        if (res.status === 403 || res.status === 429) {
          retryAt = Math.max(now()+60000, Number(res.headers?.get("x-ratelimit-reset") || 0)*1000,
            now()+Number(res.headers?.get("retry-after") || 0)*1000);
        }
        throw new Error("共有回答を現在取得できません。");
      }
      const batch = await res.json();
      if (!Array.isArray(batch)) throw new Error("回答一覧の形式が正しくありません。");
      rows.push(...batch);
      if (batch.length < 100) return {rows, complete:true};
    }
    return {rows, complete:false};
  }
  async function load(signal) {
    if (!live || !key || signal.aborted || now() < retryAt) return result();
    const t = now();
    const since = new Date(cursor ? cursor-30000 : t-86400000).toISOString();
    const query = {creator:OWNER, sort:"updated", direction:"desc"};
    const recent = await pages(API,{...query,state:"all",since},signal);
    if (!live || signal.aborted) return result();
    const open = first ? await pages(API,{...query,state:"open"},signal) : {rows:[]};
    const issues = new Map([...open.rows,...recent.rows].filter(x =>
      Number.isSafeInteger(x?.number) && x.number > 0 && !x.pull_request &&
      x.user?.id === 336999662 && x.user?.login?.toLowerCase() === OWNER
    ).map(x => [x.number,x]));
    const unresolved = [...issues.values()].filter(x => x.state === "closed" && x.title === CLAIM &&
      x.state_reason === "completed" && !receipts.has(x.number));
    const wanted = new Set(unresolved.map(x => x.number));
    if (wanted.size) {
      // Include receipts from before an issue was administratively edited.
      const cutoff = Math.min(t,...unresolved.map(x => Date.parse(x.created_at)).filter(Number.isFinite));
      const comments = await pages(API + "/comments", {sort:"updated",direction:"desc",
        since:new Date(Math.min(t-86400000,cutoff)-30000).toISOString()},signal);
      if (!live || signal.aborted) return result();
      for (const c of comments.rows) {
        if (c?.user?.id !== 41898282 || c.user.login !== "github-actions[bot]" || c.user.type !== "Bot" ||
            c.body !== SUCCESS || typeof c.issue_url !== "string") continue;
        const n = Number(c.issue_url.split("/").pop());
        if (wanted.has(n) && c.issue_url === API + "/" + n) receipts.add(n);
      }
      // A truncated comment feed is not proof of rejection. Keep the last known state
      // for unresolved receipts and try again on the next sweep.
      if (!comments.complete) for (const n of wanted) if (!receipts.has(n)) issues.delete(n);
      if (!comments.complete) recent.complete = false;
    }
    const queue = [...issues.values()];
    async function handle() {
      while (live && !signal.aborted && queue.length) {
        const x = queue.shift(), prior = known.get(x.number);
        if (typeof x.body !== "string" || x.body.length > 60000 || !x.body.startsWith(prefix) || !x.body.endsWith(suffix)) {
          if (prior?.record) known.set(x.number,{...prior,record:{...prior.record,status:"failed"}});
          continue;
        }
        let rec = prior?.body === x.body ? prior.record : null;
        if (!rec && prior?.body !== x.body) {
          try {
            const payload = await decrypt(JSON.parse(x.body.slice(prefix.length,-suffix.length)),key);
            if (requestShape(payload)) rec = {issueNumber:x.number,cardId:payload.card_id,version:payload.review_version,
              rating:payload.rating,eventId:payload.request_id};
          } catch { /* not a review from this unlocked collection */ }
        }
        if (!live || signal.aborted) return;
        const status = x.state === "open" && [REVIEW_TITLE,CLAIM].includes(x.title) ? "pending" :
          x.state === "closed" && x.state_reason === "completed" && x.title === CLAIM && receipts.has(x.number) ? "confirmed" : "failed";
        known.set(x.number,{body:x.body,record:rec ? {...rec,status} : null});
      }
    }
    await Promise.all([handle(),handle(),handle()]);
    if (!live || signal.aborted) return result();
    // Evict only old terminal entries, never silently erase unresolved known answers just because a page is full.
    if (known.size > maxCache) for (const [n,e] of known) {
      if (known.size <= maxCache) break;
      if (!e.record || e.record.status !== "pending") { known.delete(n); receipts.delete(n); }
    }
    if (recent.complete) cursor = t;
    first = false;
    return result();
  }
  return {
    refresh({signal} = {}) {
      if (!live || !key || signal?.aborted) return Promise.resolve(result());
      if (holding) return holding;
      running = new AbortController();
      const ctl = running, cancel = () => ctl.abort();
      signal?.addEventListener("abort",cancel,{once:true});
      holding = load(ctl.signal).catch(() => result()).finally(() => {
        signal?.removeEventListener("abort",cancel); holding = null;
      });
      return holding;
    },
    dispose() { live = false; running?.abort(); known.clear(); receipts.clear(); key = null; }
  };
}
