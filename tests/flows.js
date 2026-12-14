// Whole flows, walked the way a person would: change the dates with the
// calendar (from the dates on the pass, or on a day), change the trip's
// name and where it goes without typing a latitude, open a new list by
// naming it, add a place to it by searching, and see who shared a trip on
// the home page. The home page's own copy of the name and dates follows.
//
//   node tests/flows.js        (needs a static server on :8799)
const { chromium } = require('playwright');
const { snap: base } = require('./fixture.js');
// Day 3 gets a place, so shortening the trip has something to keep
const snap = JSON.parse(JSON.stringify(base));
snap.days[2].items.push({ kind: 'stop', title: '聖水洞咖啡街', kr: '성수동', time: '約 10:00', desc: '' });
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c){ pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  → ' + JSON.stringify(x) : '')); } };

(async () => {
  const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const p = await (await b.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } })).newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  const saved = [], patches = [], searches = [];
  await p.route('**/rest/v1/**', r => {
    const u = r.request().url(), m = r.request().method();
    if (/\/trips\?id=eq\./.test(u) && m === 'PATCH'){ patches.push(JSON.parse(r.request().postData() || '{}')); return r.fulfill({ status: 204, body: '' }); }
    return r.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
  await p.route('**/rest/v1/itinerary_versions**', r => {
    if (r.request().method() === 'POST'){ try { saved.push(JSON.parse(r.request().postData())); } catch (_){}
      return r.fulfill({ status: 201, contentType: 'application/json', body: '[]' }); }
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 1, created_at: '2026-09-20T00:00:00Z', edited_by: 'x', source: 'seed', summary: 's', snapshot: snap, has_snapshot: true }]) });
  });
  await p.route('**/functions/v1/**', r => {
    let body = {}; try { body = JSON.parse(r.request().postData() || '{}'); } catch (_){}
    const J = o => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(o) });
    if (body.action === 'place-search'){ searches.push(body.query);
      if (/釜山/.test(body.query)) return J({ ok: true, places: [{ name: '釜山', placeId: 'busan', lat: 35.1796, lng: 129.0756 }] });
      return J({ ok: true, places: [{ name: '一蘭拉麵 明洞店', placeId: 'ichiran', lat: 37.563, lng: 126.985, rating: 4.3, ratingCount: 2100 }, { name: '一蘭拉麵 弘大店', placeId: 'ichiran2', lat: 37.55, lng: 126.92 }] }); }
    return J({ ok: true });
  });
  await p.route('**tile**', r => r.abort());
  await p.goto('http://localhost:8799/trip.html?trip=1', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(3500);
  const last = () => { const x = [...saved].reverse().find(v => v.snapshot); return x && x.snapshot; };
  const noSideways = () => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

  console.log('\nA. 首頁卡跟返行程');
  ok('一開就同步行程名同日期去首頁', patches.some(x => x.date_start === '2026-10-23' && x.date_end === '2026-10-25' && x.name), patches);

  console.log('\nB. 改日期');
  await p.locator('.tp-stub[data-editdates]').click(); await p.waitForTimeout(300);
  ok('撳首頁大卡嘅日期就開改日期', /改日期/.test(await p.locator('.sheet h3').innerText()));
  ok('用日曆揀（date input）', await p.locator('#ds-start[type="date"]').count() === 1 && await p.locator('#ds-end[type="date"]').count() === 1);
  ok('一開見到而家幾號至幾號、幾多日', /10月23日（五）\s*→\s*10月25日（日）・3 日/.test(await p.locator('#ds-prev').innerText()), await p.locator('#ds-prev').innerText());
  ok('未改嘢唔撳得', await p.locator('#ds-go').isDisabled());
  await p.locator('#ds-start').fill('2026-10-30'); await p.locator('#ds-start').dispatchEvent('change'); await p.waitForTimeout(200);
  ok('改出發日，回程跟住保持 3 日', await p.locator('#ds-end').inputValue() === '2026-11-01', await p.locator('#ds-end').inputValue());
  await p.locator('#ds-end').fill('2026-10-29'); await p.locator('#ds-end').dispatchEvent('change'); await p.waitForTimeout(200);
  ok('回程早過出發會講', /回程唔可以早過出發/.test(await p.locator('#ds-prev').innerText()) && await p.locator('#ds-go').isDisabled());
  await p.locator('#ds-end').fill('2026-10-31'); await p.locator('#ds-end').dispatchEvent('change'); await p.waitForTimeout(200);
  ok('少咗一日會講地點搬去清單', /會少 1 日/.test(await p.locator('#ds-prev').innerText()) && /清單/.test(await p.locator('#ds-prev').innerText()));
  await p.locator('#ds-go').click(); await p.waitForTimeout(400);
  ok('少咗日數就再確認一次', /行程日期改咗/.test(await p.locator('.sheet').innerText()));
  await p.locator('[data-dateok]').click(); await p.waitForTimeout(1500);
  let s = last();
  ok('日期改咗、得返 2 日', s && s.meta.dateStart === '2026-10-30' && s.meta.dateEnd === '2026-10-31' && s.days.length === 2, s && [s.meta.dateStart, s.meta.dateEnd, s.days.length]);
  ok('第 3 日啲地點搬咗去清單', s && (s.boards || []).some(bd => /改咗日期/.test(bd.name) && bd.items.length), s && (s.boards || []).map(bd => bd.name));
  ok('每日嘅日期跟住改', s && s.days[0].date === '10月30日（五）', s && s.days[0].date);
  await p.waitForTimeout(1800);
  ok('首頁卡嘅日期都跟住改', patches.some(x => x.date_start === '2026-10-30' && x.date_end === '2026-10-31'), patches.slice(-2));
  await p.evaluate(() => document.querySelector('[data-go="day1"]').click()); await p.waitForTimeout(400);
  await p.locator('.dayhead .datebtn[data-editdates]').click(); await p.waitForTimeout(300);
  ok('每日頂部個日期都撳得', /改日期/.test(await p.locator('.sheet h3').innerText()));
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);
  // a plain shift (same length, nothing shut) needs no second step
  await p.locator('#btn-all').click(); await p.waitForTimeout(300);
  await p.locator('[data-all="dates"]').click(); await p.waitForTimeout(300);
  await p.locator('#ds-start').fill('2026-10-29'); await p.locator('#ds-start').dispatchEvent('change'); await p.waitForTimeout(200);
  await p.locator('#ds-go').click(); await p.waitForTimeout(1200);
  ok('全部功能都有改日期；淨係推後就直接改，唔使再確認', await p.locator('.sheet').count() === 0 && last().meta.dateStart === '2026-10-29', last().meta.dateStart);

  console.log('\nC. 行程名同目的地');
  await p.evaluate(() => document.querySelector('[data-go="overview"]').click()); await p.waitForTimeout(400);
  await p.locator('[data-editsec="hero"]').first().click(); await p.waitForTimeout(300);
  const sheet = p.locator('.sheet');
  ok('平時得行程名、目的地、日期', await sheet.locator('#ti-title').isVisible() && await sheet.locator('#ti-dest').isVisible() && await sheet.locator('#ti-dates').isVisible());
  ok('緯度經度收埋喺「進階」', !(await sheet.locator('#ti-lat').isVisible()) && await sheet.locator('details.ti-adv').count() === 1);
  ok('冇咗「日期細字」嗰啲重複嘅格', !/日期細字|標題下面嘅小字/.test(await sheet.innerText()));
  await p.fill('#ti-title', '釜山 4 日'); await p.fill('#ti-dest', '釜山');
  await p.locator('#ti-go').click(); await p.waitForTimeout(1500);
  s = last();
  ok('打個地方名就自動搵到位置', searches.includes('釜山') && s.meta.lat === 35.1796 && s.meta.lng === 129.0756 && s.meta.destinationLocal === '釜山', s && [s.meta.lat, s.meta.lng]);
  ok('行程名改咗', s.meta.title === '釜山 4 日' && /釜山 4 日/.test(await p.locator('.hero h1').innerText()));
  await p.waitForTimeout(1500);
  ok('首頁卡個名都跟住改', patches.some(x => x.name === '釜山 4 日'));

  console.log('\nD. 開新清單、加地點');
  await p.locator('#btn-all').click(); await p.waitForTimeout(300);
  await p.locator('[data-all="boards"]').click(); await p.waitForTimeout(300);
  await p.locator('[data-newboard-sheet]').click(); await p.waitForTimeout(300);
  ok('開新清單先問個名', await p.locator('#nb-name').isVisible() && await p.locator('[data-nbname]').count() >= 3);
  await p.locator('[data-nbname="想食嘅"]').click(); await p.waitForTimeout(800);
  ok('撳建議名就開好，入咗個清單', /想食嘅/.test(await p.locator('.boardname').innerText()));
  await p.locator('#addboarditem').click(); await p.waitForTimeout(300);
  ok('加地點係搵，唔係一張空白卡', await p.locator('#ba-q').isVisible() && await p.locator('[data-boardeditor]').count() === 0);
  await p.fill('#ba-q', '一蘭'); await p.locator('#ba-go').click(); await p.waitForTimeout(600);
  ok('搵到真地點，有評分', (await p.locator('.ba-row').count()) === 2 && /4\.3/.test(await p.locator('.ba-row').first().innerText()));
  await p.locator('[data-baadd="0"]').click(); await p.waitForTimeout(1000);
  s = last();
  const bd = s && (s.boards || []).find(x => x.name === '想食嘅');
  ok('加咗落清單，連 Google 地點', bd && bd.items.some(i => i.title === '一蘭拉麵 明洞店' && i.placeId === 'ichiran'), bd && bd.items);
  ok('可以連住加多間', await p.locator('[data-baadd="1"]').isEnabled() && /加咗/.test(await p.locator('[data-baadd="0"]').innerText()));
  await p.locator('#ba-hand').click(); await p.waitForTimeout(400);
  ok('搵唔到可以自己填', await p.locator('[data-boardeditor]').count() === 1);
  ok('冇打橫走位', await noSideways());
  ok('冇 JS error', !errs.length, errs);

  console.log('\nE. 首頁：邊個分享');
  const p2 = await (await b.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } })).newPage();
  await p2.addInitScript(() => localStorage.setItem('trip_auth_v1', JSON.stringify({ access_token: 'T', refresh_token: 'r', expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'u1', email: 'me@example.com', name: '我', avatar: '' } })));
  const soon = new Date(Date.now() + 10 * 864e5).toISOString().slice(0, 10);
  let rpc = null;
  await p2.route('**/rest/v1/**', r => {
    const u = r.request().url();
    if (/rpc\/trip_sharers/.test(u)){ rpc = JSON.parse(r.request().postData() || '{}'); return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ trip_id: 2, name: 'Tiffany', avatar: '' }, { trip_id: 3, name: 'Ivan', avatar: 'http://localhost:8799/icons/icon-v2.svg' }]) }); }
    if (/\/trips/.test(u)) return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([
      { id: 1, name: '我嘅東京', destination_local: '東京', date_start: soon, date_end: soon, owner_id: 'u1' },
      { id: 2, name: 'Tiffany 嘅大阪', destination_local: '大阪', date_start: soon, date_end: soon, owner_id: 'u2' },
      { id: 3, name: 'Ivan 嘅台北', destination_local: '台北', date_start: soon, date_end: soon, owner_id: 'u3' }]) });
    return r.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
  await p2.route('**/functions/v1/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }));
  await p2.goto('http://localhost:8799/index.html', { waitUntil: 'domcontentloaded' }); await p2.waitForTimeout(1500);
  ok('問咗邊個分享（淨係朋友嗰兩個）', rpc && JSON.stringify(rpc.ids) === '[2,3]', rpc);
  const tags = await p2.locator('.pass-tag.sharer').allInnerTexts();
  ok('寫明邊個分享', tags.some(t => /Tiffany 分享/.test(t)) && tags.some(t => /Ivan 分享/.test(t)), tags);
  ok('有頭像就用相，冇就用名嘅第一個字', await p2.locator('.pass-tag.sharer img').count() === 1 && (await p2.locator('.pass-tag.sharer i').allInnerTexts()).includes('T'));
  ok('自己嘅行程冇分享標籤', !/我嘅東京[^]*分享/.test(await p2.locator('.pass-name').first().innerText()));
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
