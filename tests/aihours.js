// 問 AI: a place it suggests shows when it is open (and, if it is on the
// trip already, when you are going), and the ask box stays at the very
// bottom of the sheet with nothing scrolling underneath it.
//
//   node tests/aihours.js        (needs a static server on :8799)
const { chromium } = require('playwright');
const { snap: base } = require('./fixture.js');
const snap = JSON.parse(JSON.stringify(base));
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c){ pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  → ' + JSON.stringify(x) : '')); } };
// 明洞餃子 is on day 1 (a Friday) with Google hours and a time
const md = snap.days[0].items.find(i => i.title === '明洞餃子');
md.time = '約 19:00';
md.weekdayText = ['星期一: 10:30 – 21:00', '星期二: 10:30 – 21:00', '星期三: 10:30 – 21:00', '星期四: 10:30 – 21:00',
  '星期五: 10:30 – 21:30', '星期六: 10:30 – 21:30', '星期日: 休息'];
const ANSWER = { ok: true, summary: '明洞餃子開到 21:30，新酒吧嘅時間我放咗喺下面張卡。',
  advice: [
    { kind: 'place', title: '明洞餃子', detail: '19:00 去啱啱好。', why: '', place: { name: '明洞餃子', kr: '명동교자', day: 'day1', after: '', hours: '' }, actions: [] },
    { kind: 'place', title: '星空酒吧', detail: '睇完演唱會飲一杯。', why: '', place: { name: '星空酒吧', kr: '별빛바', day: 'day1', after: '明洞餃子', hours: '' }, actions: [] },
    { kind: 'place', title: '冇資料小店', detail: '試吓。', why: '', place: { name: '冇資料小店', kr: '', day: '', after: '', hours: '' }, actions: [] },
  ], choices: [], followups: [], sources: [] };
ANSWER.reply = ANSWER.summary; ANSWER.actions = [];

(async () => {
  const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const p = await (await b.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } })).newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.clock.setFixedTime(new Date('2026-10-23T18:00:00'));
  const calls = [];
  await p.route('**/rest/v1/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await p.route('**/rest/v1/itinerary_versions**', r => r.request().method() === 'POST'
    ? r.fulfill({ status: 201, contentType: 'application/json', body: '[]' })
    : r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 1, created_at: '2026-09-20T00:00:00Z', edited_by: 'x', source: 'seed', summary: 's', snapshot: snap, has_snapshot: true }]) }));
  await p.route('**/functions/v1/**', r => {
    let body = {}; try { body = JSON.parse(r.request().postData() || '{}'); } catch (_){}
    calls.push(body);
    const J = o => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(o) });
    if (body.action === 'assistant' && body.proactive) return J({ ok: true, summary: '', advice: [], followups: [], reply: '', actions: [] });
    if (body.action === 'assistant') return J(ANSWER);
    if (body.action === 'place-search') return J({ ok: true, places: /별빛/.test(body.query) ? [{ placeId: 'pBAR', name: '星空酒吧' }] : [] });
    if (body.action === 'place-hours' && body.placeId !== 'pBAR') return J({ ok: true, weekdayText: md.weekdayText });
    if (body.action === 'place-hours') return J({ ok: true, weekdayText: ['星期一: 休息', '星期二: 18:00 – 02:00', '星期三: 18:00 – 02:00', '星期四: 18:00 – 02:00', '星期五: 18:00 – 03:00', '星期六: 18:00 – 03:00', '星期日: 18:00 – 01:00'] });
    return J({ ok: true });
  });
  await p.route('**tile**', r => r.abort());
  await p.goto('http://localhost:8799/trip.html?trip=1', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(3000);
  await p.locator('#btn-ai').click(); await p.waitForTimeout(400);
  await p.fill('#ai-q', '佢哋分別開到幾點？'); await p.locator('[data-ai="ask"]').click(); await p.waitForTimeout(1800);

  const card = n => p.locator('#ai-chat .adv', { hasText: n }).first();
  const t1 = await card('明洞餃子').locator('.adv-hrs').innerText().catch(() => '');
  ok('行程入面嘅地方：寫幾時去', /D1（五） 約 19:00 去/.test(t1), t1);
  ok('用返佢自己嘅 Google 營業時間（星期五）', /營業 10:30–21:30/.test(t1), t1);
  const t2 = await card('星空酒吧').locator('.adv-hrs').innerText().catch(() => '');
  ok('新地方：自己去 Google 查營業時間', /D1（五）營業 18:00–03:00/.test(t2), t2);
  ok('查嘅時候用當地文名', calls.some(c => c.action === 'place-search' && /별빛바/.test(c.query)));
  ok('查唔到就唔顯示，唔會卡住「查緊」', await card('冇資料小店').locator('.adv-hrs').count() === 0);

  // the ask box: pinned to the bottom, nothing below it
  await p.evaluate(() => { const s = document.querySelector('.sheet'); s.scrollTop = s.scrollHeight / 3; }); await p.waitForTimeout(300);
  const gap = await p.evaluate(() => { const s = document.querySelector('.sheet').getBoundingClientRect(), a = document.querySelector('.ask-top').getBoundingClientRect(); return Math.round(s.bottom - a.bottom); });
  ok('問嘢格貼住底，下面冇嘢露出嚟', Math.abs(gap) <= 1, gap);
  const below = await p.evaluate(() => { const a = document.querySelector('.ask-top'); let n = a.nextElementSibling, c = 0; while (n){ if (n.getBoundingClientRect().height > 0) c++; n = n.nextElementSibling; } return c; });
  ok('問嘢格係最尾一樣', below === 0, below);
  await p.screenshot({ path: '/tmp/claude-0/aihours.png' });
  ok('冇 JS 錯誤', errs.length === 0, errs);
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
