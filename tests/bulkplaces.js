// 加幾間地方: names pasted in (or asked in 問 AI with 「加…順路」) are found
// on Google at once, each says which day passes closest, and can go to
// that day or all into a list. No AI call.
//
//   node tests/bulkplaces.js        (needs a static server on :8799)
const { chromium } = require('playwright');
const { snap } = require('./fixture.js');
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c){ pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  → ' + JSON.stringify(x) : '')); } };
const G = {
  '明洞烤肉': { placeId: 'pM', name: '明洞烤肉 本店', lat: 37.5638, lng: 126.9846, rating: 4.4, ratingCount: 300, address: '首爾中區' },
  '北村茶館': { placeId: 'pN', name: '北村茶館', lat: 37.5822, lng: 126.9840, rating: 4.6, ratingCount: 80, address: '首爾鍾路區' },
};
(async () => {
  const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const p = await (await b.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } })).newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  const saved = [], calls = [];
  await p.route('**/rest/v1/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await p.route('**/rest/v1/itinerary_versions**', r => {
    if (r.request().method() === 'POST'){ try { saved.push(JSON.parse(r.request().postData())); } catch (_){} return r.fulfill({ status: 201, contentType: 'application/json', body: '[]' }); }
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 1, created_at: '2026-09-20T00:00:00Z', edited_by: 'x', source: 'seed', summary: 's', snapshot: snap, has_snapshot: true }]) });
  });
  await p.route('**/functions/v1/**', r => {
    let body = {}; try { body = JSON.parse(r.request().postData() || '{}'); } catch (_){}
    calls.push(body);
    const J = o => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(o) });
    if (body.action === 'place-search') return J({ ok: true, places: G[body.query] ? [G[body.query]] : [] });
    return J({ ok: true });
  });
  await p.route('**tile**', r => r.abort());
  await p.goto('http://localhost:8799/trip.html?trip=1', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(1500);
  const last = () => { const x = [...saved].reverse().find(v => v.snapshot); return x && x.snapshot; };

  console.log('\nA. 喺問 AI 貼幾間，唔使等 AI');
  await p.locator('#btn-ai').click(); await p.waitForTimeout(300);
  await p.fill('#ai-q', '幫我加呢幾間餐廳睇吓邊日最順路\n明洞烤肉\n北村茶館\n冇呢間');
  await p.locator('[data-ai="ask"]').click(); await p.waitForTimeout(1200);
  ok('轉咗去「加幾間地方」', /加幾間地方/.test(await p.locator('.sheet h3').innerText()));
  ok('冇叫 AI', !calls.some(c => c.action === 'assistant' && !c.proactive));
  ok('每間都去 Google 搵', ['明洞烤肉', '北村茶館', '冇呢間'].every(q => calls.some(c => c.action === 'place-search' && c.query === q)));
  const rows = p.locator('.sheet .sp-row');
  ok('三行結果', await rows.count() === 3);
  ok('講明最順路係邊日、近邊個站', /最順路：D1，近「明洞餃子」行 \d+ 分鐘/.test(await rows.nth(0).innerText()), await rows.nth(0).innerText());
  ok('第二間近 Day 2', /最順路：D2，近「北村韓屋村」/.test(await rows.nth(1).innerText()), await rows.nth(1).innerText());
  ok('搵唔到嘅講明', /Google 搵唔到/.test(await rows.nth(2).innerText()));

  console.log('\nB. 加去最順路嗰日');
  await rows.nth(1).locator('[data-bkday]').click(); await p.waitForTimeout(1600);
  const t = (last() || { days: [] }).days[1].items.filter(i => i.kind === 'stop').map(i => i.title);
  ok('放喺北村韓屋村後面', t.indexOf('北村茶館') === t.indexOf('北村韓屋村') + 1, t);
  ok('嗰行變咗「加咗」', /加咗去 D2|已喺 D2/.test(await p.locator('.sheet .sp-row').nth(1).innerText()));

  console.log('\nC. 全部放入清單');
  await p.locator('#bk-list').click(); await p.waitForTimeout(300);
  await p.locator('.sheet #bk-newname').fill('朋友介紹嘅餐廳');
  await p.locator('.sheet [data-bklist=""]').click(); await p.waitForTimeout(1500);
  const bd = ((last() || {}).boards || []).find(x => x.name === '朋友介紹嘅餐廳');
  ok('開咗新清單，有兩間（連位置）', bd && bd.items.length === 2 && bd.items.every(i => i.placeId && Number.isFinite(i.lat)), bd);
  ok('跳咗去個清單', /朋友介紹嘅餐廳/.test(await p.locator('#app').innerText()));
  await p.locator('#btn-ai').click(); await p.waitForTimeout(300);
  await p.fill('#ai-q', '幫我加明洞烤肉、北村茶館睇邊日最順路');
  const before = calls.filter(c => c.action === 'place-search').length;
  await p.locator('[data-ai="ask"]').click(); await p.waitForTimeout(1200);
  const qs = calls.filter(c => c.action === 'place-search').slice(before).map(c => c.query);
  ok('一行用「、」分開都識拆名', qs.length === 2 && qs.includes('明洞烤肉') && qs.includes('北村茶館'), qs);
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);
  ok('全部功能都有「加幾間地方」', await (async () => { await p.locator('#btn-all').click(); await p.waitForTimeout(200); const n = await p.locator('[data-all="bulk"]').count(); await p.keyboard.press('Escape'); return n === 1; })());
  ok('冇 JS 錯誤', errs.length === 0, errs);
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
