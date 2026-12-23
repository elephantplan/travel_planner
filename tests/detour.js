// 唔順路: a meal far out of the way between two stops shows under 要留意 with
// a button that looks for one nearby; a short walk is not flagged; and
// 順路可以去埋 only lists places a short walk away.
//
//   node tests/detour.js        (needs a static server on :8799)
const { chromium } = require('playwright');
const { snap: base } = require('./fixture.js');
const snap = JSON.parse(JSON.stringify(base));
const items = snap.days[1].items;
const at = items.findIndex(i => i.title === '北村韓屋村');
// lunch in Gangnam between 景福宮 and 北村 (both in Jongno)
items.splice(at, 0, { kind: 'stop', title: '江南烤肉', type: 'eat', time: '約 12:00', lat: 37.4979, lng: 127.0276, placeId: 'pFar' });
snap.review = { at: '2026-10-08T00:00:00Z', sig: 'x', summary: 's', passes: [], tips: [], nearby: [
  { day: 'day2', near: '景福宮', name: '近嘅茶室', kr: '', kind: 'eat', why: '', placeId: 'pA', lat: 37.5800, lng: 126.9780, meters: 300 },
  { day: 'day2', near: '景福宮', name: '遠嘅甜品', kr: '', kind: 'eat', why: '', placeId: 'pB', lat: 37.5700, lng: 126.9900, meters: 1600 }] };
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c){ pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  → ' + JSON.stringify(x) : '')); } };
(async () => {
  const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const p = await (await b.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } })).newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.route('**/rest/v1/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await p.route('**/rest/v1/itinerary_versions**', r => r.request().method() === 'POST' ? r.fulfill({ status: 201, contentType: 'application/json', body: '[]' })
    : r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 1, created_at: '2026-09-20T00:00:00Z', edited_by: 'x', source: 'seed', summary: 's', snapshot: snap, has_snapshot: true }]) }));
  await p.route('**/functions/v1/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }));
  await p.route('**tile**', r => r.abort());
  await p.goto('http://localhost:8799/trip.html?trip=1', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(1500);
  await p.evaluate(() => document.querySelector('[data-go="day2"]').click()); await p.waitForTimeout(600);
  ok('日頂有「要留意」', await p.locator('#dayissues').count() === 1);
  await p.locator('#dayissues').click(); await p.waitForTimeout(300);
  const txt = await p.locator('.sheet .issues').innerText();
  ok('講明午餐唔順路、兜幾遠', /江南烤肉/.test(txt) && /唔順路：要由「景福宮」兜 \d+\.\d 公里先去「北村韓屋村」/.test(txt), txt);
  ok('有「換一間近啲嘅」', /換一間近啲嘅/.test(txt));
  ok('其他站唔會亂報唔順路', !/景福宮[\s\S]*唔順路[\s\S]*景福宮/.test(txt) && (txt.match(/唔順路/g) || []).length === 1, txt);
  const asked = [];
  await p.route('**/functions/v1/**', r => { let body = {}; try { body = JSON.parse(r.request().postData() || '{}'); } catch (_){} asked.push(body);
    r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body.mode === 'suggest-add' ? { ok: true, places: [], ranked: true } : { ok: true }) }); });
  await p.locator('.sheet .issue', { hasText: '江南烤肉' }).locator('[data-fix]').click(); await p.waitForTimeout(500);
  ok('開到換餐廳', /換「江南烤肉」/.test(await p.locator('.sheet h3').innerText()));
  await p.locator('#sw-go').click(); await p.waitForTimeout(1200);
  const sa = asked.find(c => c.mode === 'suggest-add');
  ok('喺景福宮同北村之間搵，唔係喺江南', sa && sa.points.length === 2 && sa.points.every(pt => pt.lat > 37.57), sa && sa.points);
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);
  const box = await p.locator('.rv-day-box').innerText().catch(() => '');
  ok('順路可以去埋淨係出行幾分鐘嘅', /近嘅茶室/.test(box) && !/遠嘅甜品/.test(box), box);
  ok('冇 JS 錯誤', errs.length === 0, errs);
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
