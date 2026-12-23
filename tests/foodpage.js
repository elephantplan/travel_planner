// 食咩總覽: every meal of the trip on one page — each day's meals by time,
// what kind, how often each kind comes up (and back to back), and which
// day has no lunch or dinner yet, with a button to find one.
//
//   node tests/foodpage.js        (needs a static server on :8799)
const { chromium } = require('playwright');
const { snap: base } = require('./fixture.js');
const snap = JSON.parse(JSON.stringify(base));
const E = (title, time, cuisine) => ({ kind: 'stop', title, time, type: 'eat', cuisine });
snap.days[0].items = snap.days[0].items.filter(i => i.title !== '明洞餃子').concat([E('明洞餃子', '約 19:00', '餃子')]);
snap.days[1].items = snap.days[1].items.map(i => i.title === '南山塔 韓牛燒肉' ? { ...i, type: 'eat', cuisine: '燒肉', time: '約 19:00' } : i);
snap.days[0].items = snap.days[0].items.map(i => i.title === '明洞餃子' ? { ...i, photoUrl: 'https://example.com/p.jpg' } : i);
snap.days[2].items = [{ kind: 'stop', title: '聖水洞咖啡街', time: '約 10:00' }, E('廣藏市場', '約 12:30', '市場小食'), { kind: 'stop', title: '東大門', time: '約 15:00' }, E('麻浦燒肉', '約 19:30', '燒肉')];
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
  await p.evaluate(() => document.querySelector('[data-go="overview"]').click()); await p.waitForTimeout(300);
  ok('總覽有「食咩總覽」', await p.locator('[data-go-food]').count() === 1);
  await p.locator('[data-go-food]').click(); await p.waitForTimeout(400);
  const txt = await p.locator('#app').innerText();
  const ics = await p.$$eval('.fd-ic', els => els.map(e => e.tagName === 'IMG' ? 'img' : (e.querySelector('svg') ? 'svg' : 'empty')));
  ok('每間餐廳都有相或者圖示', ics.length && !ics.includes('empty'), ics);
  ok('有相嘅就顯示相', ics.includes('img'), ics);
  ok('開到食咩總覽', /食咩總覽/.test(txt) && /排咗 4 餐/.test(txt), txt.slice(0, 200));
  ok('統計類型同次數', /燒肉×2/.test(txt.replace(/\s/g, '')) && /D2、D3/.test(txt), txt);
  ok('連續兩日同一類型會提', /燒肉 連續兩日都有/.test(txt));
  ok('按時間分早午晚', /D3[\s\S]*午餐[\s\S]*廣藏市場[\s\S]*晚餐[\s\S]*麻浦燒肉/.test(txt));
  ok('中間嗰日冇午餐會講，有掣搵', /D2 未有午餐/.test(txt) && await p.locator('[data-fdadd="day2|lunch"]').count() === 1);
  await p.locator('[data-fdadd="day2|lunch"]').click(); await p.waitForTimeout(500);
  ok('撳「搵間午餐」開加地點（餐廳）', /加地點/.test(await p.locator('.sheet h3').innerText()) && await p.evaluate(() => !!document.querySelector('[data-go="day2"][aria-selected="true"]')));
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);
  await p.locator('#btn-all').click(); await p.waitForTimeout(200);
  ok('全部功能都有', await p.locator('[data-all="food"]').count() === 1);
  await p.locator('[data-all="food"]').click(); await p.waitForTimeout(300);
  await p.locator('.fd-eat', { hasText: '明洞餃子' }).click(); await p.waitForTimeout(400);
  ok('撳一間就去嗰日', await p.evaluate(() => !!document.querySelector('[data-go="day1"][aria-selected="true"]')));
  ok('冇 JS 錯誤', errs.length === 0, errs);
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
