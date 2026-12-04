// 加地點 → AI 建議 with 淨係百名店: when the 百名店 look comes back empty
// (Google's search busy or used up), the sheet shows well-rated places
// nearby and says why, instead of spinning and then showing nothing.
//
//   node tests/hyakufallback.js        (needs a static server on :8799)
const { chromium } = require('playwright');
const { snap: base } = require('./fixture.js');
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c){ pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  → ' + JSON.stringify(x) : '')); } };

(async () => {
  const snap = JSON.parse(JSON.stringify(base));
  snap.meta.destinationLocal = '大阪'; snap.meta.title = '大阪行程';
  const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  async function run(hyakuReply){
    const p = await (await b.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 900 } })).newPage();
    const errs = []; p.on('pageerror', e => errs.push(e.message));
    const calls = [];
    await p.route('**/rest/v1/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
    await p.route('**/rest/v1/itinerary_versions**', r => r.request().method() === 'POST' ? r.fulfill({ status: 201, body: '[]' })
      : r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 1, created_at: '2026-09-20T00:00:00Z', edited_by: 'x', source: 'seed', summary: 's', snapshot: snap, has_snapshot: true }]) }));
    await p.route('**/functions/v1/**', r => {
      const body = JSON.parse(r.request().postData() || '{}'); calls.push(body.mode || body.action);
      const J = o => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(o) });
      if (body.mode === 'hyakumeiten') return J(hyakuReply);
      if (body.action === 'place-search') return J({ places: [{ name: body.query, placeId: 'pH', lat: 37.5800, lng: 126.9800, rating: 4.4, ratingCount: 900 }] });
      if (body.mode === 'suggest-add') return J({ ok: true, ranked: true, places: [{ name: '普通の店', name_zh: '附近好評餐廳', placeId: 'pN', lat: 37.579, lng: 126.98, rating: 4.3, ratingCount: 2000, walk: 5, nearName: '景福宮', what: '附近好評' }] });
      return J({ ok: true });
    });
    await p.route('**tile**', r => r.abort());
    await p.goto('http://localhost:8799/trip.html?trip=1', { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(1300);
    await p.evaluate(() => document.querySelector('[data-go="day2"]').click()); await p.waitForTimeout(700);
    await p.locator('[data-insert="2"]').click(); await p.waitForTimeout(400);
    await p.locator('[data-instab="ai"]').click();
    await p.locator('[data-po-flag="hyaku"]').click();
    await p.locator('#ins-go').click();
    await p.waitForSelector('.sugcard', { timeout: 15000 }).catch(() => {});
    await p.waitForTimeout(500);
    const t = await p.locator('#ins-nearres').innerText();
    return { p, errs, calls, t };
  }
  console.log('\nA. 百名店搵唔到：改顯示附近評分高嘅，講明點解');
  {
    const { p, errs, calls, t } = await run({ ok: false, message: 'Google 搜尋塞車' });
    ok('有餐廳出到', /附近好評餐廳/.test(t), t.slice(0, 300));
    ok('講明百名店今次搵唔到', /百名店今次搵唔到/.test(t), t.slice(0, 300));
    ok('真係用咗普通搜尋', calls.includes('suggest-add'));
    ok('冇 JS error', !errs.length, errs);
    await p.close();
  }
  console.log('\nB. 冇得搜尋、AI 記得嘅百名店：講明核實過位置');
  {
    const { p, errs, t } = await run({ ok: true, recalled: true, places: [{ name_jp: '麺屋 一燈', name_zh: '麵屋一燈', genre: 'ラーメン', award: '百名店 2025 ラーメン', area: '北村', day: 2, why: '濃厚雞湯' }] });
    ok('百名店出到', /麵屋一燈/.test(t), t.slice(0, 300));
    ok('講明係 AI 記得、核實過', /AI 記得嘅百名店/.test(t), t.slice(0, 300));
    ok('冇 JS error', !errs.length, errs);
    await p.close();
  }
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
