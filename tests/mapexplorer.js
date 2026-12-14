// The full-screen map: 地圖 opens a map over the whole screen with a named
// pin per place and the places as cards along the bottom. Swiping the cards
// moves the map to that pin; tapping a pin brings its card up; the day chips
// switch day; the hotel card comes last.
//
//   node tests/mapexplorer.js        (needs a static server on :8799)
// Leaflet is served from node_modules when it is installed there
// (npm install --no-save leaflet@1.9.4); without it only the cards are checked.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { snap } = require('./fixture.js');
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c){ pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  → ' + JSON.stringify(x) : '')); } };
const LF = path.join(__dirname, '..', 'node_modules', 'leaflet', 'dist');
const haveLeaflet = fs.existsSync(path.join(LF, 'leaflet.js'));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

(async () => {
  const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const p = await (await b.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } })).newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  const tiles = []; p.on('request', r => { if (/\.png$/.test(r.url()) && /tile|basemap/.test(r.url())) tiles.push(r.url()); });
  if (haveLeaflet){
    await p.route('**/unpkg.com/leaflet@1.9.4/dist/leaflet.js', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: fs.readFileSync(path.join(LF, 'leaflet.js')) }));
    await p.route('**/unpkg.com/leaflet@1.9.4/dist/leaflet.css', r => r.fulfill({ status: 200, contentType: 'text/css', body: fs.readFileSync(path.join(LF, 'leaflet.css')) }));
  }
  await p.route('**/tile.openstreetmap.org/**', r => r.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
  await p.route('**/rest/v1/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await p.route('**/rest/v1/itinerary_versions**', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 1, created_at: '2026-09-20T00:00:00Z', edited_by: 'x', source: 'seed', summary: 's', snapshot: snap, has_snapshot: true }]) }));
  await p.route('**/functions/v1/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }));
  await p.goto('http://localhost:8799/trip.html?trip=1'); await p.waitForTimeout(1500);
  await p.evaluate(() => document.querySelector('[data-go="day2"]').click()); await p.waitForTimeout(500);
  await p.locator('#btn-map').click(); await p.waitForTimeout(1200);

  console.log('\nA. 打開');
  ok('全屏地圖蓋住成個畫面', await p.evaluate(() => { const r = document.querySelector('.mx').getBoundingClientRect(); return r.top === 0 && r.left === 0 && r.width === innerWidth && r.height === innerHeight; }));
  ok('開喺而家睇緊嗰日', await p.locator('.mx-day.on').innerText() === 'D2');
  const cards = await p.locator('.mx-card b').allInnerTexts();
  ok('第一張卡係第 1 個地點', /^1\. 景福宮/.test(cards[0]), cards);
  ok('酒店卡排最後', /酒店/.test(cards[cards.length - 1]) && !/^\d/.test(cards[cards.length - 1]), cards);
  ok('第一張卡亮住', await p.locator('.mx-card').first().evaluate(c => c.classList.contains('on')));
  ok('每張卡有 Google 地圖掣', await p.locator('.mx-card a.mx-go[href*="google.com/maps"]').count() === cards.length);
  ok('掣係打開個地方，唔係導航', await p.locator('.mx-card a.mx-go[href*="/maps/dir/"]').count() === 0 && await p.locator('.mx-card a.mx-go[href*="/maps/search/"]').count() >= 1);
  ok('冇打橫走位', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (haveLeaflet){
    ok('每個地點有個寫住名嘅 pin', await p.locator('.mx-pin').count() === cards.length);
    ok('底圖用 OpenStreetMap（唔使 key）', tiles.length > 0 && tiles.every(u => /tile\.openstreetmap\.org/.test(u)), tiles.slice(0, 2));
    const overlap = await p.evaluate(() => { const r = [...document.querySelectorAll('.mx-pin span:not(.hide)')].map(s => s.getBoundingClientRect());
      return r.some((a, i) => r.some((b, j) => j > i && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top)); });
    ok('啲名唔會疊埋', !overlap);
    ok('亮住嘅 pin 同第一張卡一樣', /^1\. 景福宮/.test(await p.locator('.mx-pin.on span').innerText()));
  }

  console.log('\nB. 左右碌');
  await p.evaluate(() => { const c = document.querySelector('#mx-cards'); c.scrollTo({ left: c.scrollWidth, behavior: 'instant' }); });
  await p.waitForTimeout(900);
  ok('碌到尾，最後張卡亮', await p.locator('.mx-card').last().evaluate(c => c.classList.contains('on')));
  if (haveLeaflet){
    ok('地圖跟住去酒店 pin', await p.locator('.mx-pin.on.hotel').count() === 1);
    // the map has flown to the hotel, so pin 2 may be off screen: tap it directly
    await p.evaluate(() => document.querySelectorAll('.mx-pin')[1].click()); await p.waitForTimeout(900);
    ok('撳 pin，佢張卡亮返', await p.locator('.mx-card').nth(1).evaluate(c => c.classList.contains('on')));
  }

  console.log('\nC. 轉日子同閂');
  await p.locator('[data-mxday="day1"]').click(); await p.waitForTimeout(600);
  ok('轉 Day 1 換晒卡', await p.locator('.mx-day.on').innerText() === 'D1' && !(await p.locator('.mx-card b').allInnerTexts()).some(t => /景福宮/.test(t)));
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);
  ok('Esc 閂到', await p.locator('.mx').count() === 0 && await p.evaluate(() => document.body.style.overflow === ''));

  console.log('\nD. 日子頁嘅地圖');
  await p.evaluate(() => document.querySelector('[data-go="day2"]').click()); await p.waitForTimeout(600);
  ok('日子頁有張細地圖，冇咗收埋／打開掣', await p.locator('#daymap').count() === 1 && await p.locator('#maptoggle').count() === 0);
  if (haveLeaflet){
    ok('細地圖用同一款 pin，有號碼', (await p.locator('#daymap .dm-pin b').allInnerTexts()).filter(Boolean).join(',') === '1,2,3', await p.locator('#daymap .dm-pin b').allInnerTexts());
    const box = await p.locator('#daymap').boundingBox();
    ok('細地圖唔會太高', box.height <= 200, box.height);
  }
  await p.locator('#daymap').click(); await p.waitForTimeout(900);
  ok('撳細地圖開全屏，直接係嗰日', await p.locator('.mx').count() === 1 && await p.locator('.mx-day.on').innerText() === 'D2');
  await p.locator('.mx-close').click(); await p.waitForTimeout(200);
  ok('閂返全屏仲喺嗰日', await p.locator('.mx').count() === 0 && await p.locator('#daymap').count() === 1);
  ok('冇 JS error', !errs.length, errs);
  if (!haveLeaflet) console.log('  (冇 node_modules/leaflet，pin 嘅檢查跳咗)');
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
