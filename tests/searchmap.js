// 加地點 → 自己搵: the results come with a small map of the whole trip
// (every stop a dot in its day's colour, the results numbered pins), and a
// result near another day's stop says so, with a button to add it there.
//
//   node tests/searchmap.js        (needs a static server on :8799;
//   the map part needs npm install --no-save leaflet@1.9.4)
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { snap } = require('./fixture.js');
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c){ pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  → ' + JSON.stringify(x) : '')); } };
const LF = path.join(__dirname, '..', 'node_modules', 'leaflet', 'dist');
const haveLeaflet = fs.existsSync(path.join(LF, 'leaflet.js'));
const PLACES = [
  { placeId: 'pBUK', name: '北村咖啡', lat: 37.5829, lng: 126.9838, meters: 300, rating: 4.4, ratingCount: 120 },
  { placeId: 'pMD', name: '明洞咖啡', lat: 37.5638, lng: 126.9846, meters: 2100, rating: 4.1, ratingCount: 80 },
  { placeId: 'pFAR', name: '江南咖啡', lat: 37.4979, lng: 127.0276, meters: 9500, rating: 4.0, ratingCount: 30 },
];

(async () => {
  const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const p = await (await b.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 900 } })).newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  const saved = [];
  if (haveLeaflet){
    await p.route('**/unpkg.com/leaflet@1.9.4/dist/leaflet.js', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: fs.readFileSync(path.join(LF, 'leaflet.js')) }));
    await p.route('**/unpkg.com/leaflet@1.9.4/dist/leaflet.css', r => r.fulfill({ status: 200, contentType: 'text/css', body: fs.readFileSync(path.join(LF, 'leaflet.css')) }));
  }
  await p.route('**/rest/v1/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await p.route('**/rest/v1/itinerary_versions**', r => {
    if (r.request().method() === 'POST'){ try { saved.push(JSON.parse(r.request().postData())); } catch (_){}
      return r.fulfill({ status: 201, contentType: 'application/json', body: '[]' }); }
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 1, created_at: '2026-09-20T00:00:00Z',
      edited_by: 'x', source: 'seed', summary: 's', snapshot: snap, has_snapshot: true }]) });
  });
  await p.route('**/functions/v1/**', r => {
    let body = {}; try { body = JSON.parse(r.request().postData() || '{}'); } catch (_){}
    const j = o => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(o) });
    if (body.mode === 'near-search') return j({ ok: true, places: PLACES });
    return j({ ok: true });
  });
  await p.route('**tile**', r => r.abort());
  await p.goto('http://localhost:8799/trip.html?trip=1', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(1200);
  await p.evaluate(() => document.querySelector('[data-go="day2"]').click()); await p.waitForTimeout(800);
  const last = () => { const x = [...saved].reverse().find(v => v.snapshot); return x && x.snapshot; };

  // after 北村韓屋村 (the second stop)
  await p.locator('[data-insert="2"]').click(); await p.waitForTimeout(600);
  await p.fill('#ins-q', '咖啡'); await p.waitForTimeout(1500);
  const rows = p.locator('#ins-res .nearrow');
  ok('有三個結果，每個有號碼', await rows.count() === 3 && /^1/.test((await rows.first().locator('.nr-num').innerText()).trim()));
  const md = rows.filter({ hasText: '明洞咖啡' });
  ok('近另一日嘅地點會講係邊日', /D1 都順路/.test(await md.innerText()) && /明洞餃子/.test(await md.innerText()), await md.innerText());
  ok('有「加去 D1」掣', await md.locator('[data-pickday]').count() === 1 && /加去 D1/.test(await md.locator('[data-pickday]').innerText()));
  ok('今日附近嘅唔會重複講', await rows.filter({ hasText: '北村咖啡' }).locator('.nr-day').count() === 0);
  ok('好遠嘅唔會亂講順路', await rows.filter({ hasText: '江南咖啡' }).locator('.nr-day').count() === 0);

  if (haveLeaflet){
    ok('結果上面有成個行程嘅地圖', await p.locator('#ins-res .ism .leaflet-container').count() === 1);
    ok('行程每個地點一粒色點', await p.locator('#ins-res .ism-dot').count() === 6, await p.locator('#ins-res .ism-dot').count());
    ok('結果係有號碼嘅 pin', await p.locator('#ins-res .ism-pin').count() === 3);
    ok('有日子顏色對照', /D1/.test(await p.locator('.ism-key').innerText()) && /D2/.test(await p.locator('.ism-key').innerText()));
    await p.locator('#ins-res .ism-pin', { hasText: '2' }).click(); await p.waitForTimeout(400);
    ok('撳 pin 會指出係邊個結果', await p.locator('[data-row="q1"].flashrow').count() === 1);
    await p.locator('#ins-res .ism').screenshot({ path: '/tmp/claude-0/searchmap.png' });
  } else console.log('  (冇 leaflet，跳過地圖部分)');

  await md.locator('[data-pickday]').click(); await p.waitForTimeout(1800);
  const d1 = (last() || { days: [] }).days[0];
  const t = d1 ? d1.items.filter(i => i.kind === 'stop').map(i => i.title) : [];
  ok('加咗去 D1，放喺明洞餃子後面', t.indexOf('明洞咖啡') === t.indexOf('明洞餃子') + 1, t);
  ok('D2 冇加到', !(last().days[1].items.some(i => i.title === '明洞咖啡')));
  ok('轉咗去 D1 睇', await p.evaluate(() => !!document.querySelector('[data-go="day1"][aria-selected="true"]')));
  ok('冇 JS 錯誤', errs.length === 0, errs);
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
