// The less-is-more layout: each place on a day is one line (tap it for the
// full card), 問 AI opens with the box at the top and small suggestions,
// and the bottom bar is 今日／地圖／問 AI／全部功能 with everything else
// in one sheet.
//
//   node tests/layout.js        (needs a static server on :8799)
const { chromium } = require('playwright');
const { snap } = require('./fixture.js');
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c){ pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  → ' + JSON.stringify(x) : '')); } };

(async () => {
  const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const p = await (await b.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } })).newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  const cur = JSON.parse(JSON.stringify(snap));
  const kb = cur.days[1].items.find(i => i.title === '景福宮'); kb.rating = 4.6; kb.ratingCount = 9000; kb.photoUrl = 'http://localhost:8799/icons/icon-v2.svg';
  await p.route('**/rest/v1/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await p.route('**/rest/v1/itinerary_versions**', r => r.request().method() === 'POST' ? r.fulfill({ status: 201, body: '[]' })
    : r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 1, created_at: '2026-09-20T00:00:00Z', edited_by: 'x', source: 'seed', summary: 's', snapshot: cur, has_snapshot: true }]) }));
  await p.route('**/functions/v1/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }));
  await p.route('**tile**', r => r.abort());
  await p.goto('http://localhost:8799/trip.html?trip=1', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(1300);
  await p.evaluate(() => document.querySelector('[data-go="day2"]').click()); await p.waitForTimeout(600);

  console.log('\nA. 地點卡一行');
  const rows = p.locator('.stopcard.compact');
  ok('每個地點一行', await rows.count() === 3, await rows.count());
  const first = await rows.first().innerText();
  ok('一行有名同評分', /景福宮/.test(first) && /4\.6/.test(first), first);
  ok('一行有導航', await rows.first().locator('a.sc-nav[href*="google.com/maps/dir"]').count() === 1);
  ok('一行冇其他掣', await rows.first().locator('.stopfoot, .maplink, [data-open]').count() === 0);
  await rows.first().locator('.sc-row').click(); await p.waitForTimeout(300);
  ok('撳一下展開成張卡', await p.locator('.stopcard:not(.compact)').count() >= 1 && await p.locator('.stopcard:not(.compact) .stopfoot').count() >= 1);
  ok('展開咗有收埋', await p.locator('.sc-fold').count() === 1);
  await p.locator('.sc-fold').click(); await p.waitForTimeout(300);
  ok('收埋返一行', await p.locator('.stopcard.compact').count() === 3);
  ok('冇咗落雨版', await p.locator('#rainplan').count() === 0);

  console.log('\nB. 問 AI：建議喺上面，打字格黐住底');
  await p.locator('#btn-ai').click(); await p.waitForTimeout(400);
  const order = await p.evaluate(() => { const s = document.querySelector('.sheet'); const q = s.querySelector('#ai-q'), t = s.querySelector('.aitiles'); return q && t ? !!(q.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING) : null; });
  ok('建議喺打字格上面', order === false, order);
  ok('打字格黐住視窗底', await p.evaluate(() => getComputedStyle(document.querySelector('.ask-top')).position === 'sticky'));
  ok('冇咗長說明', !/好似同秘書講嘢咁/.test(await p.locator('.sheet').innerText()));
  ok('建議係一排細掣', await p.locator('.sheet .aitile').count() >= 5);
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);

  console.log('\nC. 底部 bar 同全部功能');
  ok('底部係今日／地圖／問 AI／全部功能', (await p.locator('.dock .dockbtn:visible').allInnerTexts()).map(x => x.trim()).join('|') === '今日|地圖|問 AI|全部功能');
  ok('頂部冇咗字大細同主題掣', await p.locator('#btn-text:visible, #btn-theme:visible').count() === 0);
  await p.locator('#btn-all').click(); await p.waitForTimeout(300);
  const all = await p.locator('.sheet').innerText();
  ok('全部功能分類列晒', ['行程', '資料', '設定', '加地點', '酒店', '旅行資料', '改動紀錄', '顯示設定'].every(w => all.includes(w)), all.slice(0, 300));
  await p.locator('[data-all="display"]').click(); await p.waitForTimeout(300);
  await p.locator('[data-disp="cards"]').click(); await p.waitForTimeout(300);
  ok('可以轉做詳細地點卡', await p.locator('.stopcard.compact').count() === 0 && await p.locator('.stopcard .stopfoot').count() >= 1);
  await p.locator('#btn-all').click(); await p.waitForTimeout(300);
  await p.locator('[data-all="stays"]').click(); await p.waitForTimeout(500);
  ok('撳酒店去住宿頁', await p.evaluate(() => !!document.querySelector('[data-go="stays"][aria-selected="true"]')));
  await p.locator('#btn-map').click(); await p.waitForTimeout(500);
  ok('地圖：打開全屏地圖，有每個地點嘅卡', await p.locator('.mx').count() === 1 && await p.locator('.mx-card').count() >= 3, await p.locator('.mx-card').count());
  await p.locator('.mx-close').click(); await p.waitForTimeout(200);
  ok('閂到全屏地圖', await p.locator('.mx').count() === 0);
  ok('冇 JS error', !errs.length, errs);
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
