// A stop matched to a same-named place far away (長谷寺 in Tokyo on a 鎌倉
// day) or left over from another day (日光 on a 鎌倉 day) is flagged under
// 要留意 with 重新搵位置, which looks it up again in the day's town. A dinner
// back near that night's hotel is not flagged.
//
//   node tests/faraway.js        (needs a static server on :8799)
const { chromium } = require('playwright');
const { snap: base } = require('./fixture.js');
const snap = JSON.parse(JSON.stringify(base));
const S = (title, lat, lng, extra = {}) => ({ kind: 'stop', title, lat, lng, placeId: 'p' + title, ...extra });
snap.days[1].title = '鎌倉江之電海岸一日遊';
snap.days[1].items = [
  S('鶴岡八幡宮', 35.3260, 139.5564), S('鎌倉小町通', 35.3229, 139.5531),
  S('長谷寺', 35.6611, 139.7190), S('鎌倉大佛', 35.3168, 139.5357), S('七里濱海岸', 35.3039, 139.5143),
  S('ねぎし 高田馬場店', 35.7136, 139.7049, { type: 'eat' }), S('日光布丁亭', 36.7509, 139.6083, { type: 'eat' }),
];
snap.stays = [{ name: 'VESSEL INN TAKADANOBABA', from: 'day1', to: 'day3', lat: 35.7128, lng: 139.7038 }];
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c){ pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  → ' + JSON.stringify(x) : '')); } };
(async () => {
  const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const p = await (await b.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } })).newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  const saved = [], asked = [];
  let aiNext = null;
  await p.route('**/rest/v1/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await p.route('**/rest/v1/itinerary_versions**', r => {
    if (r.request().method() === 'POST'){ try { saved.push(JSON.parse(r.request().postData())); } catch (_){} return r.fulfill({ status: 201, contentType: 'application/json', body: '[]' }); }
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 1, created_at: '2026-09-20T00:00:00Z', edited_by: 'x', source: 'seed', summary: 's', snapshot: snap, has_snapshot: true }]) });
  });
  const KAMA = { placeId: 'pKama', name: '長谷寺', address: '日本神奈川縣鎌倉市長谷3丁目', lat: 35.3125, lng: 139.5334, rating: 4.5 };
  const TOKYO = { placeId: 'pTokyo', name: '長谷寺', address: '日本東京都港區西麻布2丁目', lat: 35.6611, lng: 139.7190, rating: 4.2 };
  await p.route('**/functions/v1/**', r => {
    let body = {}; try { body = JSON.parse(r.request().postData() || '{}'); } catch (_){}
    asked.push(body);
    const J = o => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(o) });
    const m = x => Math.round(Math.hypot((x.lat - body.lat) * 111000, (x.lng - body.lng) * 91000));
    const hit = /長谷寺/.test(body.query || '');
    if (body.mode === 'near-search') return J({ ok: true, places: hit ? [TOKYO, KAMA].map(x => ({ ...x, meters: m(x) })) : [] });
    if (body.action === 'place-search') return J({ ok: true, places: hit ? [TOKYO, KAMA] : [] });
    if (body.action === 'assistant' && !body.proactive && aiNext) return J(aiNext);
    return J({ ok: true });
  });
  await p.route('**tile**', r => r.abort());
  await p.goto('http://localhost:8799/trip.html?trip=1', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(1500);
  await p.evaluate(() => document.querySelector('[data-go="day2"]').click()); await p.waitForTimeout(600);
  await p.waitForTimeout(3500);
  const lastSnap = () => ([...saved].reverse().find(v => v.snapshot) || {}).snapshot || { days: [] };
  let st = lastSnap().days[1]?.items.find(i => i.title === '長谷寺');
  ok('一開嗰日就自己改正咗東京嗰間長谷寺', st && st.placeId === 'pKama' && st.lat < 35.4, st);
  ok('存低嗰版講明改咗咩', saved.some(v => /自動改正咗\s*「長谷寺」/.test(String(v.summary || ''))), saved.map(v => v.summary));
  await p.locator('#dayissues').click(); await p.waitForTimeout(300);
  const txt = await p.locator('.sheet .issues').innerText();
  ok('長谷寺唔再報', !/長谷寺/.test(txt), txt);
  ok('日光嘅布丁亭照報（搵唔到近啲嘅）', /日光布丁亭[\s\S]*?離呢日其他站好遠/.test(txt), txt);
  ok('返酒店附近食晚飯唔會報', !/ねぎし/.test(txt), txt);
  ok('有「重新搵位置」', /重新搵位置/.test(txt));
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);

  console.log('\nB. AI 照做都改到位置');
  const s2 = JSON.parse(JSON.stringify(snap));
  s2.days[1].title = '海邊一日遊';
  await p.route('**/rest/v1/itinerary_versions**', r => r.request().method() === 'POST' ? (saved.push(JSON.parse(r.request().postData())), r.fulfill({ status: 201, contentType: 'application/json', body: '[]' }))
    : r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 2, created_at: '2026-09-21T00:00:00Z', edited_by: 'x', source: 'seed', summary: 's', snapshot: s2, has_snapshot: true }]) }));
  await p.reload(); await p.waitForTimeout(1500);
  await p.evaluate(() => document.querySelector('[data-go="day2"]').click()); await p.waitForTimeout(3000);
  ok('冇地區名嘅日子唔會自己亂改', (lastSnap().days[1]?.items.find(i => i.title === '長谷寺') || {}).placeId !== 'pKama' || lastSnap().days[1].title !== '海邊一日遊');
  const act = { do: 'relocate_stop', day: 'day2', title: '長谷寺' };
  aiNext = { ok: true, summary: '長谷寺搵錯咗位置，我幫你改返。', advice: [{ kind: 'change', title: '改正長谷寺位置', detail: '', why: '', place: null, actions: [act] }], choices: [], followups: [], sources: [], reply: '', actions: [act] };
  await p.locator('#btn-ai').click(); await p.waitForTimeout(300);
  await p.fill('#ai-q', '長谷寺點解咁遠？'); await p.locator('[data-ai="ask"]').click(); await p.waitForTimeout(900);
  ok('照做卡寫明會重新搵位置', /重新搵「長谷寺」嘅位置/.test(await p.locator('#ai-chat .sec-plan').last().innerText()));
  await p.locator('#ai-chat .adv-change [data-sec-go]').last().click(); await p.waitForTimeout(2500);
  st = lastSnap().days[1]?.items.find(i => i.title === '長谷寺');
  ok('撳照做就改咗做鎌倉嗰間', st && st.placeId === 'pKama', st);
  ok('冇 JS 錯誤', errs.length === 0, errs);
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
