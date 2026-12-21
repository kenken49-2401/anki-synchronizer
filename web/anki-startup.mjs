import { fetchPackage } from "./vault.mjs";

// Like the integrated quiz, overlap the first encrypted download with unlocking.
// Never reuse this package for an explicit refresh.
export function snapshotPrefetch(fetcher = fetchPackage, now = Date.now, url = undefined) {
  const ttl = 5 * 60_000;
  let entry;
  const discard = () => {
    const stale = entry;
    entry = null;
    if (stale) {
      clearTimeout(stale.timer);
      stale.controller.abort();
    }
  };
  function start() {
    if (entry) return;
    const controller = new AbortController();
    const candidate = { controller, until: now() + ttl };
    entry = candidate;
    candidate.timer = setTimeout(discard, ttl);
    candidate.task = fetcher(url, undefined, {
      signal: controller.signal,
      priority: "high",
      // Always revalidate with Pages, even within its HTTP cache lifetime.
      cache: "no-cache",
    }).catch(() => null);
  }
  async function take() {
    if (entry && now() >= entry.until) discard();
    const candidate = entry;
    if (candidate) {
      try {
        const data = await candidate.task;
        if (data) return data;
        if (candidate.controller.signal.aborted) throw new Error("初回読み込みを中止しました。");
      } finally {
        if (entry === candidate) entry = null;
        clearTimeout(candidate.timer);
      }
    }
    return fetcher();
  }
  return { start, take, discard };
}

const compressed = typeof document !== "undefined" &&
  typeof DecompressionStream === "function" &&
  document.querySelector('meta[name="anki-atlas-startup"]')?.content === "gzip";
export const initialSnapshot = snapshotPrefetch(
  fetchPackage, Date.now, compressed ? "./snapshot-startup.enc.json" : undefined,
);

// This entry point can run while the rest of the app's modules are loading.
if (
  typeof document !== "undefined" &&
  new URLSearchParams(location.search).get("demo") !== "1" &&
  document.querySelector('meta[name="anki-atlas-setup"]')?.content !== "pending"
) initialSnapshot.start();
