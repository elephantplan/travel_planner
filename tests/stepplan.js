// AI 諗行程 one stop at a time: what next and what kind, how long, then a
// few real places near where the day is, with the walk and which other day
// passes close by; pick one and it goes in with its time, then the next.
// The last day stops in time for the flight.
//
//   node tests/stepplan.js        (needs a static server on :8799)
const { chromium } = require('playwright');
const { snap: base } = require('./fixture.js');
const snap = JSON.parse(JSON.stringify(base));
snap.flights = [{ dir: 'back', no: 'CX411', from: 'ICN', to: 'HKG', date: '2026-10-25', dep: '18:00', arr: '21:00' }];
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c){ pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  → ' + JSON.stringify(x) : '')); } };
const NEAR = {
  eat: [
    { placeId: 'pB1', name: '明洞早餐店', lat: 37.5640, lng: 126.9830, rating: 4.3, ratingCount: 210, what: '粥同韓式早餐' },
    { placeId: 'pB2', name: '景福宮旁邊早餐', lat: 37.5790, lng: 126.9765, rating: 4.5, ratingCount: 90, what: '近景福宮' },
    { placeId: 'pB3', name: '遠啲嘅早餐', lat: 37.5550, lng: 126.9700, rating: 4.0, ratingCount: 50, what: '' }],
  see: [{ placeId: 'pS1', name: '明洞大聖堂', lat: 37.5633, lng: 126.9873, rating: 4.6, ratingCount: 900, what: '行兩步' }],
};
(async () => {
  const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const p = await (await b.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } })).newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  const saved = [], asked = [];
  await p.route('**/rest/v1/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await p.route('**/rest/v1/itinerary_versions**', r => {
    if (r.request().method() === 'POST'){ try { saved.push(JSON.parse(r.request().postData())); } catch (_){} return r.fulfill({ status: 201, contentType: 'application/json', body: '[]' }); }
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 1, created_at: '2026-09-20T00:00:00Z', edited_by: 'x', source: 'seed', summary: 's', snapshot: snap, has_snapshot: true }]) });
  });
  await p.route('**/functions/v1/**', r => {
    let body = {}; try { body = JSON.parse(r.request().postData() || '{}'); } catch (_){}
    const J = o => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(o) });
    if (body.mode === 'suggest-add'){ asked.push(body); return J({ ok: true, places: NEAR[body.kind] || [], ranked: true }); }
    return J({ ok: true });
  });
  await p.route('**tile**', r => r.abort());
  await p.goto('http://localhost:8799/trip.html?trip=1', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(1500);
  await p.evaluate(() => document.querySelector('[data-go="day3"]').click()); await p.waitForTimeout(500);
  const last = () => { const x = [...saved].reverse().find(v => v.snapshot); return x && x.snapshot; };

  console.log('\nA. 一開先問想做咩');
  await p.locator('#dayai').click(); await p.waitForTimeout(400);
  const sh = p.locator('.sheet');
  ok('撳 AI 諗行程開一站一站排', /一站一站排/.test(await sh.locator('h3').innerText()));
  ok('最後一日講明幾點要去機場', /18:00 飛機：大約 14:00 要出發去機場/.test(await sh.innerText()), (await sh.innerText()).slice(0, 200));
  ok('朝早預設問早餐', /早餐/.test(await sh.locator('[data-spk].on').innerText()));
  ok('由酒店出發', /由「明洞 L7 酒店」出發/.test(await sh.locator('.sp-now').innerText()));
  ok('有類型同幾耐可以揀', await sh.locator('[data-spw]').count() >= 3 && await sh.locator('[data-spd]').count() >= 4);

  console.log('\nB. 搵附近、睇幾遠、邊日會經過');
  await sh.locator('[data-spw="日式早餐"]').click(); await p.waitForTimeout(150);
  await sh.locator('#sp-go').click(); await p.waitForTimeout(1200);
  ok('用揀咗嘅類型、喺酒店附近搵', asked.length === 1 && asked[0].kind === 'eat' && /日式早餐/.test(asked[0].want) && Math.abs(asked[0].points[0].lat - 37.5636) < 1e-3, asked[0]);
  const rows = sh.locator('.sp-row');
  ok('列出結果，近嘅排先', await rows.count() === 3 && /明洞早餐店/.test(await rows.first().innerText()));
  ok('寫明行幾耐', /行 \d+ 分鐘/.test(await rows.first().innerText()));
  ok('講明邊日會經過附近', /D2 會經過附近（景福宮）/.test(await rows.filter({ hasText: '景福宮旁邊早餐' }).innerText()));

  console.log('\nC. 揀咗就加，再問下一站');
  await rows.first().locator('[data-sppick]').click(); await p.waitForTimeout(1800);
  const d3 = (last() || { days: [] }).days[2];
  const st = d3 && d3.items.find(i => i.title === '明洞早餐店');
  ok('加咗入 Day 3，連時間', st && /約 09:00/.test(st.time), st && st.time);
  ok('下一站由早餐店出發', /由「明洞早餐店」出發/.test(await sh.locator('.sp-now').innerText()), await sh.locator('.sp-now').innerText());
  ok('食完早餐預設問去邊度玩', /景點/.test(await sh.locator('[data-spk].on').innerText()));
  ok('時間跟住推', /約 09:45/.test(await sh.locator('.sp-now').innerText()));
  ok('今日排咗嘅顯示喺頂', /09:00 明洞早餐店/.test(await sh.locator('.sp-trail').innerText()));
  await sh.locator('#sp-go').click(); await p.waitForTimeout(1000);
  ok('第二站喺早餐店附近搵', asked.length === 2 && asked[1].kind === 'see' && Math.abs(asked[1].points[0].lat - 37.5640) < 1e-4);
  ok('仲可以一次過排成日', await sh.locator('#sp-all').count() === 1);
  ok('冇 JS 錯誤', errs.length === 0, errs);
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
