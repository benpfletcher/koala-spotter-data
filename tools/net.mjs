// One download helper for every source the snapshot reads (NSW BioNet, GBIF, ALA/WildNet, QLD open data).
// Healthy servers cost nothing extra: the first try is a plain fetch. Temporary failures — dropped
// connections, timeouts, rate limits, 5xx, ArcGIS "error" bodies, truncated JSON — are retried with
// growing, jittered waits (1 s doubling to 60 s, honouring Retry-After) until the time budget runs out,
// so an upstream outage of several minutes no longer fails the nightly build. Permanent errors
// (400, 401, 404, …) fail immediately.
const RETRY_STATUS = new Set([408, 425, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524]);
const sleep = ms => new Promise(r => setTimeout(r, ms));

class Permanent extends Error {}

function retryAfterMs(r) {
  const v = r.headers.get('retry-after'); if (!v) return 0;
  const s = Number(v); if (Number.isFinite(s)) return s * 1000;
  const d = Date.parse(v); return Number.isFinite(d) ? Math.max(0, d - Date.now()) : 0;
}

export async function fetchJSON(url, {
  headers,
  timeoutMs = 60000,          // one attempt
  budgetMs = 15 * 60000,      // all attempts together
  maxWaitMs = 60000,
  retryStatus = [],           // extra statuses this source uses for rate limiting (ALA sends 403)
  label = new URL(url).host,
} = {}) {
  const retryable = new Set([...RETRY_STATUS, ...retryStatus]);
  const start = Date.now();
  for (let attempt = 1; ; attempt++) {
    let hint = 0;
    try {
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
      if (!r.ok) {
        hint = retryAfterMs(r);
        const err = new Error(`HTTP ${r.status}`);
        if (!retryable.has(r.status)) throw Object.assign(new Permanent(err.message), { status: r.status });
        throw err;
      }
      const j = await r.json();                                  // a cut-off body throws here and is retried
      if (j && j.error) throw new Error('server error: ' + (j.error.message || JSON.stringify(j.error)));   // ArcGIS reports outages as 200 + error
      if (attempt > 1) console.log(`  [net] ${label}: recovered on attempt ${attempt} after ${((Date.now() - start) / 1000) | 0}s`);
      return j;
    } catch (e) {
      if (e instanceof Permanent) throw new Error(`${e.message} (not retryable): ${url}`);
      const wait = Math.min(maxWaitMs, Math.max(hint, 1000 * 2 ** (attempt - 1))) * (0.75 + Math.random() * 0.5);
      const spent = Date.now() - start;
      if (spent + wait > budgetMs) throw new Error(`${e.message} — gave up after ${attempt} attempts over ${(spent / 1000) | 0}s: ${url}`, { cause: e });
      console.log(`  [net] ${label}: ${e.name === 'TimeoutError' ? 'timeout' : e.message} (attempt ${attempt}); retrying in ${(wait / 1000).toFixed(1)}s`);
      await sleep(wait);
    }
  }
}
