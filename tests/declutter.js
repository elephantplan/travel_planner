// Less to wade through: the overview is the trip, the days and three cards
// (checklist, weather and what to wear, what is on during the trip); the
// rest is on 旅行資料. Lists are edited a row at a time; a place card shows
// one map and 更多; the day's chores run on their own; sharing is two links
// with the rest folded; 全部功能 is a dozen items.
//
//   node tests/declutter.js        (needs a static server on :8799)
const { chromium } = require('playwright');
const { snap: base } = require('./fixture.js');
// every day has something on it (an empty day adds its own big card)
const snap = JSON.parse(JSON.stringify(base));
snap.days[2].items.push({ kind: 'stop', title: '聖水洞咖啡街', kr: '성수동', time: '約 10:00', desc: '' });
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c){ pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  → ' + JSON.stringify(x) : '')); } };
const EVENTS = { ok: true, items: [
  { name: '首爾燈節', kr: '서울빛초롱축제', when: '10/20–10/30', where: '清溪川', kind: 'lights', why: '晚上沿河睇燈，啱散步', url: 'https://example.com/lights' },
  { name: '南怡島銀杏', kr: '남이섬', when: '成段日子', where: '春川', kind: 'flower', why: '銀杏大道最靚嘅時候', url: '' }],
  sources: [{ title: 'visitkorea', uri: 'https://example.com/v' }] };

(async () => {
  const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const p = await (await b.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } })).newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  // two weeks before the trip
  await p.clock.setFixedTime(new Date('2026-10-09T10:00:00'));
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
    if (body.action === 'events') return J(EVENTS);
    if (body.action === 'assistant') return J({ ok: true, reply: '', actions: [] });
    return J({ ok: true });
  });
  await p.route('**tile**', r => r.abort());
  await p.goto('http://localhost:8799/trip.html?trip=1', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(6500);
  const last = () => { const x = [...saved].reverse().find(v => v.snapshot); return x && x.snapshot; };
  const visBtns = sel => p.evaluate(sel => [...document.querySelectorAll(sel)].filter(b => b.getBoundingClientRect().height > 0 && getComputedStyle(b).visibility !== 'hidden').length, sel);

  console.log('\nA. 總覽淨返要用嘅');
  // the 行程顧問 card was asked for later (see tests/review.js): it is
  // measured on its own, the rest of the overview stays under 3 screens
  const rvh = await p.evaluate(() => { const c = document.querySelector('[data-ovcard="review"]'); return c ? c.getBoundingClientRect().height + 12 : 0; });
  const h = await p.evaluate(() => document.documentElement.scrollHeight) - rvh;
  ok('總覽短咗（≤ 3 個畫面，未計行程顧問）', h <= 844 * 3, Math.round(h) + 'px');
  ok('未睇行程時，行程顧問卡細細張', rvh <= 230, rvh);
  ok('總覽掣少咗（≤ 35）', await visBtns('#app button, #app a.btn, #app input, #app textarea') <= 35, await visBtns('#app button, #app a.btn, #app input, #app textarea'));
  ok('有出發前清單、天氣同著衫、期間活動三張卡', await p.locator('[data-ovcard="checklist"]').count() === 1 && await p.locator('[data-ovcard="weather"]').count() === 1 && await p.locator('[data-ovcard="events"]').count() === 1);
  ok('交通、預算、貼士唔再喺總覽', await p.locator('#app [data-hskey="transit"], #app [data-fold="money"], #app [data-fold="map"]').count() === 0);

  console.log('\nB. 清單直接剔、直接加');
  await p.locator('[data-ovcard="checklist"] input[data-ck="0"]').click(); await p.waitForTimeout(700);
  ok('撳一下就剔咗，剔咗嘅收埋', last() && last().checklist[0].done === true && await p.locator('[data-ovcard="checklist"] input[data-ck="0"]').count() === 0);
  await p.fill('#ck-new', '充電寶'); await p.keyboard.press('Enter'); await p.waitForTimeout(700);
  ok('打字撳 Enter 就加咗', last().checklist.some(x => x.t === '充電寶') && /充電寶/.test(await p.locator('[data-ovcard="checklist"]').innerText()));

  console.log('\nC. 旅程期間有咩特別');
  ok('出發前三星期內自己查', calls.some(c => c.action === 'events'));
  const ev = await p.locator('[data-ovcard="events"]').innerText();
  ok('列出活動同花季，有日期地點', /首爾燈節/.test(ev) && /10\/20–10\/30/.test(ev) && /南怡島銀杏/.test(ev), ev);
  ok('有出處', /visitkorea/.test(ev));
  ok('查到嘅存咗落行程', last() && last().events && last().events.items.length === 2);
  await p.locator('[data-evwatch="0"]').click(); await p.waitForTimeout(700);
  ok('「幫我留意」開咗個留意', (last().watches || []).some(w => /首爾燈節/.test(w.text)));
  await p.locator('[data-evadd="0"]').click(); await p.waitForTimeout(300);
  await p.locator('[data-pickday="day2"]').click(); await p.waitForTimeout(1500);
  ok('「加」揀日就加咗去嗰日', last().days.find(d => d.id === 'day2').items.some(i => i.title === '首爾燈節'));

  console.log('\nD. 旅行資料');
  await p.locator('#btn-all').click(); await p.waitForTimeout(300);
  const allN = await p.locator('.sheet [data-all]').count();
  ok('全部功能 ≤ 14 項（加咗「加幾間地方」「食咩總覽」）', allN <= 14, allN);
  await p.locator('[data-all="info"]').click(); await p.waitForTimeout(500);
  ok('旅行資料有交通同其他參考', /旅行資料/.test(await p.locator('#app h2').first().innerText()) && await p.locator('#app [data-hskey="transit"]').count() === 1);
  ok('清單同天氣唔會喺度重複', await p.locator('#app [data-hskey="checklist"]').count() === 0);

  console.log('\nE. 逐項改，唔使打「|」');
  await p.locator('#app [data-editsec="transit"]').first().click(); await p.waitForTimeout(300);
  ok('交通改成一格格', await p.locator('.sheet [data-rows="cards"] .rw-row').count() >= 1 && !/用「\|」分開/.test(await p.locator('.sheet').innerText()));
  await p.locator('.sheet [data-rows="tips"] .rw-add').click();
  await p.locator('.sheet [data-rows="tips"] .rw-row').last().locator('input').fill('地鐵站有升降機');
  await p.locator('#tr-save').click(); await p.waitForTimeout(700);
  ok('加咗貼士', last().transitInfo.tips.includes('地鐵站有升降機'));
  await p.evaluate(() => document.querySelector('[data-go="overview"]').click()); await p.waitForTimeout(400);
  await p.locator('#app [data-editsec="checklist"]').first().click(); await p.waitForTimeout(300);
  const n0 = await p.locator('.sheet .rw-row').count();
  await p.locator('.sheet .rw-row').first().locator('.rw-del').click();
  await p.locator('[data-rsave]').click(); await p.waitForTimeout(700);
  ok('清單逐項刪得', last().checklist.length === n0 - 1, [n0, last().checklist.length]);

  console.log('\nF. 地點卡、每日更多、分享');
  await p.evaluate(() => document.querySelector('[data-go="day2"]').click()); await p.waitForTimeout(500);
  await p.locator('.stopcard.compact .sc-row').first().click(); await p.waitForTimeout(300);
  const card = p.locator('.stopcard:not(.compact)').first();
  const cardN = await card.evaluate(c => [...c.querySelectorAll('.stopfoot button, .stopfoot a')].filter(b => b.getBoundingClientRect().height > 0).length);
  ok('地點卡只見一個地圖同「更多」', cardN === 2, cardN);
  await card.locator('[data-morelinks]').click(); await p.waitForTimeout(200);
  ok('「更多」入面齊晒（Google、搜尋、畀司機睇）', /Google 地圖/.test(await card.innerText()) && /搜尋/.test(await card.innerText()) && /畀司機睇/.test(await card.innerText()));
  await p.locator('#daymore').click(); await p.waitForTimeout(200);
  const more = await p.locator('.toollist button').allInnerTexts();
  ok('每日「更多」冇咗雜務', more.length <= 4 && !more.some(t => /攞|補缺少/.test(t)), more);
  await p.locator('#btn-export').click(); await p.waitForTimeout(300);
  const shareN = await p.evaluate(() => [...document.querySelectorAll('.sheet button')].filter(b => b.getBoundingClientRect().height > 0 && b.innerText.trim()).length);
  ok('分享一開得兩條連結（加收埋）', shareN <= 4, shareN);
  ok('其他匯出方式收埋喺「更多匯出方式」', await p.locator('.sheet details.exmore').count() === 1 && !(await p.locator('#ex-json').isVisible()));
  ok('冇打橫走位', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  ok('冇 JS error', !errs.length, errs);
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
