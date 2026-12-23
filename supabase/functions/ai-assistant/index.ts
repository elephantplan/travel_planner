// Supabase Edge Function: ai-assistant
// Proxies Gemini + Google Places calls so the browser never sees the API keys.
// Actions: 'status' | 'weather' | 'foliage' | 'suggest' | 'ask' | 'place-photo' | 'place-search' | 'place-rating' | 'place-hours' | 'transit' | 'board-ai' | 'day-plan' | 'make-section'
// Secrets (Dashboard → Project Settings → Edge Functions → Secrets):
//   GEMINI_API_KEY, GEMINI_API_KEY_2, GEMINI_API_KEY_3, ... (scanned until one is unset)
//   GOOGLE_PLACES_API_KEY
//   GEMINI_TEXT_MODEL  — optional, defaults to "gemini-3.5-flash" if unset
//
// Destination is never hardcoded here — every request carries its own
// destinationLocal/lat/lng/dateStart/dateEnd (see callAi() in trip.html,
// which reads them off snap.meta), so this function has no idea which trip
// it's serving and can be reused for a different one without a code change.

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const PHOTO_CACHE_MAX_AGE_DAYS = 90;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

async function fetchOpenMeteo(lat: number, lng: number, dateStart: string, dateEnd: string) {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}` +
    `&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weathercode` +
    `&timezone=auto&start_date=${dateStart}&end_date=${dateEnd}`;
  const res = await fetch(url);
  if (!res.ok) return null;
  const data = await res.json();
  return Array.isArray(data?.daily?.time) && data.daily.time.length ? data.daily : null;
}

// In Japan the official forecast is the Japan Meteorological Agency's own
// (what tenki.jp and the TV forecasts build on). It is published as open
// JSON per forecast office, covers today and the next 6 days, and says how
// sure it is (A/B/C). Days it does not reach yet stay on Open-Meteo.
// Each office's main city, so a trip goes to the nearest one.
const JMA_OFFICES: [string, number, number][] = [
  ["011000", 45.41, 141.67], ["012000", 43.77, 142.37], ["013000", 44.02, 144.27], ["014030", 42.92, 143.2],
  ["014100", 42.98, 144.38], ["015000", 42.32, 140.97], ["016000", 43.06, 141.35], ["017000", 41.77, 140.73],
  ["020000", 40.82, 140.74], ["030000", 39.7, 141.15], ["040000", 38.27, 140.87], ["050000", 39.72, 140.1],
  ["060000", 38.24, 140.36], ["070000", 37.75, 140.47], ["080000", 36.34, 140.45], ["090000", 36.57, 139.88],
  ["100000", 36.39, 139.06], ["110000", 35.86, 139.65], ["120000", 35.61, 140.12], ["130000", 35.69, 139.69],
  ["140000", 35.45, 139.64], ["150000", 37.9, 139.02], ["160000", 36.7, 137.21], ["170000", 36.59, 136.63],
  ["180000", 36.07, 136.22], ["190000", 35.66, 138.57], ["200000", 36.65, 138.18], ["210000", 35.39, 136.72],
  ["220000", 34.98, 138.38], ["230000", 35.18, 136.91], ["240000", 34.73, 136.51], ["250000", 35.0, 135.87],
  ["260000", 35.02, 135.76], ["270000", 34.69, 135.52], ["280000", 34.69, 135.18], ["290000", 34.69, 135.83],
  ["300000", 34.23, 135.17], ["310000", 35.5, 134.24], ["320000", 35.47, 133.05], ["330000", 34.66, 133.93],
  ["340000", 34.4, 132.46], ["350000", 34.19, 131.47], ["360000", 34.07, 134.56], ["370000", 34.34, 134.04],
  ["380000", 33.84, 132.77], ["390000", 33.56, 133.53], ["400000", 33.61, 130.42], ["410000", 33.25, 130.3],
  ["420000", 32.74, 129.87], ["430000", 32.79, 130.74], ["440000", 33.24, 131.61], ["450000", 31.91, 131.42],
  ["460100", 31.56, 130.56], ["460040", 28.38, 129.49], ["471000", 26.21, 127.68], ["472000", 25.83, 131.23],
  ["473000", 24.81, 125.28], ["474000", 24.34, 124.16],
];
function jmaOffice(lat: number, lng: number): string | null {
  let best: string | null = null, bestKm = 150;   // further than this: not in Japan
  for (const [code, a, b] of JMA_OFFICES) {
    const km = Math.hypot((lat - a) * 111, (lng - b) * 111 * Math.cos(lat * Math.PI / 180));
    if (km < bestKm) { bestKm = km; best = code; }
  }
  return best;
}
// JMA weather codes: the hundreds say the main sky, the rest what else
function jmaSky(code: string): string {
  const n = Number(code), main = Math.floor(n / 100), rest = n % 100;
  const b = ({ 1: "晴", 2: "多雲", 3: "雨", 4: "雪" } as Record<number, string>)[main] || "";
  if (!b || !rest) return b;
  if (rest === 1) return main === 1 ? "晴間多雲" : main === 2 ? "多雲間中天晴" : b + "間中停";
  if (rest <= 9) return main >= 3 ? b + "間中停" : b + (rest === 4 || rest === 5 ? "間中有雪" : "間中有雨");
  if (rest <= 19) {
    const then = rest <= 11 ? (main === 1 ? "多雲" : "晴") : rest >= 15 && rest <= 17 ? "落雪" : main === 3 ? "多雲" : "落雨";
    return b + "後轉" + then;
  }
  return b + (main >= 3 ? "" : "後有雨");
}
const RELIABLE: Record<string, string> = { A: "高", B: "中", C: "低" };
async function fetchJma(lat: number, lng: number) {
  const office = jmaOffice(lat, lng);
  if (!office) return null;
  try {
    const res = await fetch(`https://www.jma.go.jp/bosai/forecast/data/forecast/${office}.json`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const data = await res.json();
    const out: Record<string, { hi?: number; lo?: number; pop?: number; sky?: string; rel?: string }> = {};
    const day = (t: string) => String(t).slice(0, 10);
    const put = (t: string, k: string, v: unknown) => { if (v === "" || v == null) return; (out[day(t)] ||= {} as any)[k] = v; };
    // the week ahead: sky, chance of rain, how sure, low and high
    const week = data?.[1]?.timeSeries || [];
    const sky = week[0]?.areas?.[0], temp = week[1]?.areas?.[0];
    (week[0]?.timeDefines || []).forEach((t: string, i: number) => {
      if (sky?.weatherCodes?.[i]) put(t, "sky", jmaSky(sky.weatherCodes[i]));
      if (sky?.pops?.[i] !== "" && sky?.pops?.[i] != null) put(t, "pop", Number(sky.pops[i]));
      if (sky?.reliabilities?.[i]) put(t, "rel", RELIABLE[sky.reliabilities[i]] || "");
    });
    (week[1]?.timeDefines || []).forEach((t: string, i: number) => {
      if (temp?.tempsMax?.[i]) put(t, "hi", Number(temp.tempsMax[i]));
      if (temp?.tempsMin?.[i]) put(t, "lo", Number(temp.tempsMin[i]));
    });
    // today and tomorrow come from the detailed forecast, which fills the
    // week's blanks: the sky, the highest 6-hourly chance of rain, and the
    // morning low / daytime high for the main city
    const near = data?.[0]?.timeSeries || [];
    const nSky = near[0]?.areas?.[0];
    (near[0]?.timeDefines || []).forEach((t: string, i: number) => {
      if (nSky?.weatherCodes?.[i] && !out[day(t)]?.sky) put(t, "sky", jmaSky(nSky.weatherCodes[i]));
    });
    const popMax: Record<string, number> = {};
    (near[1]?.timeDefines || []).forEach((t: string, i: number) => {
      const v = near[1]?.areas?.[0]?.pops?.[i];
      if (v !== "" && v != null) popMax[day(t)] = Math.max(popMax[day(t)] ?? 0, Number(v));
    });
    for (const [d, v] of Object.entries(popMax)) if (out[d]?.pop == null) put(d, "pop", v);
    const nT = near[2]?.areas?.[0];
    const byDay: Record<string, number[]> = {};
    (near[2]?.timeDefines || []).forEach((t: string, i: number) => {
      const v = nT?.temps?.[i];
      if (v !== "" && v != null) (byDay[day(t)] ||= []).push(Number(v));
    });
    for (const [d, vs] of Object.entries(byDay)) if (vs.length >= 2 && Math.min(...vs) < Math.max(...vs) && out[d]?.hi == null) { put(d, "lo", Math.min(...vs)); put(d, "hi", Math.max(...vs)); }
    return { office, at: String(data?.[0]?.reportDatetime || ""), days: out };
  } catch { return null; }
}

// Open-Meteo for every day it has; the JMA's own numbers wherever it has
// them, marked so the table can say which is which.
async function fetchWeather(lat: number, lng: number, dateStart: string, dateEnd: string) {
  const [om, jma] = await Promise.all([fetchOpenMeteo(lat, lng, dateStart, dateEnd), fetchJma(lat, lng)]);
  const dates: string[] = [];
  for (let d = new Date(dateStart + "T00:00:00Z"); d <= new Date(dateEnd + "T00:00:00Z") && dates.length < 40; d.setUTCDate(d.getUTCDate() + 1))
    dates.push(d.toISOString().slice(0, 10));
  const daily: any = { time: [], temperature_2m_max: [], temperature_2m_min: [], precipitation_probability_max: [], source: [], sky: [], reliability: [] };
  for (const d of dates) {
    const k = om ? om.time.indexOf(d) : -1, j = jma?.days?.[d];
    const useJ = !!(j && j.hi != null && j.lo != null);
    if (!useJ && k < 0) continue;
    daily.time.push(d);
    daily.temperature_2m_max.push(useJ ? j!.hi : om.temperature_2m_max[k]);
    daily.temperature_2m_min.push(useJ ? j!.lo : om.temperature_2m_min[k]);
    daily.precipitation_probability_max.push(useJ && j!.pop != null ? j!.pop : k >= 0 ? om.precipitation_probability_max[k] : null);
    daily.source.push(useJ ? "jma" : "open-meteo");
    daily.sky.push(useJ ? (j!.sky || "") : "");
    daily.reliability.push(useJ ? (j!.rel || "") : "");
  }
  const inForecastRange = daily.time.length > 0;
  return { inForecastRange, daily: inForecastRange ? daily : null, jma: jma ? { office: jma.office, at: jma.at } : null };
}

// Free-tier quota is per-key, so extra Gemini keys let a run keep going once
// one is exhausted rather than surfacing 429 straight away. Only worth trying
// the next key on an actual quota/rate error — a bad prompt or a
// malformed-JSON ask fails identically on every key, so those throw
// immediately instead of burning through all of them.
// Scans GEMINI_API_KEY, then _2, _3, _4... stopping at the first unset
// suffix, so adding a new key as a Supabase secret is enough on its own —
// no code change or redeploy needed to pick it up.
function getGeminiKeys(): string[] {
  const keys: string[] = [];
  const first = (Deno.env.get("GEMINI_API_KEY") || "").trim();
  if (first) keys.push(first);
  for (let i = 2; i <= 50; i++) {
    const v = (Deno.env.get(`GEMINI_API_KEY_${i}`) || "").trim();
    if (!v) break;
    keys.push(v);
  }
  return keys;
}
// Covers both "this key is out of quota" (429) and "this model is
// momentarily overloaded" (503 UNAVAILABLE / "high demand") — in both cases
// the same request on a different key is worth trying rather than giving up,
// since Google load-balances independently per key/project.
function isRetryableError(e: unknown): boolean {
  const msg = String(e);
  return msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED") || /quota/i.test(msg) ||
    msg.includes("503") || msg.includes("UNAVAILABLE") || /high demand|overloaded/i.test(msg);
}

// Model names are Supabase secrets (not hardcoded) so a stuck/renamed/quota'd
// model can be swapped from the Dashboard alone, no redeploy needed. Defaults
// match what shipped originally.
// Cost: almost everything (questions, briefs, the secretary, the trip
// review) runs on Flash, which is several times cheaper and faster. Only
// planning days (day-plan) uses the top model, where the thinking pays off.
const TEXT_MODEL_PICK = "gemini-3.8-flash";
const PLAN_MODEL = "gemini-4-hydrogen";
function getTextModel(): string {
  return TEXT_MODEL_PICK || (Deno.env.get("GEMINI_TEXT_MODEL") || "").trim() || "gemini-3.5-flash";
}

// NOTE: deliberately no maxOutputTokens. Setting one caps the model BELOW its
// own default, and since this model's thinking tokens are billed against the
// same budget, an explicit cap is what pushed the long board-ai answer into
// finishReason=MAX_TOKENS. Let the model use its full default budget; the
// prompts are instead written to ask for less.
// When the main model is overloaded on every key (503 "high demand"), the
// same prompt goes to this one instead of failing — a whole new trip used to
// come back with empty days whenever Google was busy.
function getFallbackModel(): string {
  const m = (Deno.env.get("GEMINI_FALLBACK_MODEL") || "").trim() || "gemini-3.5-flash";
  return m === getTextModel() ? "" : m;
}
const isOverloaded = (e: unknown) => /\b503\b|UNAVAILABLE|high demand|overloaded/i.test(String(e));

type GemOpts = { json?: boolean; label?: string; model?: string; timeoutMs?: number; deadline?: number; fast?: boolean; search?: boolean;
  sources?: { title: string; uri: string }[] };
// When the main model is busy, these are tried in turn (each once per key
// while time allows). Google's busy spells hit one model at a time more
// often than all of them, and the lite model is the least asked-for.
function fallbackModels(): string[] {
  const env = (Deno.env.get("GEMINI_FALLBACK_MODEL") || "").trim();
  const list = [env, "gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash", "gemini-flash-lite-latest"].filter(Boolean);
  return [...new Set(list)].filter(m => m !== getTextModel());
}
async function callGeminiOnce(apiKey: string, prompt: string, opts?: GemOpts): Promise<string> {
  const model = opts?.model || getTextModel();
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
  const generationConfig: Record<string, unknown> = {};
  if (opts?.json) generationConfig.responseMimeType = "application/json";
  // a chat answer doesn't need long thinking, and long thinking is most of
  // the wait (15-50s per answer before this)
  if (opts?.fast) generationConfig.thinkingConfig = { thinkingLevel: "low" };
  // A busy model can sit on a request for most of a minute before saying
  // 503. With a time limit, a slow try ends early and counts as "busy", so
  // the next key or the fallback model still gets its turn in time.
  let ms = opts?.timeoutMs || 0;
  if (opts?.deadline) ms = Math.min(ms || Infinity, opts.deadline - Date.now());
  if (opts?.deadline && ms < 3000) throw new Error(`Gemini error 503 (model=${model}): TIMEOUT no time left`);
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        // Google search grounding: for what is true today (leaves, events)
        ...(opts?.search ? { tools: [{ google_search: {} }] } : {}),
        ...(Object.keys(generationConfig).length ? { generationConfig } : {}),
      }),
      ...(ms && isFinite(ms) ? { signal: AbortSignal.timeout(ms) } : {}),
    });
  } catch (e) {
    if (e instanceof DOMException && (e.name === "TimeoutError" || e.name === "AbortError")) {
      console.error(`Gemini text call slow (model=${model}, ${opts?.label || "key ?"}): no answer in ${Math.round(ms / 1000)}s`);
      throw new Error(`Gemini error 503 (model=${model}): TIMEOUT after ${Math.round(ms / 1000)}s`);
    }
    throw e;
  }
  if (!res.ok) {
    const errText = await res.text();
    // Logged raw (not just the friendly-message version) so a real quota-vs-
    // rate-limit-vs-bad-model-name mixup shows up verbatim in get_logs instead
    // of being guessed at after the fact. The model name and raw body also
    // ride along INSIDE the thrown message (not just console.error) — the
    // request-level logs available via the dashboard/MCP tools only show
    // status codes, never stdout, so friendlyGeminiError() below needs the
    // model+quotaId in the error itself to ever surface them to the user.
    // a model that doesn't take the thinking setting: ask again without it
    if (opts?.fast && res.status === 400 && /thinking/i.test(errText)) return callGeminiOnce(apiKey, prompt, { ...opts, fast: false });
    console.error(`Gemini text call failed (model=${model}, ${opts?.label || "key ?"}): ${res.status} ${errText.slice(0, 500)}`);
    throw new Error(`Gemini error ${res.status} (model=${model}): ${errText.slice(0, 300)}`);
  }
  const data = await res.json();
  // A long structured ask (e.g. a dozen detailed candidates) can hit the output
  // token cap mid-JSON — the response is then guaranteed to fail JSON.parse.
  // Flagging this here lets callers give "the answer was too long, try again"
  // instead of silently showing a JSON.parse failure to the user.
  if (data?.candidates?.[0]?.finishReason === "MAX_TOKENS") {
    throw new Error("TRUNCATED: Gemini 回覆俾輸出上限截斷咗");
  }
  const text = data?.candidates?.[0]?.content?.parts?.map((p: any) => p.text).join("") ?? "";
  // where a searched answer came from, for the links under it
  // (looked for anywhere in the grounding data: its shape has moved
  // between API versions)
  if (opts?.sources) {
    const cand = data?.candidates?.[0] || {};
    const walk = (v: any, depth: number) => {
      if (!v || typeof v !== "object" || depth > 6) return;
      if (Array.isArray(v)) { v.forEach((x) => walk(x, depth + 1)); return; }
      const uri = v.uri || v.url;
      if (typeof uri === "string" && /^https?:\/\//.test(uri)) opts.sources!.push({ title: String(v.title || v.domain || "").slice(0, 80), uri });
      for (const [k, x] of Object.entries(v)) if (k !== "content" && x && typeof x === "object") walk(x, depth + 1);
    };
    walk(cand.groundingMetadata || cand.citationMetadata || data?.groundingMetadata, 0);
  }
  return text || "（AI冇回覆內容）";
}
const keyBusyUntil = new Map<number, number>();
// The family's first key (GEMINI_API_KEY) is free, the second (_2) is paid.
// The free one goes first to save money, but on a short leash: a free key
// that is busy only gets a few seconds before the paid one takes over (it
// used to eat the whole wait), and once its daily quota is spent it is left
// alone until Google resets it (midnight in California, 08:00 UTC).
const PAID_KEY_INDEX = 1;
const FREE_TRY_MS = 12000, FREE_SEARCH_TRY_MS = 18000;
const keyRank = (i: number) => (keyBusyUntil.get(i) || 0) + (i === PAID_KEY_INDEX ? 1 : 0);
function nextQuotaReset(): number {
  const d = new Date(); d.setUTCHours(8, 0, 0, 0);
  if (d.getTime() <= Date.now()) d.setUTCDate(d.getUTCDate() + 1);
  return d.getTime();
}
// a key whose prepaid credit has run out (402) stays out of the way for an
// hour, so every question doesn't wait on it again
const keyDeadUntil = new Map<number, number>();
const keyDead = (i: number) => (keyDeadUntil.get(i) || 0) > Date.now();
// remembered across cold starts in place_cache, read once per instance
let keyDeadLoaded: Promise<void> | null = null;
const loadKeyDead = () => keyDeadLoaded ||= cacheGet("gemini-key-dead", 1).then((d: any) => {
  for (const [i, until] of Object.entries(d || {})) if (Number(until) > Date.now()) keyDeadUntil.set(Number(i), Number(until));
}).catch(() => {});
const markBusy = (i: number, err: string) => {
  if (/\b402\b|prepayment credits/i.test(err)){
    keyDeadUntil.set(i, Date.now() + 3600 * 1000);
    cachePut("gemini-key-dead", Object.fromEntries(keyDeadUntil));
  }
  keyBusyUntil.set(i, /\b429\b|quota|RESOURCE_EXHAUSTED/i.test(err) && i !== PAID_KEY_INDEX ? nextQuotaReset() : Date.now() + 10 * 60 * 1000);
};
// One answer, within a time budget: the main model on each key (another key
// helps when one key's quota is used up), and when the model itself is busy,
// the fallback models in turn. Every try is cut off at timeoutMs and none
// starts once the budget is spent, so a busy Google can't eat the wait that
// the app on the phone gives up after.
async function callGemini(apiKeys: string[], prompt: string,
  opts?: { json?: boolean; timeoutMs?: number; budgetMs?: number; fast?: boolean; search?: boolean; models?: string[]; sources?: { title: string; uri: string }[] }): Promise<string> {
  let firstErr: unknown = null, lastErr: unknown = new Error("Gemini key 未設定");
  const o: GemOpts = { json: opts?.json, fast: opts?.fast, search: opts?.search, sources: opts?.sources, timeoutMs: opts?.timeoutMs ?? 45000,
    deadline: Date.now() + (opts?.budgetMs ?? 55000) };
  const models = opts?.models?.length ? opts.models : [getTextModel(), ...fallbackModels()];
  // A key that was just busy or out of quota goes to the back of the line
  // for a while: "high demand" turned out to be per key (one key timing out
  // while the other answered every model in seconds), so the next key is
  // always worth trying, and the good one is tried first next time.
  await loadKeyDead();
  const all = apiKeys.map((k, i) => ({ k, i })).sort((a, b) => keyRank(a.i) - keyRank(b.i));
  // keys with no credit left are skipped (unless that leaves none)
  const order = all.filter(x => !keyDead(x.i)).length ? all.filter(x => !keyDead(x.i)) : all;
  for (const [mi, model] of models.entries()) {
    for (const { k: apiKey, i } of order) {
      if (o.deadline! - Date.now() < 4000) throw firstErr || lastErr;
      // found to have no credit on an earlier model of this same question
      if (keyDead(i) && order.some(x => !keyDead(x.i))) continue;
      try {
        // the free key only gets a short try; the paid one the full time
        // (with no paid key to hand over to, the free one gets the full time)
        const tryMs = i === PAID_KEY_INDEX || order.filter(x => !keyDead(x.i)).length < 2 ? o.timeoutMs : Math.min(o.timeoutMs || Infinity, o.search ? FREE_SEARCH_TRY_MS : FREE_TRY_MS);
        const out = await callGeminiOnce(apiKey, prompt, { ...o, timeoutMs: tryMs, model, label: `${mi ? "fallback " : ""}key ${i + 1}/${apiKeys.length}` });
        keyBusyUntil.delete(i);
        return out;
      } catch (e) {
        lastErr = e; if (!firstErr) firstErr = e;
        if (!isRetryableError(e)) {
          // a fallback that doesn't exist or can't do this: try the next one
          if (mi > 0) break;
          throw e;
        }
        markBusy(i, String(e));
      }
    }
  }
  // when every key is spent, the paid key's empty balance is the thing the
  // owner can actually fix, so say that rather than the free key's quota
  if (/\b402\b|prepayment credits/i.test(String(lastErr))) throw lastErr;
  throw firstErr || lastErr;
}

function friendlyGeminiError(e: unknown): string {
  const msg = String(e);
  // Pulled straight out of the thrown message so the user can see EXACTLY
  // which model and which Google quota metric tripped, right in the app —
  // the request logs (dashboard or MCP get_logs) only ever show a status
  // code, never this raw body, so without this the only way to see it was
  // asking someone to go dig through console.error output nobody can reach.
  const modelMatch = msg.match(/\(model=([^)]+)\)/);
  const modelNote = modelMatch ? `（用緊嘅model：${modelMatch[1]}）` : "";
  const quotaIdMatch = msg.match(/"quotaId"\s*:\s*"([^"]+)"/);
  const quotaValueMatch = msg.match(/"quotaValue"\s*:\s*"?(\d+)"?/);
  const quotaNote = quotaIdMatch
    ? `（Google話撞到嘅限制：${quotaIdMatch[1]}${quotaValueMatch ? `，上限${quotaValueMatch[1]}` : ""}）`
    : "";
  if (/\b402\b|prepayment credits/i.test(msg)) {
    return `💳 付費 Gemini key 嘅預付額度用晒，免費額度今日亦用完。去 Google AI Studio（aistudio.google.com）> Billing 增值，或者等免費額度重置（香港時間下午 4 點）再試。${modelNote}`;
  }
  if (msg.includes("429")) {
    // Google's 429 body names which limit tripped via quotaId — PerMinute is a
    // short-lived rate limit (call again in under a minute), not the daily/
    // monthly quota the "quota exceeded" wording implies. Conflating the two
    // is what made a real per-minute rate limit look like exhausted quota.
    if (/PerMinute/i.test(msg)) {
      return `⏳ Gemini 呢分鐘內叫得太密（per-minute rate limit），唔係日/月quota用晒——通常等返半分鐘到一分鐘再試就得。如果成日撞到，可能係呢個model嘅免費 rate limit 本身好低。${modelNote}${quotaNote}`;
    }
    // A model can have its OWN daily/monthly cap completely separate from
    // the rest of the project's quota (image models especially — often a
    // much smaller free-tier allowance than the text model) — "整體quota未爆"
    // 唔代表呢個specific model／metric都未爆，所以quotaId最緊要，一定要俾用戶睇到。
    return `⏳ Gemini 免費額度暫時用晒（quota exceeded），一般幾分鐘至一日內會重置，請等陣再試。如果經常撞到，可能要去 Google AI Studio 檢查你個key嘅rate limit（ai.dev/rate-limit）。${modelNote}${quotaNote}`;
  }
  if (msg.includes("503") || msg.includes("UNAVAILABLE") || /high demand|overloaded/i.test(msg)) {
    return `🌊 Gemini 依個 model 依家好多人用緊（high demand），唔係你個key有問題，已經自動試埋其他key。請等一陣（通常幾分鐘內）再試多次。${modelNote}`;
  }
  if (msg.includes("TRUNCATED")) {
    return "✂️ AI 今次答案太長俾截斷咗，未夠格式完整。請再撳一次試多次（通常第二次就得）。";
  }
  return `🔧 AI暫時無法回覆：${msg.slice(0, 200)}`;
}

// Strip markdown fences, then also try the substring between the first "{"
// and the last "}" — Gemini occasionally wraps valid JSON in a stray leading
// or trailing sentence even when told not to. Returns null (never throws) so
// callers can fall back to a clean error instead of showing broken JSON.
function parseAiJson(aiText: string): any {
  const cleaned = aiText.replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/```\s*$/i, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch { /* fall through to the braces-substring attempt below */ }
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(cleaned.slice(start, end + 1));
    } catch { /* genuinely malformed/truncated — give up */ }
  }
  return null;
}

// The trip's background facts (who's going, dates, constraints like "有人唔
// 行得樓梯", the theme). Every prompt starts with this, so it used to be the one
// thing you could not change without redeploying the function. It now comes
// from the page — editable by the family — and falls back to the original text
// so an older client, or a snapshot saved before the field existed, still works.
const DEFAULT_BRIEF =
  "你係一個廣東話（香港口語）旅遊助理，幫緊人哋計劃一次旅行。";
function briefOf(body: any): string {
  const b = (body?.brief ?? "").toString().trim().slice(0, 800);
  return b || DEFAULT_BRIEF;
}

const NOT_CONFIGURED_MSG =
  "🔧 AI功能未啟用：仲未設定 GEMINI_API_KEY。呢個功能需要喺 Supabase Edge Function 嘅 secret 度加返個Gemini API Key先可以用（Dashboard → Project Settings → Edge Functions → Secrets）。";
const PHOTO_NOT_CONFIGURED_MSG =
  "📷 相片功能未啟用：仲未設定 GOOGLE_PLACES_API_KEY。加返做Edge Function嘅secret先可以搵真實地點相片。";

// ---------- Supabase REST helpers (service role, server-side only) ----------
function sbAdminHeaders() {
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  return { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
}
async function getCachedPhotos(query: string) {
  const url = Deno.env.get("SUPABASE_URL");
  const res = await fetch(`${url}/rest/v1/place_photo_cache?query=eq.${encodeURIComponent(query)}&select=photos,fetched_at`, {
    headers: sbAdminHeaders(),
  });
  if (!res.ok) return null;
  const rows = await res.json();
  const row = rows[0];
  if (!row) return null;
  const ageDays = (Date.now() - new Date(row.fetched_at).getTime()) / 86400000;
  if (ageDays > PHOTO_CACHE_MAX_AGE_DAYS) return null;
  return row.photos;
}
async function saveCachedPhotos(query: string, photos: string[]) {
  const url = Deno.env.get("SUPABASE_URL");
  await fetch(`${url}/rest/v1/place_photo_cache?on_conflict=query`, {
    method: "POST",
    headers: { ...sbAdminHeaders(), Prefer: "resolution=merge-duplicates" },
    body: JSON.stringify({ query, photos, fetched_at: new Date().toISOString() }),
  });
}

// ---------- Google Places API (New) ----------
// The same block is pasted into each edge function that asks Google about
// places (trip-import, ai-assistant, place-photo-store, place-local-name), so
// each can be deployed on its own; change it here and copy it across.
//
// Answers come back in the shape the old (legacy) Places API used —
// place_id, name, geometry.location, rating, user_ratings_total — so the
// code that reads them did not have to change. Every request names exactly
// the fields it needs (X-Goog-FieldMask): Google bills by the dearest field
// asked for, so a list never asks for reviews or photos.
const PLACES = "https://places.googleapis.com/v1";
const G_OK = new Set(["OK", "ZERO_RESULTS"]);
const PRICE: Record<string, number> = { PRICE_LEVEL_FREE: 0, PRICE_LEVEL_INEXPENSIVE: 1, PRICE_LEVEL_MODERATE: 2,
  PRICE_LEVEL_EXPENSIVE: 3, PRICE_LEVEL_VERY_EXPENSIVE: 4 };
const PRICE_NAME = ["PRICE_LEVEL_FREE", "PRICE_LEVEL_INEXPENSIVE", "PRICE_LEVEL_MODERATE", "PRICE_LEVEL_EXPENSIVE", "PRICE_LEVEL_VERY_EXPENSIVE"];
// a list: who, where, what kind, open or shut for good, and how well rated
const LIST_FIELDS = "places.id,places.displayName,places.formattedAddress,places.location,places.types,places.businessStatus,places.rating,places.userRatingCount,places.priceLevel";
function gLegacy(p: any): any {
  if (!p) return null;
  return { place_id: p.id || "", name: p.displayName?.text || "", formatted_address: p.formattedAddress || "",
    vicinity: p.formattedAddress || "",
    geometry: p.location ? { location: { lat: p.location.latitude, lng: p.location.longitude } } : undefined,
    rating: typeof p.rating === "number" ? p.rating : undefined,
    user_ratings_total: typeof p.userRatingCount === "number" ? p.userRatingCount : undefined,
    types: Array.isArray(p.types) ? p.types : [], business_status: p.businessStatus || undefined,
    price_level: p.priceLevel in PRICE ? PRICE[p.priceLevel] : undefined };
}
// one request; a busy answer (429/5xx) is tried twice more. Refusals come
// back as { status, error_message } with the old API's status words.
async function gNew(path: string, mask: string, body?: unknown, lang = ""): Promise<any> {
  const key = (Deno.env.get("GOOGLE_PLACES_API_KEY") || "").trim();
  if (!key) return { status: "REQUEST_DENIED", error_message: "GOOGLE_PLACES_API_KEY not set" };
  const url = `${PLACES}/${path}${!body && lang ? (path.includes("?") ? "&" : "?") + "languageCode=" + encodeURIComponent(lang) : ""}`;
  for (let k = 0; k < 3; k++) {
    let res: Response | null = null, j: any = null;
    try {
      res = await fetch(url, { method: body ? "POST" : "GET",
        headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": mask },
        ...(body ? { body: JSON.stringify(body) } : {}) });
      j = await res.json().catch(() => ({}));
    } catch (e) { j = { error: { status: "FETCH_FAILED", message: String(e) } }; }
    if (res && res.ok) { gCount(`${gApi(path)}:${gTier(mask)}`); return { status: "OK", data: j }; }
    const code = res?.status || 0, st = String(j?.error?.status || "");
    const busy = code === 429 || code >= 500 || /RESOURCE_EXHAUSTED|UNAVAILABLE|FETCH_FAILED|INTERNAL/.test(st);
    if (!busy || k === 2) {
      const status = code === 429 || /RESOURCE_EXHAUSTED/.test(st) ? "OVER_QUERY_LIMIT"
        : code === 404 || /NOT_FOUND/.test(st) ? "NOT_FOUND"
        : code === 403 || /PERMISSION_DENIED/.test(st) ? "REQUEST_DENIED"
        : code === 400 ? "INVALID_REQUEST" : st || "UNKNOWN_ERROR";
      const msg = String(j?.error?.message || "");
      console.error(`Places (New) ${path.split("?")[0].slice(0, 40)} ${status}: ${msg.slice(0, 200)}`);
      return { status, error_message: msg };
    }
    await new Promise(r => setTimeout(r, 900 * (k + 1)));
  }
  return { status: "UNKNOWN_ERROR", error_message: "" };
}
// One billed Google call, counted by billing tier for the admin page's usage
// view. Fire and forget: the family's answer never waits for the count.
function gCount(sku: string) {
  const url = Deno.env.get("SUPABASE_URL"), k = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !k) return;
  const p = fetch(`${url}/rest/v1/rpc/bump_google_usage`, { method: "POST",
    headers: { apikey: k, Authorization: `Bearer ${k}`, "Content-Type": "application/json" },
    body: JSON.stringify({ p_sku: sku }) }).catch(() => {});
  try { (globalThis as any).EdgeRuntime?.waitUntil?.(p); } catch { /* counted or not, carry on */ }
}
// Google bills a Places request by the dearest field it asks for
function gTier(mask: string): string {
  const f = mask.replace(/places\./g, "");
  if (/reviews|editorialSummary|generativeSummary/.test(f)) return "enterprise_atmosphere";
  if (/rating|userRatingCount|priceLevel|regularOpeningHours|currentOpeningHours|PhoneNumber|websiteUri/.test(f)) return "enterprise";
  if (/displayName|businessStatus|primaryType|googleMapsUri/.test(f)) return "pro";
  if (/^\s*id\s*$/.test(f)) return "ids";
  return "essentials";
}
const gApi = (path: string) => path.startsWith("places:searchText") ? "text_search" : path.startsWith("places:searchNearby") ? "nearby" : "details";
const gRefused = (d: any) => d && d.status && !G_OK.has(d.status)
  ? `Google 地點搜尋冇答（${d.status}${d.error_message ? "：" + String(d.error_message).slice(0, 80) : ""}）` : "";
// words → places; around a point when one is given (a bias, not a fence)
async function gTextSearch(q: string, o: { lat?: number; lng?: number; radius?: number; type?: string; lang?: string;
  max?: number; prices?: number[]; fields?: string } = {}): Promise<any> {
  const body: Record<string, unknown> = { textQuery: q, pageSize: Math.min(20, o.max || 10) };
  if (o.lang) body.languageCode = o.lang;
  if (Number.isFinite(o.lat) && Number.isFinite(o.lng))
    body.locationBias = { circle: { center: { latitude: o.lat, longitude: o.lng }, radius: Math.min(50000, o.radius || 3000) } };
  if (o.type) body.includedType = o.type;
  if (o.prices?.length) body.priceLevels = o.prices.map(p => PRICE_NAME[p]).filter(Boolean);
  const r = await gNew("places:searchText", o.fields || LIST_FIELDS, body);
  if (r.status !== "OK") return { status: r.status, error_message: r.error_message, results: [] };
  const results = (r.data?.places || []).map(gLegacy);
  return { status: results.length ? "OK" : "ZERO_RESULTS", results };
}
// what is around a point, of some kinds, most popular (or nearest) first
async function gNearby(o: { lat: number; lng: number; radius: number; types: string[]; rank?: "POPULARITY" | "DISTANCE";
  lang?: string; max?: number; fields?: string }): Promise<any> {
  const body: Record<string, unknown> = { includedTypes: o.types, maxResultCount: Math.min(20, o.max || 20),
    locationRestriction: { circle: { center: { latitude: o.lat, longitude: o.lng }, radius: Math.min(50000, o.radius) } },
    rankPreference: o.rank || "POPULARITY" };
  if (o.lang) body.languageCode = o.lang;
  const r = await gNew("places:searchNearby", o.fields || LIST_FIELDS, body);
  if (r.status !== "OK") return { status: r.status, error_message: r.error_message, results: [] };
  const results = (r.data?.places || []).map(gLegacy);
  return { status: results.length ? "OK" : "ZERO_RESULTS", results };
}
// one place, only the fields asked for (no "places." prefix here)
async function gDetails(id: string, fields: string, lang = ""): Promise<any> {
  if (!id) return { status: "INVALID_REQUEST", error_message: "no place id" };
  const r = await gNew(`places/${encodeURIComponent(id)}`, fields, undefined, lang);
  return r.status === "OK" ? { status: "OK", result: r.data } : r;
}
// The week's hours as seven lines, 24-hour clock, Monday first:
// 「星期一: 11:00 – 15:00, 17:00 – 22:00」, 「星期二: 休息」, 「…: 24 小時營業」.
function gWeekLines(h: any): string[] | null {
  const P = Array.isArray(h?.periods) ? h.periods : [];
  if (!P.length) return null;
  const NAMES = ["日", "一", "二", "三", "四", "五", "六"];
  if (P.length === 1 && P[0]?.open && !P[0]?.close) return [1, 2, 3, 4, 5, 6, 0].map(d => `星期${NAMES[d]}: 24 小時營業`);
  const pad = (n: unknown) => String(Number(n) || 0).padStart(2, "0");
  const by: string[][] = [[], [], [], [], [], [], []];
  for (const p of P) {
    if (!p?.open || !Number.isFinite(p.open.day)) continue;
    const close = p.close ? `${pad(p.close.hour)}:${pad(p.close.minute)}` : "24:00";
    by[p.open.day].push(`${pad(p.open.hour)}:${pad(p.open.minute)} – ${close}`);
  }
  return [1, 2, 3, 4, 5, 6, 0].map(d => `星期${NAMES[d]}: ${by[d].length ? by[d].join(", ") : "休息"}`);
}
// a photo's address: Google answers with a short-lived image URL
async function gPhotoUri(photoName: string, maxWidth = 800): Promise<string> {
  const key = (Deno.env.get("GOOGLE_PLACES_API_KEY") || "").trim();
  if (!key || !photoName) return "";
  try {
    const j = await (await fetch(`${PLACES}/${photoName}/media?maxWidthPx=${maxWidth}&skipHttpRedirect=true&key=${key}`)).json();
    if (j?.photoUri) gCount("photo");
    return String(j?.photoUri || "");
  } catch { return ""; }
}

// Answers kept per place or per search (place_cache), so the same thing is
// only paid for once — by any trip, any family.
async function cacheGet(key: string, maxDays: number): Promise<any> {
  try {
    const res = await fetch(`${Deno.env.get("SUPABASE_URL")}/rest/v1/place_cache?key=eq.${encodeURIComponent(key)}&select=data,updated_at`, { headers: sbAdminHeaders() });
    if (!res.ok) return null;
    const row = (await res.json())[0];
    if (!row || (Date.now() - new Date(row.updated_at).getTime()) / 86400000 > maxDays) return null;
    return row.data;
  } catch { return null; }
}
async function cachePut(key: string, data: unknown) {
  try {
    await fetch(`${Deno.env.get("SUPABASE_URL")}/rest/v1/place_cache?on_conflict=key`, {
      method: "POST", headers: { ...sbAdminHeaders(), Prefer: "resolution=merge-duplicates" },
      body: JSON.stringify({ key, data, updated_at: new Date().toISOString() }) });
  } catch { /* the answer is still returned */ }
}

async function fetchPhotosForPlaceId(placeId: string, _apiKey: string): Promise<string[]> {
  const d = await gDetails(placeId, "photos");
  const names: string[] = (d.result?.photos ?? []).slice(0, 3).map((p: any) => p.name).filter(Boolean);
  return (await Promise.all(names.map(n => gPhotoUri(n, 640)))).filter(Boolean);
}

// The destination's local-language name (e.g. "서울", "東京"), appended to a
// search term to disambiguate it — "Artist Bakery" alone can match anywhere
// in the world, "Artist Bakery 서울" narrows Google to the right city. Comes
// from snap.meta.destinationLocal (see callAi() in trip.html) instead of a
// hardcoded literal, so reusing this function for a different trip's
// destination needs no code change — an empty hint just skips the append.
function withHint(query: string, locationHint?: string): string {
  const hint = (locationHint ?? "").trim();
  return hint ? `${query} ${hint}` : query;
}

async function searchPlacePhotos(query: string, apiKey: string, locationHint?: string): Promise<string[]> {
  const placeId = (await gTextSearch(withHint(query, locationHint), { fields: "places.id", max: 1 })).results?.[0]?.place_id;
  if (!placeId) return [];
  return fetchPhotosForPlaceId(placeId, apiKey);
}

async function searchPlaces(query: string, _apiKey: string, locationHint?: string) {
  const q = withHint(query, locationHint);
  // the same name asked again (the AI's check, then the app's) is free
  const hit = await cacheGet("ts:" + q, 30);
  if (hit) return hit;
  const data = await gTextSearch(q, { max: 5 });
  if (gRefused(data)) throw new Error(gRefused(data));
  const out = (data.results ?? []).slice(0, 5).map((r: any) => ({
    placeId: r.place_id,
    name: r.name,
    address: r.formatted_address || "",
    lat: r.geometry?.location?.lat,
    lng: r.geometry?.location?.lng,
    rating: typeof r.rating === "number" ? r.rating : null,
    ratingCount: typeof r.user_ratings_total === "number" ? r.user_ratings_total : null,
    // "OPERATIONAL" | "CLOSED_TEMPORARILY" | "CLOSED_PERMANENTLY" — Gemini's
    // own knowledge of a place can be stale, so this catches a shop that shut.
    businessStatus: r.business_status || null,
  }));
  if (out.length) await cachePut("ts:" + q, out);
  return out;
}

// A "give me 5 more, different from before" request can't just rely on the
// prompt asking nicely — a narrow theme naturally has a small set of famous
// spots, so Gemini tends to reconverge on the same names even when told not
// to. This is the hard guarantee: normalize away spacing/punctuation/case and
// drop anything that matches (or is a substring of) something already saved.
function normPlaceName(s: string): string {
  return String(s || "").toLowerCase().replace(/[\s·・()（）\-–—,.，。]/g, "");
}
function isAlreadyOnList(title: string, kr: string, existingNorm: string[]): boolean {
  const a = normPlaceName(title), b = normPlaceName(kr);
  return existingNorm.some(e => {
    if (!e) return false;
    if (a && (e === a || (e.length >= 3 && a.length >= 3 && (e.includes(a) || a.includes(e))))) return true;
    if (b && (e === b || (e.length >= 3 && b.length >= 3 && (e.includes(b) || b.includes(e))))) return true;
    return false;
  });
}

// Look each AI-proposed name up on Google and keep only what actually exists
// with a real rating attached. This is what separates "high-rated" from
// "the model asserted it is high-rated" — the numbers come from Google, and
// anything Google can't find or hasn't rated simply drops out.
// Run the lookups concurrently. Done one-by-one these were the bulk of a
// 48-60s request (one already 502'd at 63s), which is the whole edge function
// budget spent waiting on independent calls that have no reason to be ordered.
async function verifyPlaces(cands: any[], apiKey: string, limit = 12, locationHint?: string) {
  const picked = cands.slice(0, limit).filter(c => String(c?.kr || c?.title || "").trim());
  const results = await Promise.all(picked.map(async (c) => {
    const q = String(c?.kr || c?.title || "").trim();
    try {
      const hits = await searchPlaces(q, apiKey, locationHint);
      const top = hits[0];
      if (!top || typeof top.rating !== "number" || top.businessStatus === "CLOSED_PERMANENTLY") return null;
      return {
        title: c.title || top.name,
        kr: c.kr || "",
        desc: c.desc || "",
        dayHint: c.dayHint || "",
        dayId: c.dayId ?? null,
        placeId: top.placeId,
        lat: top.lat,
        lng: top.lng,
        rating: top.rating,
        ratingCount: top.ratingCount ?? 0,
        // Google's API gives us none of this — it's always the model's own
        // impression, so it rides along unverified same as the rating is verified
        isFood: !!c.isFood,
        booking: c.booking || "unknown",
        bookingHow: c.bookingHow || "",
        queueNote: c.queueNote || "",
      };
    } catch (_) {
      return null;   // one bad lookup must not sink the whole list
    }
  }));
  return results.filter(Boolean) as any[];
}

// Shared by day-plan and suggest — both hand back a `changes[]` array where
// an "add"/"edit" carries a brand-new (or replacement) stop.title/kr that
// Gemini invented from its own knowledge. A lookup failure or empty query
// must not silently drop an otherwise-good change, so anything inconclusive
// is kept — only a CONFIRMED "CLOSED_PERMANENTLY" from Google gets dropped.
async function dropPermanentlyClosed(changes: any[], apiKey: string | undefined, locationHint?: string) {
  if (!apiKey || !changes.length) return { changes, droppedCount: 0 };
  const results = await Promise.all(changes.map(async (c: any) => {
    const q = String(c?.stop?.kr || c?.stop?.title || "").trim();
    if (!q) return { c, closed: false };
    try {
      const hits = await searchPlaces(q, apiKey, locationHint);
      const top = hits[0];
      return { c, closed: !!(top && top.businessStatus === "CLOSED_PERMANENTLY") };
    } catch (_) {
      return { c, closed: false };
    }
  }));
  return {
    changes: results.filter(r => !r.closed).map(r => r.c),
    droppedCount: results.filter(r => r.closed).length,
  };
}

// Rating for a place we already identified. Place Details is the accurate
// source once a place_id is known; fall back to a text search by name.
async function fetchRating(placeId: string, query: string, apiKey: string, locationHint?: string) {
  if (placeId) {
    const d = await gDetails(placeId, "rating,userRatingCount");
    if (d.status === "OK") {
      return {
        rating: typeof d.result?.rating === "number" ? d.result.rating : null,
        ratingCount: typeof d.result?.userRatingCount === "number" ? d.result.userRatingCount : null,
        placeId,
      };
    }
    if (d.status !== "NOT_FOUND" && d.status !== "INVALID_REQUEST") return { problem: gRefused(d) };
  }
  if (!query) return { rating: null, ratingCount: null, placeId: "" };
  const hits = await searchPlaces(query, apiKey, locationHint);
  const top = hits[0];
  if (!top) return { rating: null, ratingCount: null, placeId: "" };
  return { rating: top.rating, ratingCount: top.ratingCount, placeId: top.placeId };
}

// Opening hours for a place we already have a place_id for. Unlike the
// booking/queue impression the model gives, Google Places actually carries
// this as real structured data — so it rides along with the rating chip as
// something Google-verified, not a guess.
async function fetchOpeningHours(placeId: string, _apiKey: string): Promise<string[] | null> {
  const d = await gDetails(placeId, "regularOpeningHours", "zh-TW");
  return d.status === "OK" ? gWeekLines(d.result?.regularOpeningHours) : null;
}

// Google returns one line per day ("星期一: 上午9:00 – 下午6:00"); most places
// repeat the same hours most days with one or two exceptions, so group
// identical lines together rather than showing all 7 — a stop card has no
// room for a 7-line schedule. If the week is too irregular to summarize
// cleanly, say so plainly rather than guessing at something shorter.
function summarizeHours(weekdayText: string[]): string {
  const parts = weekdayText.map(line => {
    const idx = line.indexOf(":");
    return idx < 0 ? { day: line.trim(), hours: "" } : { day: line.slice(0, idx).trim(), hours: line.slice(idx + 1).trim() };
  });
  const groups = new Map<string, string[]>();
  for (const p of parts) {
    const key = p.hours || "休息";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(p.day);
  }
  if (groups.size === 1) return `${[...groups.keys()][0]}（每日）`;
  if (groups.size > 3) return "每日時間唔同，詳情請睇 Google 地圖";
  return [...groups.entries()].sort((a, b) => b[1].length - a[1].length)
    .map(([hours, days]) => `${days.join("、")}：${hours}`).join("；");
}

// One endpoint of a journey: a Google place id when we have one, otherwise
// coordinates, otherwise the place's name as free text.
function dmRef(p: any, locationHint?: string): string | null {
  if (!p) return null;
  if (p.placeId) return `place_id:${p.placeId}`;
  if (Number.isFinite(p.lat) && Number.isFinite(p.lng)) return `${p.lat},${p.lng}`;
  if (p.text) return withHint(p.text, locationHint);
  return null;
}

function problemHint(status: string, msg?: string): string {
  // the Routes API's words for the same two refusals
  if (status === "PERMISSION_DENIED" || status === "403") status = "REQUEST_DENIED";
  if (status === "RESOURCE_EXHAUSTED" || status === "429") status = "OVER_QUERY_LIMIT";
  const full = `${status}${msg ? ": " + msg : ""}`;
  if (status === "REQUEST_DENIED") {
    return `Google 拒絕咗呢個請求（${full}）。通常係個 API key 冇批准用 Routes API：` +
           `去 Google Cloud Console → APIs & Services → Credentials → 揀返條 key → API restrictions，加埋「Routes API」，` +
           `同埋喺 Enabled APIs 度確認 Routes API 已經開咗。`;
  }
  if (status === "OVER_QUERY_LIMIT") return "Routes API 用量超咗限額，或者未開啟計費。";
  if (status === "ZERO_RESULTS") return "Google 搵唔到呢兩點之間嘅路線（可能太遠或者跨海）。";
  return full;
}

// Station and stop names are asked for in the destination's OWN language,
// because that is what the signage, the announcements and the local map apps
// use. This used to be pinned to Korean for every trip, so a Hong Kong or
// Tokyo itinerary got Korean-language directions. `lang` is derived from the
// trip's own destinationLocal (see langOfHint) and simply omitted when we
// can't tell, which lets Google pick the local default.
function langOfHint(locationHint?: string): string {
  const h = (locationHint ?? "").trim();
  if (!h) return "";
  if (/[가-힯]/.test(h)) return "ko";        // Hangul
  if (/[぀-ヿ]/.test(h)) return "ja";        // Kana
  if (/[一-鿿]/.test(h)) return "zh-TW";     // Han
  return "";
}
// Routes API (the Directions API's successor), put back into the old
// Directions shape (seconds, transit steps) for describeRide.
async function directions(o: string, d: string, mode: string, apiKey: string, lang?: string) {
  const wp = (ref: string) => {
    if (ref.startsWith("place_id:")) return { placeId: ref.slice(9) };
    const m = ref.match(/^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)$/);
    return m ? { location: { latLng: { latitude: Number(m[1]), longitude: Number(m[2]) } } } : { address: ref };
  };
  const travelMode = mode === "walking" ? "WALK" : mode === "driving" ? "DRIVE" : "TRANSIT";
  const body: Record<string, unknown> = { origin: wp(o), destination: wp(d), travelMode };
  if (lang) body.languageCode = lang;
  const res = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", { method: "POST",
    headers: { "Content-Type": "application/json", "X-Goog-Api-Key": apiKey,
      "X-Goog-FieldMask": "routes.duration" + (travelMode === "TRANSIT" ? ",routes.legs.steps.travelMode,routes.legs.steps.transitDetails" : "") },
    body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) return { problem: problemHint(String(data?.error?.status || res.status), data?.error?.message) };
  gCount("routes");
  const r = data?.routes?.[0];
  if (!r) return { problem: problemHint("ZERO_RESULTS") };
  const steps = (r.legs?.[0]?.steps ?? []).map((x: any) => {
    const t = x?.transitDetails;
    if (!t) return { travel_mode: x?.travelMode || "" };
    return { travel_mode: "TRANSIT", transit_details: {
      line: { short_name: t.transitLine?.nameShort || "", name: t.transitLine?.name || "", vehicle: { type: t.transitLine?.vehicle?.type || "" } },
      departure_stop: { name: t.stopDetails?.departureStop?.name || "" }, arrival_stop: { name: t.stopDetails?.arrivalStop?.name || "" },
      num_stops: Number(t.stopCount) || 0 } };
  });
  return { seconds: parseInt(String(r.duration || "0"), 10) || 0, steps };
}

// OPTIONAL regional niceness, not required logic: named rail lines that Google
// returns in Korean, spelled the way a Cantonese reader expects. Anything not
// in here (any other country's lines) falls through to Google's own name, so
// this table never has to grow for a new destination to work.
const KO_LINES: Record<string, string> = {
  "경의중앙선": "京義中央線",
  "수인분당선": "水仁盆唐線",
  "분당선": "盆唐線",
  "신분당선": "新盆唐線",
  "경춘선": "京春線",
  "공항철도": "機場鐵路",
  "우이신설선": "牛耳新設線",
  "서해선": "西海線",
  "신림선": "新林線",
  "김포골드라인": "金浦金線",
};
function lineLabel(line: any): string {
  const t = line?.vehicle?.type;
  const short = (line?.short_name || "").trim();
  const name = (line?.name || "").trim();
  if (t === "SUBWAY" || t === "HEAVY_RAIL" || t === "COMMUTER_TRAIN"){
    for (const pick of [short, name]){
      if (!pick) continue;
      const num = pick.match(/^(\d+)\s*(호선|號線)?$/);   // "3" or "3호선"
      if (num) return `${num[1]}號線`;
      const known = KO_LINES[pick.replace(/\s/g, "")];
      if (known) return known;
    }
    return short || name || "地鐵";
  }
  if (t === "BUS") return short ? `${short}號巴士` : "巴士";
  return short || name || "";
}

// Turn Google's steps into "安國 ─3號線─ 忠武路 ─4號線─ 明洞"
function describeRide(steps: any[]) {
  const rides = steps.filter(s => s.travel_mode === "TRANSIT" && s.transit_details);
  if (!rides.length) return null;
  let chain = "";
  let sawSubway = false;
  rides.forEach((s, i) => {
    const td = s.transit_details;
    if (s.transit_details?.line?.vehicle?.type === "SUBWAY") sawSubway = true;
    const from = td.departure_stop?.name || "";
    const to = td.arrival_stop?.name || "";
    const label = lineLabel(td.line);
    const stops = td.num_stops ? `・${td.num_stops}站` : "";
    if (i === 0) chain += from;
    chain += ` ─${label}${stops}─ ${to}`;
  });
  return { chain, transfers: rides.length - 1, sawSubway };
}

async function transitBetween(from: any, to: any, apiKey: string, locationHint?: string) {
  const o = dmRef(from, locationHint), d = dmRef(to, locationHint);
  if (!o || !d) return { error: "呢兩個地點冇足夠資料（冇 Google 地點或座標）去計交通。" };

  const lang = langOfHint(locationHint);
  const walk = await directions(o, d, "walking", apiKey, lang);
  // under ~15 minutes on foot, walking is simply the better answer
  if (!("problem" in walk) && walk.seconds && walk.seconds <= 900) {
    return { mode: "walk", text: `步行約 ${Math.max(1, Math.round(walk.seconds / 60))} 分鐘` };
  }

  const tr = await directions(o, d, "transit", apiKey, lang);
  if (!("problem" in tr) && tr.seconds) {
    const mins = Math.max(1, Math.round(tr.seconds / 60));
    const ride = describeRide(tr.steps);
    if (ride) {
      const kind = ride.sawSubway ? "地鐵" : "巴士";
      const xfer = ride.transfers > 0 ? `・轉${ride.transfers}次` : "";
      return { mode: ride.sawSubway ? "metro" : "bus", text: `${kind}約 ${mins} 分鐘${xfer}`, route: ride.chain };
    }
    return { mode: "metro", text: `大眾運輸約 ${mins} 分鐘` };
  }

  if (!("problem" in walk) && walk.seconds) {
    return { mode: "walk", text: `步行約 ${Math.max(1, Math.round(walk.seconds / 60))} 分鐘` };
  }
  return { error: (tr as any).problem || (walk as any).problem || "Google 冇俾到路線資料" };
}

// A snapshot is ~29 KB, most of it photo URLs, HTML blobs and map coordinates
// the planner has no use for. Slicing that to fit the prompt cut the trip off
// after Day 2 — which is why suggestions only ever touched the first day or two.
// Keep the planning facts, drop the rest, and the whole trip fits easily.
// "10月24日（六）" → the line for 星期六 in Google's weekly hours
function hoursOn(s: any, date: any): string {
  const lines = Array.isArray(s?.weekdayText) ? s.weekdayText.map((l: any) => String(l)) : [];
  if (!lines.length) return "";
  const m = String(date ?? "").match(/[（(]([一二三四五六日天])[)）]/);
  const wd = m ? (m[1] === "天" ? "日" : m[1]) : "";
  const line = wd ? lines.find((l: string) => l.startsWith(`星期${wd}`)) : "";
  return String(line || "").replace(/^星期./, "").replace(/^\s*[:：]\s*/, "").slice(0, 60);
}
function compactItinerary(it: any) {
  const days = (it?.days ?? []).map((d: any) => ({
    dayId: d.id,
    date: d.date,
    title: d.title,
    stops: (d.items ?? []).filter((i: any) => i.kind === "stop").map((s: any) => {
      const o: any = { time: s.time, title: s.title, type: s.type };
      if (s.desc) o.desc = String(s.desc).slice(0, 80);
      // Google's opening hours for that day's weekday, so 「開到幾點」 has a real answer
      const h = hoursOn(s, d.date);
      if (h) o.營業時間 = h;
      const access = (s.accessBadges ?? []).map((b: any) => b?.text).filter(Boolean);
      if (access.length) o.已核實無障礙安排 = access;
      if ((s.niecepick ?? []).length) o.家人指定要去 = true;
      return o;
    }),
  }));
  // A trip can change hotels partway through, and "which day is this on the way
  // for" only makes sense against the hotel you're at THAT night — passing just
  // the first one would quietly misjudge the back half of the trip.
  const stays = (Array.isArray(it?.stays) ? it.stays : [])
    .filter((s: any) => s?.name)
    .map((s: any) => ({ 住邊度: s.name, 由邊日: s.from ?? "", 住到邊日: s.to ?? "" }));
  // when they land and take off, so the first and last days are planned
  // around the airport instead of a full day in town
  const flights = (Array.isArray(it?.flights) ? it.flights : []).filter((f: any) => f && (f.dep || f.arr || f.from || f.to))
    .map((f: any) => `${f.dir === "back" ? "回程" : "去程"} ${f.date ?? ""} ${f.from ?? ""}→${f.to ?? ""}${f.dep ? ` ${f.dep} 起飛` : ""}${f.arr ? ` ${f.arr} 到` : ""}`.replace(/\s+/g, " ").trim());
  return { 酒店: stays.length ? stays : (it?.accommodation?.name ?? ""), ...(flights.length ? { 航班: flights } : {}), days };
}

// A long AI job (planning a day, a question) can come with
// notify: { job, endpoint, title, body, url } from a phone that has
// notifications on. When the answer is ready, trip-push tells that phone —
// unless the phone was still on screen and said so (see trip-push job-ack).
function aiDoneNotify(n: any, res: Response) {
  const url = Deno.env.get("SUPABASE_URL"), k = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const job = String(n?.job ?? ""), endpoint = String(n?.endpoint ?? "");
  if (!url || !k || !/^[\w-]{8,64}$/.test(job) || !/^https:\/\//.test(endpoint)) return;
  const p = (async () => {
    let ok = res.ok;
    try { const j = await res.json(); if (j?.ok === false || j?.error) ok = false; } catch { /* still say it finished */ }
    await fetch(`${url}/functions/v1/trip-push`, { method: "POST",
      headers: { apikey: k, Authorization: `Bearer ${k}`, "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "job-done", job, endpoint, url: String(n.url ?? ""),
        title: ok ? String(n.title ?? "AI 做好咗") : "AI 今次做唔到",
        body: ok ? String(n.body ?? "撳入去睇結果") : "返去個 app 再試一次" }) });
  })().catch(() => {});
  try { (globalThis as any).EdgeRuntime?.waitUntil?.(p); } catch { /* no notification, the answer still went back */ }
}

Deno.serve(async (req) => {
  let notify: any = null;
  if (req.method === "POST") { try { notify = (await req.clone().json())?.notify ?? null; } catch { /* handled below */ } }
  const res = await handle(req);
  if (notify) aiDoneNotify(notify, res.clone());
  return res;
});

async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS_HEADERS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  let body: any;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  const action = body?.action;
  const apiKeys = getGeminiKeys();
  // Destination's local-language name, sent on every callAi() from trip.html
  // (read off snap.meta.destinationLocal) — threaded into every Google
  // Places/Directions lookup below instead of a hardcoded city.
  const locationHint = (body?.destinationLocal ?? "").toString().trim();

  try {
    if (action === "status" && body?.probe && apiKeys.length) {
      // which models this key can use, and how long a one-word answer takes
      // on each — to tell a wrong model name from a busy one. Key never sent back.
      const key = apiKeys[apiKeys.length > 1 ? 1 : 0];
      let names: string[] = [];
      try {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=${key}`, { signal: AbortSignal.timeout(10000) });
        const j = await r.json();
        names = (j.models || []).map((m: any) => String(m.name || "").replace("models/", ""))
          .filter((n: string) => /flash|pro|gemini-4|hydrogen|carbon|argon/i.test(n) && !/image|tts|audio|live|embed|vision/.test(n));
      } catch (e) { names = ["list failed: " + String(e).slice(0, 80)]; }
      const want = [getTextModel(), getFallbackModel(), ...((body?.try as string[]) || [])].filter(Boolean).slice(0, 6);
      const pings = await Promise.all([...new Set(want)].map(async m => {
        const t = Date.now();
        try { await callGeminiOnce(key, "Reply with the single word: ok", { model: m, fast: true, timeoutMs: 20000 }); return { model: m, ms: Date.now() - t, ok: true }; }
        catch (e) { return { model: m, ms: Date.now() - t, ok: false, err: String(e).slice(0, 120) }; }
      }));
      return json({ ok: true, textModel: getTextModel(), fallback: getFallbackModel(), names, pings });
    }
    if (action === "status") {
      return json({
        ok: true,
        geminiConfigured: apiKeys.length > 0,
        placesConfigured: !!Deno.env.get("GOOGLE_PLACES_API_KEY"),
        geminiNotice: apiKeys.length ? null : NOT_CONFIGURED_MSG,
      });
    }

    if (action === "weather") {
      const brief = briefOf(body);
      const lat = Number(body?.lat), lng = Number(body?.lng);
      const dateStart = (body?.dateStart ?? "").toString().trim();
      const dateEnd = (body?.dateEnd ?? "").toString().trim();
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || !dateStart || !dateEnd) {
        return json({
          ok: true, raw: null, aiSummary: null,
          summary: "呢個行程重未設定目的地座標／日期，去主頁「首頁大標題」入面填返先可以check實時天氣。",
        });
      }
      const weather = await fetchWeather(lat, lng, dateStart, dateEnd);
      let summary = "";
      if (weather.inForecastRange) {
        const w = weather.daily;
        const lines = w.time.map((d: string, i: number) =>
          `${d}: ${w.sky[i] ? w.sky[i] + "，" : ""}${w.temperature_2m_min[i]}–${w.temperature_2m_max[i]}°C，降雨機率${w.precipitation_probability_max[i] ?? "—"}%` +
          `${w.reliability[i] ? `（可信度${w.reliability[i]}）` : ""}${w.source[i] === "jma" ? "［日本氣象廳］" : "［Open-Meteo］"}`
        );
        const nJ = w.source.filter((x: string) => x === "jma").length;
        summary = (nJ ? `目的地未來預報（${nJ === w.time.length ? "日本氣象廳官方預報" : `頭 ${nJ} 日用日本氣象廳官方預報，之後用 Open-Meteo`}）：\n` : "目的地未來預報（真實數據）：\n") + lines.join("\n");
      } else {
        summary = "而家距離出發日仲遠，Open-Meteo暫時未有呢幾日嘅短期預報（一般得16日內），下面沿用歷史同期平均值作參考，出發前一週請再check。";
      }
      // the secretary's background check only needs the numbers (noAi):
      // no AI write-up, no tokens
      if (body?.noAi === true) return json({ ok: true, raw: weather, summary, aiSummary: null });
      if (apiKeys.length) {
        try {
          const prompt = `${brief}\n\n根據以下天氣資料，用廣東話（香港口語）寫一段簡短（3-4句）嘅穿搭同行程提示俾佢哋參考：\n${summary}`;
          // the forecast itself is already here; the advice is a nice-to-have,
          // so it gets a short wait and the forecast goes back regardless
          const aiText = await callGemini(apiKeys, prompt, { fast: true, timeoutMs: 10000, budgetMs: 22000, models: [getTextModel(), "gemini-3.5-flash-lite", ...fallbackModels()] });
          return json({ ok: true, raw: weather, summary, aiSummary: aiText });
        } catch (e) {
          return json({ ok: true, raw: weather, summary, aiSummary: null, aiNotice: friendlyGeminiError(e) });
        }
      }
      return json({ ok: true, raw: weather, summary, aiSummary: null, aiNotice: NOT_CONFIGURED_MSG });
    }

    if (action === "foliage") {
      const brief = briefOf(body);
      if (!apiKeys.length) return json({ ok: false, message: NOT_CONFIGURED_MSG });
      const today = (body?.today ?? "").toString().slice(0, 10) || new Date().toISOString().slice(0, 10);
      const dest = (body?.destinationLocal ?? "").toString().slice(0, 60);
      const places = (Array.isArray(body?.places) ? body.places : []).slice(0, 40)
        .map((x: any) => `${String(x?.day ?? "").slice(0, 10)}：${String(x?.name ?? "").slice(0, 40)}`).filter((x: string) => x.length > 3);
      const ask = (body?.question ?? "").toString().slice(0, 300);
      // with Google search: what the leaves (or blossom) are doing THIS week,
      // at the places on the plan, and where else is still worth it
      const prompt = `${brief}\n\n今日係 ${today}。目的地：${dest || "（見上面）"}。\n${ask ? `用戶問：${ask}\n` : ""}${places.length ? `佢哋行程入面嘅地方：\n${places.join("\n")}\n` : ""}
請用 Google 搜尋最新資料（今季嘅紅葉／銀杏／櫻花見頃報告、今日或者呢個星期嘅狀況），用廣東話（香港口語）答：
1. 而家當地嘅紅葉（或者當季景色）去到邊個階段（未紅、開始、見頃、落葉），講埋資料嚟源係幾時嘅
2. 佢哋行程入面邊幾個地方而家仲睇得、邊個已經過咗
3. 附近仲正嘅賞葉地方推介 2-3 個（寫埋喺邊區、點去）
4. 有冇夜楓點燈、限定活動
唔好用 markdown 符號，分點就每點開新一行用「・」開頭，350 字以內。`;
      try {
        // the live search and a from-memory answer start together: the
        // search wins if it comes back in time, else the other one is used
        // (search hung for 45 s on one key while the other's quota was gone)
        const fromMemory = callGemini(apiKeys, prompt.replace("請用 Google 搜尋最新資料（今季嘅紅葉／銀杏／櫻花見頃報告、今日或者呢個星期嘅狀況），", "（暫時冇得上網搜尋，用你知嘅歷年規律估，開頭講明唔係即時資料）"),
          { fast: true, timeoutMs: 45000, budgetMs: 55000, models: [getTextModel(), "gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-flash-lite-latest"] });
        fromMemory.catch(() => {});
        let aiText = "";
        try { aiText = await callGemini(apiKeys, prompt, { search: true, timeoutMs: 34000, budgetMs: 38000, models: ["gemini-3.8-flash", getTextModel()] }); }
        catch (_) { aiText = await fromMemory; }
        return json({ ok: true, aiSummary: aiText });
      } catch (e) {
        return json({ ok: false, message: friendlyGeminiError(e) });
      }
    }

    if (action === "ask") {
      const brief = briefOf(body);
      if (!apiKeys.length) return json({ ok: false, message: NOT_CONFIGURED_MSG });
      const itinerary = body?.itinerary;
      const question = (body?.question ?? "").toString().slice(0, 1000);
      // the conversation so far, oldest first, so a follow-up question can
      // lean on what was said instead of starting from nothing each time
      const history = (Array.isArray(body?.history) ? body.history : []).slice(-6)
        .map((t: any) => ({ q: String(t?.q ?? "").slice(0, 500), a: String(t?.a ?? "").slice(0, 2500) }))
        .filter((t: { q: string; a: string }) => t.q && t.a);
      const talk = history.length
        ? `\n\n之前同用戶傾過（由舊到新）：\n${history.map((t: { q: string; a: string }) => `用戶：${t.q}\nAI：${t.a}`).join("\n\n")}\n\n下面係佢跟住問嘅問題：接住上面講落去，佢講「嗰間」「第二個」之類就係指上面提過嘅嘢，唔使重新介紹已經講過嘅內容。`
        : "";
      const prompt = `${brief}\n\n你而家睇緊佢哋個行程JSON。${talk}\n\n用戶問：${question || "睇吓成個行程有冇邊度可以優化"}\n\n成個行程（只供你參考現有內容，唔使全部覆述）：\n${JSON.stringify(compactItinerary(itinerary))?.slice(0, 20000)}\n\n**呢度係自由文字回覆，冇機制即時核實地方仲有冇營業**：如果你提到任何未係現有行程入面嘅新地方（餐廳／景點），你嘅知識可能已經過時（間舖有機會已經結業），唔可以講到好肯定咁話個地方一定仲開緊，要提一句「建議出發前用Google地圖或者當地慣用嘅地圖app確認吓仲有冇開」。如果想加返落行程，叫佢哋用「AI 諗行程」或者「執一執行程」，嗰邊會自動用Google核實過先至畀套用。\n\n請用廣東話回覆，回覆用純文字，唔使JSON，唔好用 markdown 符號（# 或者 * 號）；要分點就每點開新一行，用「・」開頭。`;
      try {
        const aiText = await callGemini(apiKeys, prompt, { fast: true, timeoutMs: 30000, budgetMs: 55000 });
        return json({ ok: true, aiSummary: aiText });
      } catch (e) {
        return json({ ok: false, message: friendlyGeminiError(e) });
      }
    }

    // The secretary: reads what was asked and hands back both a reply and a
    // list of things to actually do to the trip, from a fixed set the app
    // knows how to carry out. The app shows the list, and one tap does it all.
    if (action === "assistant") {
      const t0 = Date.now();
      const brief = briefOf(body);
      if (!apiKeys.length) return json({ ok: false, message: NOT_CONFIGURED_MSG });
      const itinerary = body?.itinerary;
      const question = (body?.question ?? "").toString().slice(0, 2500);
      const here = (body?.here ?? "").toString().slice(0, 20);
      const today = (body?.today ?? "").toString().slice(0, 20);
      const now = (body?.now ?? "").toString().slice(0, 40);
      const context = (body?.context ?? "").toString().slice(0, 3000);
      const proactive = body?.proactive === true;
      // places already offered in this conversation: 「再俾其他」 means new ones
      const exclude = (Array.isArray(body?.exclude) ? body.exclude : []).map((x: any) => String(x ?? "").trim().slice(0, 40)).filter(Boolean).slice(0, 30);
      const history = (Array.isArray(body?.history) ? body.history : []).slice(-6)
        .map((t: any) => ({ q: String(t?.q ?? "").slice(0, 300), a: String(t?.a ?? "").slice(0, 700) }))
        .filter((t: { q: string; a: string }) => t.q && t.a);
      const allDays = itinerary?.days ?? [];
      const dayIds = allDays.map((d: any) => String(d.id));
      const talk = history.length
        ? `\n\n之前傾過（由舊到新）：\n${history.map((t: { q: string; a: string }) => `用戶：${t.q}\n你：${t.a}`).join("\n\n")}\n用戶講「嗰間」「頭先講嗰個」「好，照做」就係指上面講過嘅嘢。`
        : "";
      // What is true today (open or shut, events, queues, leaves, weather)
      // is looked up first with Google, and the write-up works from that.
      const LIVE = /而家|今日|今晚|聽日|最新|開唔開|有冇開|休息|排隊|排唔排|人多|活動|祭|紅葉|楓|銀杏|櫻|見頃|天氣|落雨|颱風|停駛|罷工|關閉|維修|售罄|門票|還有冇|仲有冇|now|today|open|closed/i;
      const sources: { title: string; uri: string }[] = [];
      let live = "";
      if (!proactive && (body?.live === true || LIVE.test(question))) {
        try {
          live = await callGemini(apiKeys, `${brief}\n\n今日係 ${now || "（未知日期）"}。用 Google 搜尋查以下問題涉及嘅地方、活動而家嘅最新真實情況（有冇開、休息日、臨時關閉、活動日期、排隊、紅葉進度、天氣、交通）。用廣東話列 3-8 個重點，每點後面括號寫出處網站名；查唔到就直接講查唔到，唔好估。\n\n問題：${question}${here ? `\n（佢睇緊 ${here}）` : ""}`,
            { search: true, timeoutMs: 22000, budgetMs: 26000, models: ["gemini-3.8-flash", getTextModel()], sources });
        } catch (_) { live = ""; }
      }
      const prompt = `${brief}

你係呢個家庭旅行嘅私人秘書，好似一個熟當地、好有經驗嘅朋友，講嘢親切直接。

最重要：先答佢問嘅嘢。佢問具體嘢（幾點開／開到幾點、幾錢、幾遠、點去、要幾耐、邊個好），summary 第一句就逐樣答晒，每個地方一個答案（例如「無老鍋開到凌晨 2 點，詹記開到 21:30」），唔好兜圈、唔好答一般情況。佢講「佢哋」「呢幾間」就係指上面傾過嘅地方，逐間答。

1. summary：2-4 句，好似朋友傾偈咁。直接答完，有幾個選擇就講「我自己會揀 X，因為…」；有選擇先問「你想點？」，淨係問資料就唔使問。講到地方就用同 advice 入面一模一樣嘅名。
2. advice：1-6 條，數量跟問題：問資料就每個地方一條（detail 寫答案同要留意嘅），唔好硬湊其他建議；問意見、揀地方、排行程先俾 3-6 條。要包括：
   - 佢問嘅嘢嘅幾個選擇：揀地方、餐廳、行程就俾 3-5 個唔同選擇，每個一條，講清楚好處、壞處、適合咩情況。
   - 佢冇問、但以佢哋行程同家人情況應該知嘅嘢：時間夠唔夠、要唔要預約買飛、點去最方便要幾耐、天氣、休息日、長輩小朋友要注意、附近順路可以加咩。
   - 每條都要具體：講名、時間、點去、要幾耐。唔好講空泛嘢（例如「記得早啲出發」「注意安全」）。
3. choices：2-4 個佢哋下一步可以撳嘅選項（好似「揀 A／揀 B／再俾其他推介」），每個：{"label":"12 字內，用佢哋口吻","kind":"pick|more|refine|ask","ref":0}
   - pick：揀其中一條 advice（ref 係嗰條 advice 喺陣列嘅位置，由 0 開始），揀地方、揀改動先用。
   - more：再搵其他選擇（label 例如「再俾其他推介」），有推介地方就一定要有一個。
   - refine：收窄要求（例如「平價啲」「近酒店」「唔要辣」）。
   - ask：跟進問題。
   - 真係缺資料（例如想食咩、預算）就用 refine 俾選項，照樣俾你估計最好嘅 advice。
4. followups：3 條佢哋好可能想跟住問嘅問題（用佢哋口吻，廣東話，每條 16 字內）。
- 佢哋講過唔要、去過、已經有、唔鍾意嘅，之後一律唔好再推介。

每條 advice：{"kind":"place|change|tip|warn|booking","title":"12 字內","detail":"1-3 句具體內容","why":"點解適合佢哋，一句，可以留空","place":null 或 {"name":"中文名","kr":"當地語言名","day":"day3","after":"照抄行程入面放喺邊個地點之後，放第一個就寫最前","hours":"嗰日營業時間或者留空"},"actions":[]}
- place：推介一個具體地方，一定要填 place；揀放喺邊日邊度要順路、跟時間次序，晚餐要放喺夜晚活動（倒數、夜景、祭典）之前。
- change：建議改行程，一定要有 actions。
- warn：要小心嘅嘢（休息、太趕、天氣、人多）。
- booking：要預約、買飛、抽籤。
- tip：實用貼士。

actions 可以用（app 照住做，用戶撳「照做」先會做）：
- {"do":"swap_days","a":"day2","b":"day3"}：兩日成日內容對調（日期唔變）
- {"do":"move_stop","from":"day2","title":"照抄現有站名","to":"day4","time":"約 15:00"}：搬一個站去另一日（同一日改次序就 from 同 to 一樣、俾新 time）
- {"do":"remove_stop","day":"day2","title":"照抄現有站名"}
- {"do":"set_time","day":"day2","title":"照抄現有站名","time":"約 10:00"}
- {"do":"add_stop","day":"day2","name":"地點中文名","kr":"當地語言名","time":"約 12:00","after":"照抄行程入面放喺邊個站之後（放第一個就留空）","type":"normal|eat|rest","desc":"一句介紹"}：只加用戶講明咗名、或者你好肯定存在嘅具體地點。after 同 time 要同你 summary 講嘅次序一致（例如講「食完再去睇燈飾」，晚餐就要放喺燈飾之前）
- {"do":"relocate_stop","day":"day2","title":"照抄現有站名"}：app 標錯咗個站嘅位置（例如搵咗東京同名分店、或者同其他站隔幾十公里）就一定要出呢個，等佢喺嗰日嘅地區重新搵；唔好淨係講「其實佢喺附近，唔使擔心」
- {"do":"rename_day","day":"day2","title":"新標題（最多 12 字）"}
- {"do":"plan_days","days":["day2"],"ask":"將要求寫清楚","clear":false}：叫行程 AI 幫某幾日補地點；clear:true 即清空重排（用戶話重新排先用）
- {"do":"redo_trip","ask":"要求"}：成個行程重排（只有用戶明確要求先用）
- {"do":"change_hotel","name":"酒店全名或留空","ask":"想要咩酒店","from":"day1","to":"day5"}
- {"do":"remember","text":"一句長期喜好或者限制"}：用戶講「記住…」，或者透露咗長期喜好、限制（例如唔食牛、姨姨行唔到樓梯）先用；放喺一條 tip，title 寫「記住咗」
- {"do":"watch","what":"weather|place_open|foliage|custom","day":"day3","place":"地點名","text":"要留意咩，一句"}：用戶叫你「幫我留意」「check 住」「有變話我知」先用；放喺一條 tip，title 寫「幫你留意」

規則：
- 用戶叫你做嘢（加、刪、搬、換、對調、改、排、重新…）就一定要有 change advice 連 actions，唔好淨係叫佢自己撳。佢淨係問意見就唔使 actions。
- 佢哋講「好」「照做」「幫我改」，就將你上次建議嘅改動變成 actions。
- title 一定照抄行程入面嘅站名，唔好估。dayId 只可以用：${dayIds.join("、")}。
- 加「某類嘢」而冇講具體名，用 plan_days；講咗具體名先用 add_stop。
- 行程入面嘅「營業時間」係 Google 資料，可以直接用。行程冇嘅營業時間唔好作，亦唔好講「一般開到幾點」呢啲空泛估計：每個地方開一條 place advice，app 會喺張卡自動顯示 Google 嘅營業時間，summary 就講「每間幾點開我放咗喺下面張卡」。價錢、電話唔肯定就叫佢出發前上 Google Maps 睇。
- 每條 place advice 嘅 hours：行程有就照抄嗰日營業時間（例如「18:00–02:00」），冇就留空。
- 唔可以講「已經幫你改咗」「記低咗」：要等用戶撳「照做」先做，所以講「我會幫你…」。
- 牽涉時間要對返行程同航班，唔好撞。
- 全部用廣東話、純文字、唔好 markdown。${talk}

${exclude.length ? `呢段對話已經推介過（如果佢要「其他」就唔好再推介呢啲，要搵新嘅）：${exclude.join("、")}\n\n` : ""}${context ? `而家情況（app 自動 check 到）：\n${context}\n\n` : ""}${live ? `最新資料（啱啱用 Google 查到）：\n${live}\n\n` : ""}用戶而家${here ? `睇緊 ${here}，佢講「呢日」就係 ${here}` : "喺總覽頁"}。${today ? `今日係旅程嘅 ${today}，「今日」就係 ${today}、「聽日」就係下一日。` : ""}${now ? `而家係 ${now}。` : ""}

${proactive ? `以下唔係用戶問嘅，係 app 自動 check 到嘅情況。你主動同佢哋匯報，淨係講下面 check 到嘅嘢（天氣、有人改咗、清單、休息日之類），唔好講背景資料入面其他題目，亦唔好當用戶問咗嘢：summary 1-2 句講最要緊嗰樣；advice 最多 3 條，每條都要同下面 check 到嘅嘢有關，佢哋撳一下就做得到或者知道點做；冇嘢好建議就俾空陣列；followups 3 條。冇明顯要改就唔好亂出 actions。\n${question}` : `用戶講：${question}`}

成個行程：
${JSON.stringify(compactItinerary(itinerary))?.slice(0, 12000)}

只回覆一個 JSON 物件（唔好有其他文字、唔好 code fence）：
{"summary":"...","advice":[...],"choices":[...],"followups":["...","...","..."]}`;
      let aiText: string;
      try {
        const left = 68000 - (Date.now() - t0);
        aiText = await callGemini(apiKeys, prompt, { json: true, fast: true, timeoutMs: Math.min(50000, left), budgetMs: Math.max(20000, left) });
      } catch (e) {
        return json({ ok: false, message: friendlyGeminiError(e) });
      }
      const parsed = parseAiJson(aiText);
      if (!parsed || typeof parsed !== "object") {
        return json({ ok: false, message: "🔧 AI 今次冇整到有效嘅格式，麻煩再試一次（通常第二次就得）。" });
      }
      const ok = (id: any) => dayIds.includes(String(id ?? ""));
      const s = (v: any, n = 200) => String(v ?? "").trim().slice(0, n);
      const act = (a: any) => {
        const d = s(a?.do, 20);
        if (d === "swap_days" && ok(a.a) && ok(a.b) && a.a !== a.b) return { do: d, a: a.a, b: a.b };
        if (d === "move_stop" && ok(a.from) && ok(a.to) && s(a.title)) return { do: d, from: a.from, to: a.to, title: s(a.title), time: s(a.time, 20) };
        if (d === "remove_stop" && ok(a.day) && s(a.title)) return { do: d, day: a.day, title: s(a.title) };
        if (d === "set_time" && ok(a.day) && s(a.title) && s(a.time, 20)) return { do: d, day: a.day, title: s(a.title), time: s(a.time, 20) };
        if (d === "add_stop" && ok(a.day) && s(a.name)) return { do: d, day: a.day, name: s(a.name, 80), kr: s(a.kr, 80), time: s(a.time, 20), after: s(a.after, 80), type: ["eat", "rest"].includes(a.type) ? a.type : "normal", desc: s(a.desc, 200) };
        if (d === "rename_day" && ok(a.day) && s(a.title, 40)) return { do: d, day: a.day, title: s(a.title, 40) };
        if (d === "relocate_stop" && ok(a.day) && s(a.title)) return { do: d, day: a.day, title: s(a.title) };
        if (d === "plan_days") {
          const ds = (Array.isArray(a.days) ? a.days : [a.days]).filter(ok);
          if (ds.length) return { do: d, days: [...new Set(ds)], ask: s(a.ask, 600) || question, clear: a.clear === true };
        }
        if (d === "redo_trip") return { do: d, ask: s(a.ask, 600) || question };
        if (d === "change_hotel" && (s(a.name) || s(a.ask))) return { do: d, name: s(a.name, 120), ask: s(a.ask, 300), from: ok(a.from) ? a.from : "", to: ok(a.to) ? a.to : "" };
        if (d === "remember" && s(a.text)) return { do: d, text: s(a.text, 120) };
        if (d === "watch" && s(a.text)) return { do: d, what: ["weather", "place_open", "foliage", "custom"].includes(a.what) ? a.what : "custom", day: ok(a.day) ? a.day : "", place: s(a.place, 80), text: s(a.text, 120) };
        return null;
      };
      const acts = (v: any) => (Array.isArray(v) ? v : []).slice(0, 8).map(act).filter(Boolean);
      const KINDS = ["place", "change", "tip", "warn", "booking"];
      const advice = (Array.isArray(parsed.advice) ? parsed.advice : []).slice(0, 7).map((x: any) => {
        const bar = (v: any, n: number) => s(v, n).replace(/[｜|]/g, " ");
        const p = x?.place && s(x.place.name) ? { name: bar(x.place.name, 80), kr: bar(x.place.kr, 80), day: ok(x.place.day) ? x.place.day : "", after: bar(x.place.after, 80), hours: s(x.place.hours, 40) } : null;
        const a = acts(x?.actions);
        const kind = KINDS.includes(x?.kind) ? x.kind : a.length ? "change" : p ? "place" : "tip";
        return { kind, title: s(x?.title, 60), detail: s(x?.detail, 600), why: s(x?.why, 240), place: p, actions: a };
      }).filter((x: any) => x.title || x.detail);
      // an older reply shape (reply + actions) still counts
      const top = acts(parsed.actions);
      if (top.length && !advice.some((x: any) => x.actions.length)) advice.push({ kind: "change", title: "我會幫你改", detail: "", why: "", place: null, actions: top });
      const followups = (Array.isArray(parsed.followups) ? parsed.followups : []).map((q: any) => s(q, 40)).filter(Boolean).slice(0, 3);
      const clarify = parsed.clarify && s(parsed.clarify.q)
        ? { q: s(parsed.clarify.q, 120), options: (Array.isArray(parsed.clarify.options) ? parsed.clarify.options : []).map((o: any) => s(o, 30)).filter(Boolean).slice(0, 5) }
        : null;
      const summary = s(parsed.summary || parsed.reply, 800);
      // what to tap next: pick one of the advice, more like it, narrow it, or ask on
      const CK = ["pick", "more", "refine", "ask"];
      let choices = (Array.isArray(parsed.choices) ? parsed.choices : []).map((c: any) => {
        const kind = CK.includes(c?.kind) ? c.kind : "ask";
        const ref = Number.isInteger(c?.ref) && c.ref >= 0 && c.ref < advice.length ? c.ref : -1;
        const label = s(c?.label, 30);
        if (!label || (kind === "pick" && ref < 0)) return null;
        return { label, kind, ...(kind === "pick" ? { ref } : {}) };
      }).filter(Boolean).slice(0, 4);
      // an older reply shape: its follow-ups and options become choices
      if (!choices.length) choices = [...(clarify ? clarify.options.map((o: string) => ({ label: o, kind: "refine" })) : []),
        ...followups.map((q: string) => ({ label: q, kind: "ask" }))].slice(0, 4);
      // for older apps: the same answer as text, with each place as a
      // 【推介】 line they know how to turn into an add button
      const dn = (id: string) => id ? "Day " + id.replace("day", "") : "";
      const reply = [summary, ...advice.map((x: any) => x.place
        ? `【推介】${[x.place.name, x.place.kr, x.detail.replace(/\n/g, " "), dn(x.place.day), x.place.after].map((v: string) => v.replace(/[｜|]/g, "／")).join("｜")}`
        : `・${x.title}${x.detail ? "：" + x.detail : ""}`)].filter(Boolean).join("\n");
      const actions = advice.flatMap((x: any) => x.actions);
      const seen = new Set<string>();
      const src = sources.filter(x => x.uri && !seen.has(x.uri) && seen.add(x.uri)).slice(0, 5);
      return json({ ok: true, summary, advice, choices, followups, clarify, sources: src, reply, actions });
    }

    // What is on during the trip at the destination: festivals, shows,
    // markets, lights, and what is in bloom — looked up with Google for those
    // dates, each with when, where and why it is worth going.
    // 行程顧問: read the whole trip like a friend who has been there, and
    // say what a first-timer would miss: the travel card or pass worth
    // buying for THIS plan, the places right beside each day's stops, and
    // what to book. Every place is checked on Google near the stop it is
    // said to be beside, so nothing made-up or far away gets through.
    if (action === "trip-review") {
      if (!apiKeys.length) return json({ ok: false, message: NOT_CONFIGURED_MSG });
      const it = body?.itinerary;
      const days = Array.isArray(it?.days) ? it.days : [];
      const dayIds = days.map((d: any) => String(d.id));
      const loose = (v: any) => String(v ?? "").toLowerCase().replace(/[\s·・()（）\-–—,.，。]/g, "");
      const stops: { day: string; title: string; kr: string; lat: number; lng: number }[] = [];
      days.forEach((d: any) => (d.items ?? []).forEach((x: any) => {
        if (x?.kind === "stop" && x.title) stops.push({ day: String(d.id), title: String(x.title), kr: String(x.kr ?? ""), lat: Number(x.lat), lng: Number(x.lng) });
      }));
      if (!stops.length) return json({ ok: false, message: "行程未有地點，加咗先再睇。" });
      const prompt = `${briefOf(body)}

你係一個去過${body?.destinationLocal || "當地"}好多次嘅朋友，幫第一次去嘅一家人睇佢哋成個行程。佢哋唔熟當地，好易 miss 咗附近值得去嘅嘢、唔知要買咩交通卡或者 pass。主動話佢哋知：

1. passes：1-3 個交通卡／pass／景點套票（例如悠遊卡、Suica、72 小時地鐵券、JR Pass、景點通票），按佢哋實際行程計抵唔抵：
   {"name":"名","kr":"當地名","price":"大約價錢（寫明係大約）","covers":"包咩","worth":"用佢哋行程計：例如 D1–D3 大約搭 8 程地鐵，單程共約 NT$240，72 小時券 NT$480，唔抵","verdict":"buy|skip|maybe","where":"喺邊度買／點用"}
   一定要有一個基本交通卡建議（大部分地方都要）。
2. nearby：6-12 個「就喺行程某個站隔籬、第一次去好易 miss」嘅地方（景點、街、必食、手信），每日最少 1 個：
   {"day":"day2","near":"照抄行程入面嗰個站名","name":"中文名","kr":"當地語言名（用嚟喺 Google 搵）","kind":"see|eat|shop","why":"一句點解值得去、同嗰個站點夾","mins":"大約行幾多分鐘（數字）"}
   - 一定要真係喺嗰個站附近（行 10 分鐘內），唔好作，唔好推介行程已經有嘅。
3. tips：3-6 條佢哋應該知嘅（要預約買飛、休息日撞咗、太趕、天氣季節、當地習慣），每條具體：
   {"kind":"booking|warn|tip","title":"12 字內","detail":"1-2 句","day":"day3 或者留空"}
4. summary：2 句，好似朋友睇完個行程講嘅第一句（例如「行程排得幾好，不過 D2 冇預 Day 1 嗰晚嘅夜市…」）。

dayId 只可以用：${dayIds.join("、")}。全部用廣東話、純文字。

成個行程：
${JSON.stringify(compactItinerary(it))?.slice(0, 16000)}

只回覆一個 JSON：{"summary":"...","passes":[...],"nearby":[...],"tips":[...]}`;
      let raw = "";
      try { raw = await callGemini(apiKeys, prompt, { json: true, timeoutMs: 50000, budgetMs: 58000 }); }
      catch (e) { return json({ ok: false, message: friendlyGeminiError(e) }); }
      const out = parseAiJson(raw);
      if (!out || typeof out !== "object") return json({ ok: false, message: "🔧 AI 今次冇整到有效嘅格式，再試一次。" });
      const s2 = (v: any, n = 200) => String(v ?? "").trim().slice(0, n);
      const passes = (Array.isArray(out.passes) ? out.passes : []).slice(0, 3).map((x: any) => ({
        name: s2(x?.name, 60), kr: s2(x?.kr, 60), price: s2(x?.price, 60), covers: s2(x?.covers, 160), worth: s2(x?.worth, 260),
        verdict: ["buy", "skip", "maybe"].includes(x?.verdict) ? x.verdict : "maybe", where: s2(x?.where, 160) })).filter((x: any) => x.name);
      const tips = (Array.isArray(out.tips) ? out.tips : []).slice(0, 6).map((x: any) => ({
        kind: ["booking", "warn", "tip"].includes(x?.kind) ? x.kind : "tip", title: s2(x?.title, 40), detail: s2(x?.detail, 240),
        day: dayIds.includes(String(x?.day)) ? String(x.day) : "" })).filter((x: any) => x.title || x.detail);
      const have = new Set(stops.flatMap(x => [loose(x.title), loose(x.kr)]).filter(Boolean));
      const meters = (a: any, b: any) => {
        const R = 6371000, r = (x: number) => x * Math.PI / 180;
        const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
        return Math.round(2 * R * Math.asin(Math.sqrt(h)));
      };
      const cand = (Array.isArray(out.nearby) ? out.nearby : []).slice(0, 14).map((x: any) => ({
        day: String(x?.day ?? ""), near: s2(x?.near, 80), name: s2(x?.name, 60).replace(/[｜|]/g, " "), kr: s2(x?.kr, 60).replace(/[｜|]/g, " "),
        kind: ["see", "eat", "shop"].includes(x?.kind) ? x.kind : "see", why: s2(x?.why, 200) }))
        .filter((x: any) => x.name && !have.has(loose(x.name)) && !have.has(loose(x.kr)));
      // check each on Google, near the stop it is beside
      const nearby = (await Promise.all(cand.map(async (x: any) => {
        const ln = loose(x.near);
        const st = stops.find(t => t.day === x.day && (loose(t.title) === ln || (ln && loose(t.title).includes(ln)) || (ln && ln.includes(loose(t.title)))))
          || stops.find(t => loose(t.title) === ln);
        if (!st || !Number.isFinite(st.lat) || !Number.isFinite(st.lng)) return null;
        try {
          const g = await gTextSearch(x.kr || x.name, { lat: st.lat, lng: st.lng, radius: 1500, max: 3, lang: "zh-TW" });
          const hit = (g?.results ?? []).find((r: any) => r?.geometry?.location && r.business_status !== "CLOSED_PERMANENTLY");
          if (!hit) return null;
          const loc = { lat: hit.geometry.location.lat, lng: hit.geometry.location.lng };
          const m = meters(st, loc);
          if (m > 900) return null;      // 順路 = about a 12-minute walk
          if (have.has(loose(hit.name))) return null;
          return { ...x, day: st.day, near: st.title, placeId: hit.place_id, gname: String(hit.name || ""), lat: loc.lat, lng: loc.lng, meters: m,
            rating: typeof hit.rating === "number" ? hit.rating : null, ratingCount: typeof hit.user_ratings_total === "number" ? hit.user_ratings_total : null };
        } catch (_) { return null; }
      }))).filter(Boolean);
      const seen = new Set<string>();
      const uniq = nearby.filter((x: any) => !seen.has(x.placeId) && seen.add(x.placeId)).slice(0, 12);
      return json({ ok: true, summary: s2(out.summary, 400), passes, nearby: uniq, tips });
    }
    if (action === "events") {
      if (!apiKeys.length) return json({ ok: false, message: NOT_CONFIGURED_MSG });
      const dest = String(body?.destinationLocal ?? "").slice(0, 60);
      const from = String(body?.dateStart ?? "").slice(0, 10), to = String(body?.dateEnd ?? "").slice(0, 10);
      if (!dest || !from) return json({ ok: false, message: "未有目的地或者日期。" });
      const sources: { title: string; uri: string }[] = [];
      let text = "";
      try {
        text = await callGemini(apiKeys, `${briefOf(body)}\n\n用 Google 搜尋：${dest} 喺 ${from} 至 ${to || from} 呢段日子，有咩特別活動同季節景色值得去？包括祭典、節日活動、展覽、演唱會或表演、市集、燈飾、花季（櫻花、梅花、紅葉、銀杏、薰衣草等）、限定美食。只要喺呢段日子真係有、搵到資料嘅，5 至 10 項，查唔到就唔好作。\n每項：{"name":"中文名","kr":"當地語言名","when":"日期，例如 12/24–12/25 或者 成段日子","where":"地區或者地點","kind":"festival|show|market|lights|flower|food|other","why":"一句點解值得去，廣東話","url":"官方網址，冇就留空"}\n只回覆 JSON：{"items":[...]}`,
          { search: true, timeoutMs: 40000, budgetMs: 55000, models: ["gemini-3.8-flash", getTextModel()], sources });
      } catch (e) {
        return json({ ok: false, message: friendlyGeminiError(e) });
      }
      const parsed = parseAiJson(text);
      const s = (v: any, n: number) => String(v ?? "").trim().slice(0, n);
      const KINDS = ["festival", "show", "market", "lights", "flower", "food", "other"];
      const items = (Array.isArray(parsed?.items) ? parsed.items : []).slice(0, 12).map((x: any) => ({
        name: s(x?.name, 60), kr: s(x?.kr, 60), when: s(x?.when, 40), where: s(x?.where, 60),
        kind: KINDS.includes(x?.kind) ? x.kind : "other", why: s(x?.why, 160),
        url: /^https?:\/\//.test(s(x?.url, 300)) ? s(x?.url, 300) : "",
      })).filter((x: any) => x.name);
      const seen = new Set<string>();
      return json({ ok: true, items, sources: sources.filter(x => x.uri && !seen.has(x.uri) && seen.add(x.uri)).slice(0, 6) });
    }

    // The things the family asked to be watched that need a look on the
    // web (the leaves, an event, anything else): one search for all of
    // them, each with a one-line status and whether it is worth telling.
    if (action === "watch-check") {
      if (!apiKeys.length) return json({ ok: false, message: NOT_CONFIGURED_MSG });
      const items = (Array.isArray(body?.items) ? body.items : []).slice(0, 6)
        .map((x: any) => ({ id: String(x?.id ?? "").slice(0, 40), text: String(x?.text ?? "").slice(0, 160), place: String(x?.place ?? "").slice(0, 80), day: String(x?.day ?? "").slice(0, 30), last: String(x?.last ?? "").slice(0, 200) }))
        .filter((x: any) => x.id && x.text);
      if (!items.length) return json({ ok: true, results: [] });
      const now = String(body?.now ?? "").slice(0, 40);
      const sources: { title: string; uri: string }[] = [];
      let text = "";
      try {
        text = await callGemini(apiKeys, `${briefOf(body)}\n\n今日係 ${now || "（未知）"}。家人叫你幫手留意以下嘢。逐項用 Google 搜尋查而家最新真實情況，用廣東話一句講清楚（講出處網站名）。如果同「上次」比有變、或者有要即刻知嘅嘢（例如臨時關閉、取消、紅葉到最靚），alert 就係 true。查唔到就 status 寫「查唔到最新消息」、alert false。\n\n${items.map((x: any) => `id=${x.id}：${x.text}${x.place ? `（地點：${x.place}）` : ""}${x.day ? `（${x.day}）` : ""}${x.last ? `\n  上次：${x.last}` : ""}`).join("\n")}\n\n只回覆 JSON：{"results":[{"id":"...","status":"...","alert":false}]}`,
          { search: true, timeoutMs: 30000, budgetMs: 40000, models: ["gemini-3.8-flash", getTextModel()], sources });
      } catch (e) {
        return json({ ok: false, message: friendlyGeminiError(e) });
      }
      const parsed = parseAiJson(text);
      const ids = new Set(items.map((x: any) => x.id));
      const results = (Array.isArray(parsed?.results) ? parsed.results : [])
        .filter((r: any) => ids.has(String(r?.id)))
        .map((r: any) => ({ id: String(r.id), status: String(r.status ?? "").trim().slice(0, 240), alert: r.alert === true }));
      return json({ ok: true, results, sources: sources.slice(0, 5) });
    }

    if (action === "suggest") {
      const brief = briefOf(body);
      if (!apiKeys.length) return json({ ok: false, message: NOT_CONFIGURED_MSG });
      const itinerary = body?.itinerary;
      const question = (body?.question ?? "").toString().slice(0, 1000);
      const stopSchema = `{"type":"normal|eat|rest","time":"約 14:00","title":"景點名","kr":"當地語言名或留空","desc":"描述","transitBefore":"例如 🚶步行約10分鐘 或 🚇地鐵約15分鐘（由上一個景點點樣去到呢度）","eatboxHtml":"必點推介HTML或留空","mapUrl":"地圖搜尋連結或留空","accessBadges":[{"text":"🟢 描述","cls":"badge"}],"niecepick":[],"eatMeta":[],"tip":""}`;
      const prompt = `${brief}\n\n你而家幫佢哋調整呢個行程。加景點時請確保同嗰日其他景點順路（唔好搞到要走返回頭路）。\n\n**你見到嘅係成個行程，請當成個trip一齊睇。** 除非用戶指明咗邊一日，否則唔好淨係執一日 —— 你嘅建議應該掃過成個行程，起碼掂到兩日以上，並且睇下有冇跨日嘅問題（例如同一個地方去咗兩日、某一日塞到爆而另一日好空、連續幾日都食同一種嘢）。\n\n**飲食規則**：麵包店／咖啡店只算早餐或下午茶小食，唔算一餐。每一日嘅午餐同晚餐都要係正餐（當地菜式或者其他熟食），唔可以用麵包、吐司、蛋糕頂數。如果某一日由早到晚都冇一餐正餐，嗰日就係有問題，要提議加一餐。\n\n**唔好隨便叫人刪景點。** 呢個行程係人手排過㗎：\n- 每個景點嘅「已核實無障礙安排」欄係實地核實過嘅安排（例如寫明「有升降機直達，唔使行樓梯」呢類）。當佢係真，唔好當睇唔到，更加唔好講一啲同佢相反嘅嘢。\n- 標住「家人指定要去」嘅地方係家人講明要去，一律唔准提議刪。\n- 地標級／招牌景點唔好因為「可能辛苦」「可能人多」就叫人拎走。\n- 只有真係有硬衝突先至用 remove：嗰日休館、時間夾唔到、同一個地方行程入面去咗兩次、或者要走大幅回頭路。其餘一律用 edit 改時間／改交通方式，或者根本唔使改。\n- 唔好作具體數字（幾多米、幾多度斜、要排幾耐隊）。你冇即時資料，講唔準就唔好講。\n\n**"time" 好緊要**：系統會按你俾嘅時間自動插入去嗰日行程嘅正確位置，所以個時間一定要合理——要夾得返上一個同下一個景點嘅時間（例如上午景點就唔好寫 20:00），亦都要留返足夠時間俾之前嗰個景點，格式用「約 HH:MM」。交通時間我哋會自己向 Google 查，你唔使準確計，transitBefore 隨便寫個大概就得。\n\n**matchTitle 要照抄行程入面個 title 全個字**（連括號同分店名），唔好縮寫。\n\n用戶要求：${question || "掃一次成個行程，建議2-4個調整，唔好集中喺同一日"}\n\n現有行程（dayId對應每一日）：\n${JSON.stringify(compactItinerary(itinerary))?.slice(0, 20000)}\n\n請只回覆一個JSON物件（唔好有其他文字、唔好用markdown code fence），格式如下：\n{"notes":"一句廣東話簡介你嘅建議","changes":[{"dayId":"day3","op":"add","matchTitle":null,"stop":${stopSchema},"reason":"廣東話講點解"}]}\nop可以係 "add"（新增，stop填滿）、"remove"（移除，matchTitle係現有stop嘅title，stop留null）、"edit"（修改，matchTitle係現有title，stop係新內容）。如果冇建議就 changes 用空陣列。`;
      let aiText: string;
      try {
        aiText = await callGemini(apiKeys, prompt, { json: true });
      } catch (e) {
        return json({ ok: false, message: friendlyGeminiError(e) });
      }
      const parsed = parseAiJson(aiText);
      if (parsed && Array.isArray(parsed.changes)) {
        const placesKey = Deno.env.get("GOOGLE_PLACES_API_KEY");
        const { changes: liveChanges, droppedCount } = await dropPermanentlyClosed(parsed.changes, placesKey, locationHint);
        const notes = droppedCount
          ? `${parsed.notes ?? ""}（幫你篩走咗 ${droppedCount} 個 Google 話已經永久結業嘅推介）`.trim()
          : (parsed.notes ?? "");
        return json({ ok: true, notes, changes: liveChanges });
      }
      // Never surface the raw (possibly truncated/malformed) JSON text as if
      // it were a normal AI reply — that reads as garbage to the user.
      return json({ ok: false, message: "🔧 AI 今次冇整到有效嘅建議格式，麻煩再試一次（通常第二次就得）。" });
    }

    // One button on the board page does everything: understand the theme, hand
    // back official links when the theme needs live/official data, and propose
    // places that then get verified against Google. This used to be two separate
    // actions behind two buttons, which meant two waits and two result panels
    // that overwrote each other.
    if (action === "board-ai") {
      const brief = briefOf(body);
      if (!apiKeys.length) return json({ ok: false, message: NOT_CONFIGURED_MSG });
      const placesKey = Deno.env.get("GOOGLE_PLACES_API_KEY");
      if (!placesKey) return json({ ok: false, message: PHOTO_NOT_CONFIGURED_MSG });
      const itinerary = body?.itinerary;
      const theme = (body?.theme ?? "").toString().trim().slice(0, 120);
      if (!theme) return json({ ok: false, message: "清單未改名，唔知幫你搵咩題材。" });
      // most-recent-first: if the list has grown past the cap, a repeat of
      // something just added is far more likely than a repeat of the oldest
      // entry, so keep the tail (most recently added) when trimming
      const existing: string[] = Array.isArray(body?.existingTitles) ? body.existingTitles.slice(-60) : [];
      const existingNorm = existing.map(normPlaceName).filter(Boolean);
      const validDayIds = new Set((itinerary?.days ?? []).map((d: any) => d.id));
      const dayIdList = [...validDayIds].join(", ");
      // Every board-ai call is a fresh request with no memory of the last one —
      // same theme, same brief, same itinerary in, so without this the model
      // naturally writes almost the same "analysis" paragraph twice. Handing
      // back its own recent write-ups lets it recognise the repeat and either
      // add a genuinely new angle or just say so briefly instead of restating.
      const priorAnalyses: string[] = (Array.isArray(body?.priorAnalyses) ? body.priorAnalyses : [])
        .map((a: any) => String(a ?? "").trim()).filter(Boolean).slice(0, 3);
      const priorAnalysesBlock = priorAnalyses.length
        ? `\n\n你之前已經答過以下嘢：\n${priorAnalyses.map((a, i) => `(第${i + 1}次) ${a}`).join("\n")}\n**唔好再逐段重複返上面已經講過嘅要點**。如果冇新角度，analysis 就用一句講明「同之前差唔多，冇新資訊，主要係補新地點」，唔使砌返成段大同小異嘅文字；如果諗到真係新嘅重點（未講過嘅街／時段／伏位），先至寫多啲。`
        : "";

      const prompt = `${brief}\n\n用戶有個叫「${theme}」嘅心水清單。請做三樣嘢：\n\n**1) analysis（最重要）**：用2-4句廣東話講你點理解「${theme}」呢個題材，同埋針對佢哋呢個行程俾實際建議（例如擺喺邊一日最順路、有咩伏位、要唔要預約、有冇無障礙／體力上嘅考慮）。呢段會存低做紀錄一直留喺清單頂，所以要有實質內容，唔好求其。**唔可以喺呢段度指名道姓提任何具體地點**（例如「邊個邊個景點一定要去」）——用戶淨係會喺下面 candidates 見到實際加咗嘅地點，喺 analysis 度講一個名但冇出現喺 candidates，會令佢哋以為個名冇加到，其實係兩件事講漏咗。想推介邊個具體地方，一律要喺 candidates 度出返個名，唔好淨係喺 analysis 度講。${priorAnalysesBlock}\n\n**2) resources**：如果呢個題材需要實時／官方資料先準（天氣、季節情況、滙率、開放時間、車票預約），俾2-4個官方網站。你冇即時上網能力，唔好扮到自己知道最新情況，亦都唔好亂作URL，只可以俾你真係知道存在嘅當地官方網站（例如當地氣象台、政府旅遊局、鐵路公司官網、當地慣用嘅地圖app）。**絕對唔好作URL**——唔肯定個網址就唔好列，寧願少啲。唔啱題材就俾空陣列，唔好夾硬列。\n\n**3) candidates**：俾 20 個同「${theme}」相關、你認為評分高兼多人評嘅地點。\n重要：**我哋收到之後會逐個攞去 Google Places 查真實評分同人數，查唔到或者分數唔夠嘅會自動篩走**，最後只留 10 個。所以：\n- 唔好自己作評分或者評價人數（一律以 Google 為準）\n- 「kr」欄一定要填準確嘅當地語言名，因為我哋用佢去搜\n- **如果下面「已有」個list好長，即係問過幾次，請特登諗第二層次、無咁出名但真係高分嘅選擇**\n- 如果呢個題材根本唔關地點事（例如只係問天氣），candidates 可以係空陣列\n\n**如果嗰個地方係食肆（餐廳／cafe／小食店）**，請額外填低：\n- 「isFood」：true\n- 「booking」："online"、"phone"、"walkin"、"unknown" 四選一\n- 「bookingHow」：一句講點樣訂位\n- 「queueNote」：大概要排幾耐。**你冇即時資料，唔肯定就寫「唔清楚，建議出發前確認」，唔好作實體幾多分鐘**\n唔係食肆就留空或者false。\n\n**一定唔可以**同下面「已有」（呢個清單自己已經有嘅地點）重複（名稱好相似、明顯同一間舖都算）：${existing.length ? existing.join("、") : "（未有）"}\n\n下面「現有行程」入面已經有嘅地點（即係已經排咗入行程嗰啲），**唔使刻意避開**——清單同行程係獨立嘅兩樣嘢，如果個地點啱「${theme}」呢個題材，一樣可以攞嚟做 candidate。唔好因為個名已經喺行程度出現過，就唔敢再提佢。\n\n每個地點都要對照返成個行程，講低邊一日順路。dayId 只可以用以下其中一個真實 id：${dayIdList || "（冇）"}；唔啱邊日就填 null，唔好靠估。dayHint 係俾人睇嘅文字。\n\n**要寫得短**：回覆太長會俾系統截斷，然後乜都顯示唔到。analysis 最多 4 句；每個地方嘅 desc 最多 25 字、dayHint 最多 20 字、bookingHow 同 queueNote 各最多 25 字。\n\n現有行程（參考用）：\n${JSON.stringify(compactItinerary(itinerary))?.slice(0, 14000)}\n\n請只回覆一個JSON物件（唔好有其他文字、唔好用markdown code fence）：\n{"analysis":"2-4句廣東話分析同建議","resources":[{"name":"網站名","url":"https://...","note":"可以查到咩"}],"candidates":[{"title":"地點名","kr":"準確當地語言名","desc":"簡短描述","dayHint":"...","dayId":"dayX或null","isFood":true,"booking":"online","bookingHow":"...","queueNote":"..."}]}`;

      let aiText: string;
      try {
        aiText = await callGemini(apiKeys, prompt, { json: true });
      } catch (e) {
        return json({ ok: false, message: friendlyGeminiError(e) });
      }
      const parsed = parseAiJson(aiText);
      // Never surface the raw (possibly truncated/malformed) JSON text as if
      // it were a normal AI reply — that reads as garbage to the user.
      if (!parsed) return json({ ok: false, message: "🔧 AI 今次冇整到有效嘅格式，麻煩再試一次（通常第二次就得）。" });

      const clampDay = (p: any) => ({ ...p, dayId: validDayIds.has(p?.dayId) ? p.dayId : null });
      const notDup = (p: any) => !isAlreadyOnList(p?.title, p?.kr, existingNorm);
      const cands = (Array.isArray(parsed.candidates) ? parsed.candidates : []).map(clampDay).filter(notDup);

      // verified against Google, then ranked by how many people actually rated
      const verified = await verifyPlaces(cands, placesKey, 20, locationHint);
      const strong = verified.filter(v => v.rating >= 4.0 && v.ratingCount >= 200);
      const pool = strong.length >= 10 ? strong : verified.filter(v => v.rating >= 3.8);
      const topRated = pool.sort((a, b) => b.ratingCount - a.ratingCount).slice(0, 10);

      return json({
        ok: true,
        analysis: parsed.analysis ?? "",
        resources: Array.isArray(parsed.resources) ? parsed.resources.slice(0, 4) : [],
        topRated,
        checked: cands.length,
        verifiedCount: verified.length,
      });
    }

    if (action === "place-photo") {
      const placeId = (body?.placeId ?? "").toString().trim();
      const query = (body?.query ?? "").toString().trim();
      const cacheKey = placeId || query;
      if (!cacheKey) return json({ error: "Missing query or placeId" }, 400);

      const cached = await getCachedPhotos(cacheKey);
      if (cached) return json({ ok: true, photos: cached, cached: true });

      const placesKey = Deno.env.get("GOOGLE_PLACES_API_KEY");
      if (!placesKey) return json({ ok: false, message: PHOTO_NOT_CONFIGURED_MSG });

      try {
        const photos = placeId
          ? await fetchPhotosForPlaceId(placeId, placesKey)
          : await searchPlacePhotos(query, placesKey, locationHint);
        if (photos.length) await saveCachedPhotos(cacheKey, photos);
        return json({ ok: true, photos, cached: false });
      } catch (e) {
        return json({ ok: false, message: "搵相片失敗：" + String(e) });
      }
    }

    if (action === "transit") {
      const placesKey = Deno.env.get("GOOGLE_PLACES_API_KEY");
      if (!placesKey) return json({ ok: false, message: PHOTO_NOT_CONFIGURED_MSG });
      try {
        const r = await transitBetween(body?.from, body?.to, placesKey, locationHint);
        if (!r || (r as any).error) return json({ ok: false, message: (r as any)?.error || "計唔到呢兩點之間嘅交通。" });
        return json({ ok: true, mode: (r as any).mode, text: (r as any).text, route: (r as any).route || "" });
      } catch (e) {
        return json({ ok: false, message: "計交通失敗：" + String(e) });
      }
    }

    if (action === "place-rating") {
      const placesKey = Deno.env.get("GOOGLE_PLACES_API_KEY");
      if (!placesKey) return json({ ok: false, message: PHOTO_NOT_CONFIGURED_MSG });
      const placeId = (body?.placeId ?? "").toString().trim();
      const query = (body?.query ?? "").toString().trim();
      if (!placeId && !query) return json({ ok: false, message: "冇地點資料，攞唔到評分。" });
      try {
        const r = await fetchRating(placeId, query, placesKey, locationHint);
        if ((r as any).problem) return json({ ok: false, message: (r as any).problem });
        return json({ ok: true, ...r });
      } catch (e) {
        return json({ ok: false, message: "攞評分失敗：" + String(e) });
      }
    }

    if (action === "place-hours") {
      const placesKey = Deno.env.get("GOOGLE_PLACES_API_KEY");
      if (!placesKey) return json({ ok: false, message: PHOTO_NOT_CONFIGURED_MSG });
      const placeId = (body?.placeId ?? "").toString().trim();
      if (!placeId) return json({ ok: false, message: "冇地點資料，攞唔到營業時間。" });
      try {
        const weekdayText = await fetchOpeningHours(placeId, placesKey);
        if (!weekdayText) return json({ ok: true, weekdayText: null, summary: "" });
        return json({ ok: true, weekdayText, summary: summarizeHours(weekdayText) });
      } catch (e) {
        return json({ ok: false, message: "攞營業時間失敗：" + String(e) });
      }
    }

    // Plans one day, or several at once. `suggest` deliberately sweeps the whole
    // trip, which is the wrong shape when you are standing on a day (or a
    // handful of days) with gaps and want THOSE filled — and it kept proposing
    // places already booked on another day, because nothing told it to look
    // sideways. `dayIds` (array) is the general form; a lone `dayId` (string,
    // from an older client) is treated as a one-day request.
    if (action === "day-plan") {
      const brief = briefOf(body);
      if (!apiKeys.length) return json({ ok: false, message: NOT_CONFIGURED_MSG });
      const itinerary = body?.itinerary;
      const allDays = itinerary?.days ?? [];
      const dayIds: string[] = (Array.isArray(body?.dayIds) && body.dayIds.length
        ? body.dayIds
        : [body?.dayId]
      ).map((x: any) => String(x ?? "").trim()).filter(Boolean);
      if (!dayIds.length) return json({ ok: false, message: "未揀邊一日。" });
      const days = dayIds.map(id => allDays.find((d: any) => d.id === id)).filter(Boolean);
      if (!days.length) return json({ ok: false, message: "搵唔到呢幾日。" });
      const dayIdSet = new Set(days.map((d: any) => d.id));
      const want = (body?.question ?? "").toString().slice(0, 1000);

      // every place already spoken for OUTSIDE this group — the single most
      // useful thing to hand the model, since repeats are the usual failure
      const elsewhere: string[] = [];
      allDays.forEach((d: any) => {
        if (dayIdSet.has(d.id)) return;
        (d.items ?? []).forEach((i: any) => {
          if (i.kind === "stop" && i.title) elsewhere.push(`${d.id}:${i.title}`);
        });
      });
      // which hotel they sleep at each night, so "順路" means something
      const idxOf = (id: string) => allDays.findIndex((d: any) => d.id === id);
      const stayFor = (id: string) => (Array.isArray(itinerary?.stays) ? itinerary.stays : []).find((s: any) => {
        const a = idxOf(s?.from), b = idxOf(s?.to), di = idxOf(id);
        return a >= 0 && b >= 0 && di >= Math.min(a, b) && di <= Math.max(a, b);
      });

      // the flights pin the first and last day: nothing before landing,
      // nothing after it is time to head to the airport
      const fl = (Array.isArray(itinerary?.flights) ? itinerary.flights : []).filter((f: any) => f && (f.dep || f.arr));
      const firstId = allDays[0]?.id, lastId = allDays[allDays.length - 1]?.id;
      const hm = (v: any) => { const m = String(v ?? "").match(/(\d{1,2})[:：](\d{2})/); return m ? +m[1] * 60 + +m[2] : null; };
      const fmt = (n: number) => `${String(Math.floor(((n % 1440) + 1440) % 1440 / 60)).padStart(2, "0")}:${String(((n % 60) + 60) % 60).padStart(2, "0")}`;
      const flightRule = (id: string) => {
        const out = fl.find((f: any) => f.dir !== "back"), back = fl.find((f: any) => f.dir === "back");
        if (id === lastId && back && hm(back.dep) != null) {
          const leave = hm(back.dep)! - 3 * 60 - 60;
          return `呢日係最後一日，${back.dep} 喺${back.from || "機場"}起飛：要大約 ${fmt(leave)} 由市區出發去機場（國際線要早 3 個鐘到，車程約 1 個鐘）。${fmt(leave)} 之後唔好再排任何站，最後一站要喺去機場順路嘅地方，同埋要預時間返酒店攞行李。`;
        }
        if (id === firstId && out && hm(out.arr) != null) {
          return `呢日係第一日，${out.arr} 先到${out.to || "機場"}：過關攞行李再入市區要大約 2 個鐘，所以 ${fmt(hm(out.arr)! + 120)} 之前唔好排嘢，第一站最好係酒店放行李。`;
        }
        return "";
      };
      const daysBlock = days.map((day: any) => {
        const stops = (day.items ?? []).filter((i: any) => i.kind === "stop");
        return {
          dayId: day.id, date: day.date, title: day.title, desc: day.desc,
          ...(flightRule(day.id) ? { 航班限制: flightRule(day.id) } : {}),
          住嗰晚: stayFor(day.id)?.name || "",
          係咪空白: stops.length === 0,
          stops: stops.map((s: any) => ({ time: s.time, title: s.title, type: s.type })),
        };
      });
      const multi = days.length > 1;

      const stopSchema = `{"type":"normal|eat|rest","time":"約 14:00","title":"景點名","kr":"當地語言名或留空","desc":"描述","transitBefore":"例如 🚶步行約10分鐘","eatboxHtml":"","mapUrl":"地圖搜尋連結或留空","accessBadges":[{"text":"🟢 描述","cls":"badge"}],"niecepick":[],"eatMeta":[],"tip":""}`;
      const prompt = `${brief}\n\n你而家淨係負責以下 ${days.length} 日，唔好去改呢個範圍以外嘅日子：\n${days.map((d: any) => `- ${d.title}（${d.date}，${d.id}）`).join("\n")}\n\n${
        multi
          ? "**將呢幾日當一個小組一齊睇**：唔好將同一種嘢（例如同一種菜式、同一類景點）擺晒去同一日，幾日之間都唔可以重複同一個地方。"
          : ""
      }每一日入面，空白嘅就由零幫佢哋砌一日出嚟（早餐、上午景點、午餐、下午景點、晚餐，大約 4-6 個站，時間由早到晚順住排）；已經有嘢嘅就淨係補唔夠嘅位（例如冇正餐、上晝或者下晝太空、兩個站之間爭一個順路嘅點），唔好推翻佢哋已經排好嘅嘢。\n\n每日最後一個站要留意返嗰晚住邊間酒店（下面每一日嘅「住嗰晚」有講），唔好離酒店太遠。\n\n**如果呢次改動令某一日成日嘅主題都變晒**（例如將兩日成日行程對調、將成日主題由A地換做B地），**個日子個標題（title）都要跟住個新主題改**，唔可以個標題仲係講緊舊主題、但入面啲景點已經係新主題嗰啲——咁樣個標題會同實際內容對唔上。呢種情況要喺 dayTitles 度俾返新標題（格式：{"dayX":"新標題"}）。如果淨係加減個別一兩個站、成日主題冇變，dayTitles 唔使提呢個dayId。\n\n**唔可以推介以下地方**——呢啲喺呢個範圍以外嘅日子已經去緊，重複咗就白行一次：\n${elsewhere.length ? elsewhere.join("、") : "（其他日暫時未有）"}\n\n**順路規則**：同一日嘅站要集中喺一兩個相鄰嘅區，跟地理次序行，唔好兜返轉頭。每兩個站之間最好行路或者搭車 15 分鐘內。**午餐同晚餐一定要揀喺前一個站同後一個站中間、行 10 分鐘內嘅餐廳**，唔可以為咗食走去另一區再返嚟。
**飲食規則**：麵包店／咖啡店只算早餐或下午茶，唔算一餐。午餐同晚餐要係正餐。\n**無障礙／體力**：有邊個行唔到樓梯、要慢啲呢類限制寫咗喺上面背景度，揀地方同寫 accessBadges 嗰陣要當真。\n**唔好作數字**（幾多米、幾多度斜、排幾耐隊）。唔肯定就寫「建議出發前確認」。\n**time 好緊要**：系統會照你俾嘅時間插入去嗰日正確位置，所以要順住已有嘅時間排，格式「約 HH:MM」。交通時間我哋會自己向 Google 查，transitBefore 求其寫個大概就得。\n\n${days.some((d: any) => flightRule(d.id)) ? `**航班一定要跟**：${days.map((d: any) => flightRule(d.id)).filter(Boolean).join(" ")}\n\n` : ""}用戶想點：${want || "（冇特別要求，你自己睇住辦）"}\n\n**先判斷用戶想點，呢個決定成個回覆嘅方向**：\n\n**A. 如果用戶明確講咗想加啲乜**（例如「加返某區啱行嘅地方」「加多幾個XX」「加返…」「直接幫我加，唔好淨係叫我」呢類——即係講明咗想要嘅類型／地區／主題），呢個係實質新增要求，**優先於下面 B 嘅評估邏輯**：就算呢日已經有齊三餐、景點都幾多，都一定要按用戶講嘅類型/地區，喺 changes 度真係加返至少 1-3 個相關嘅站（用 add 加多一個，或者用 edit 將一個相對普通/唔啱主題嘅位換做用戶想要嘅嘢）。**「呢日已經幾滿」唔係唔加嘅理由**——用戶都話明想加，你要諗辦法擠得入去（例如壓縮返鬆嘅時段、換走一個弱嘅選擇），唔可以走去淨係做評估分析、留空 changes 交行貨。**每一間舖／每一個地點一定要係 changes 入面獨立一個 stop**——唔可以將幾間唔同嘅舖夾晒落同一個 stop 嘅 title/desc 度當一個站報數：用戶睇落去得返一張景點卡，同佢想要嘅「幾間舖」對唔上。如果用戶想要幾間舖，就出幾個獨立嘅 changes（各自一個 add，或者一個 edit 夾幾個 add），每個 stop 嘅 title 淨係一間舖嘅名，時間各自順序相隔15-20分鐘咁排。淨係喺佢哋真係同一個地址、同一座建築入面（例如同一座商場嘅幾間專櫃）先可以合併做一個站，喺 desc 度提返入面有邊幾間。\n\n**B. 如果用戶條問題純粹係想你評估／檢查**（例如問「順唔順」「岩唔啱」「使唔使改」「路線得唔得」，並冇講明想加咩），你要當真去睇：時間排序啱唔啱、有冇撞期、兩個站之間係咪順路定係要行返轉頭、住嗰晚間酒店遠唔遠。**notes 一定要直接回應返嗰條問題**（例如：邊度覺得順、邊度覺得繞遠咗、邊兩個站順序建議調轉），唔可以避開條問題唔答、淨係報告你加咗咩。如果檢查完覺得依家排法已經幾好、冇乜好改，**changes 可以係空陣列 []**——但呢個做法淨係用喺呢種純評估嘅情況，唔可以攞嚟迴避 A 嗰種明確嘅新增要求。\n\n呢幾日而家嘅內容：\n${JSON.stringify(daysBlock).slice(0, 9000)}\n\n其他日子概況（只係俾你避開重複同睇路線走向）：\n${JSON.stringify(compactItinerary(itinerary))?.slice(0, 9000)}\n\n請只回覆一個JSON物件（唔好有其他文字、唔好用markdown code fence）：\n{"notes":"廣東話回覆——case A（有講明想加咩）1-2句講你加咗咩就夠；case B（純評估）要有實際內容咁答返（3-6句都得，唔好淨得一句交行貨）","changes":[{"dayId":"${days[0].id}","op":"add","matchTitle":null,"stop":${stopSchema},"reason":"廣東話講點解"}],"dayTitles":{}}\nop 只可以用 "add"（新增）或者 "edit"（改現有嘅，matchTitle 照抄全個 title）。唔好用 "remove"。changes 冇嘢就俾空陣列 []，唔好為交行貨夾硬諗一個。dayId 一定要係以下其中一個：${[...dayIdSet].join("、")}。dayTitles 冇需要改就俾空物件 {}，key 一定要係上面嘅 dayId，value 係新標題（最多 16 字）。`;

      let aiText: string;
      try {
        aiText = await callGemini(apiKeys, prompt, { json: true, timeoutMs: 60000, budgetMs: 110000, models: [PLAN_MODEL, getTextModel(), ...fallbackModels()] });
      } catch (e) {
        return json({ ok: false, message: friendlyGeminiError(e) });
      }
      const parsed = parseAiJson(aiText);
      if (!parsed || !Array.isArray(parsed.changes)) {
        return json({ ok: false, message: "🔧 AI 今次冇整到有效嘅建議格式，麻煩再試一次（通常第二次就得）。" });
      }
      // the model was told to stay within this group; enforce it rather than
      // trust it — a change naming a day outside the request must not slip through
      const changes = parsed.changes
        .filter((c: any) => (c?.op === "add" || c?.op === "edit") && dayIdSet.has(c?.dayId));
      // same guard for the day-title renames: only the days actually in scope,
      // and only non-empty strings — a swap that leaves the old theme in the
      // header is exactly the "changes applied but title still says the old
      // day" bug this is here to fix.
      const dayTitlesRaw = parsed.dayTitles && typeof parsed.dayTitles === "object" ? parsed.dayTitles : {};
      const dayTitles: Record<string, string> = {};
      for (const [id, title] of Object.entries(dayTitlesRaw)) {
        if (!dayIdSet.has(id)) continue;
        const t = String(title ?? "").trim().slice(0, 40);
        if (t) dayTitles[id] = t;
      }
      const placesKey = Deno.env.get("GOOGLE_PLACES_API_KEY");
      const { changes: liveChanges, droppedCount } = await dropPermanentlyClosed(changes, placesKey, locationHint);
      const notes = droppedCount
        ? `${parsed.notes ?? ""}（幫你篩走咗 ${droppedCount} 個 Google 話已經永久結業嘅推介）`.trim()
        : (parsed.notes ?? "");
      return json({ ok: true, notes, changes: liveChanges, dayTitles });
    }

    // Free-form sections for the home page ("手信買咩好", "換錢攻略"…). The page
    // used to have a fixed set of panels baked into the markup, so anything the
    // family wanted to keep together that wasn't 天氣/穿搭 had nowhere to live.
    if (action === "make-section") {
      const brief = briefOf(body);
      if (!apiKeys.length) return json({ ok: false, message: NOT_CONFIGURED_MSG });
      const topic = (body?.topic ?? "").toString().trim().slice(0, 200);
      if (!topic) return json({ ok: false, message: "未講低想開咩題目。" });
      const itinerary = body?.itinerary;
      const prompt = `${brief}\n\n幫佢哋喺行程主頁開一個新 section，題目係「${topic}」。\n\n寫成一份佢哋出發前／喺當地真係用得着嘅筆記：\n- 6 至 10 條重點，每條一行，唔好過 40 字，可以喺開頭用一個 emoji\n- 講得實在啲（買咩、去邊度買、幾錢上落、幾時做、要注意乜），唔好講廢話同客套說話\n- **唔好作數字或者價錢**如果你唔肯定；唔肯定就寫「出發前 check 返」\n- 如果呢個題目要實時／官方資料先準（天氣、季節情況、滙率、車票），喺 links 度俾 1-3 個官方網站，唔好亂作 URL\n- 全部用廣東話（香港口語）\n\n佢哋個行程概況（參考，唔使覆述）：\n${JSON.stringify(compactItinerary(itinerary))?.slice(0, 8000)}\n\n請只回覆一個JSON物件（唔好有其他文字、唔好用markdown code fence）：\n{"title":"section 標題（短，最多 10 字）","icon":"一個 emoji","sub":"一句副標題","lines":["重點一","重點二"],"links":[{"name":"網站名","url":"https://..."}]}`;
      let aiText: string;
      try {
        aiText = await callGemini(apiKeys, prompt, { json: true });
      } catch (e) {
        return json({ ok: false, message: friendlyGeminiError(e) });
      }
      const parsed = parseAiJson(aiText);
      if (!parsed || !Array.isArray(parsed.lines)) {
        return json({ ok: false, message: "🔧 AI 今次冇整到有效嘅格式，麻煩再試一次（通常第二次就得）。" });
      }
      return json({
        ok: true,
        section: {
          title: (parsed.title ?? topic).toString().slice(0, 40),
          icon: (parsed.icon ?? "📌").toString().slice(0, 4),
          sub: (parsed.sub ?? "").toString().slice(0, 120),
          lines: parsed.lines.map((l: any) => String(l).slice(0, 200)).slice(0, 12),
          links: (Array.isArray(parsed.links) ? parsed.links : [])
            .filter((l: any) => /^https?:\/\//.test(l?.url ?? ""))
            .map((l: any) => ({ name: String(l.name ?? l.url).slice(0, 60), url: String(l.url).slice(0, 300) }))
            .slice(0, 3),
        },
      });
    }

    if (action === "place-search") {
      const query = (body?.query ?? "").toString().trim();
      if (!query) return json({ ok: true, places: [] });

      const placesKey = Deno.env.get("GOOGLE_PLACES_API_KEY");
      if (!placesKey) return json({ ok: false, message: PHOTO_NOT_CONFIGURED_MSG });

      try {
        const places = await searchPlaces(query, placesKey, locationHint);
        return json({ ok: true, places });
      } catch (e) {
        return json({ ok: false, message: "搜尋地點失敗：" + String(e) });
      }
    }

    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
}
