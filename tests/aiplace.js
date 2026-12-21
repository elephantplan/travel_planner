// 「照做」 on an AI's "add this place": it goes where the AI said — after
// the stop it named, else by its time among stops timed in figures or in
// words (傍晚、晚上) — not at the end of the day.
//
//   node tests/aiplace.js        (needs a static server on :8799)
const { chromium } = require('playwright');
const { snap: base } = require('./fixture.js');
const snap = JSON.parse(JSON.stringify(base));
const st = snap.days[1].items.filter(i => i.kind === 'stop');
st[0].time = '約 10:00'; st[1].time = '下午'; st[2].time = '晚上';   // 景福宮, 北村, 南山塔 韓牛燒肉
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c){ pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  → ' + JSON.stringify(x) : '')); } };
const answer = action => ({ ok: true, summary: '加咗。', choices: [], followups: [], sources: [], reply: '加咗。',
  advice: [{ kind: 'change', title: '加晚餐', detail: '17:30 食，食完先去睇夜景。', why: '', place: null, actions: [action] }], actions: [action] });
let next = null;
(async () => {
  const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const p = await (await b.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } })).newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  const saved = [];
  await p.route('**/rest/v1/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await p.route('**/rest/v1/itinerary_versions**', r => {
    if (r.request().method() === 'POST'){ try { saved.push(JSON.parse(r.request().postData())); } catch (_){} return r.fulfill({ status: 201, contentType: 'application/json', body: '[]' }); }
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 1, created_at: '2026-09-20T00:00:00Z', edited_by: 'x', source: 'seed', summary: 's', snapshot: snap, has_snapshot: true }]) });
  });
  await p.route('**/functions/v1/**', r => {
    let body = {}; try { body = JSON.parse(r.request().postData() || '{}'); } catch (_){}
    const J = o => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(o) });
    if (body.action === 'assistant' && !body.proactive && next) return J(next);
    return J({ ok: true });
  });
  await p.route('**tile**', r => r.abort());
  await p.goto('http://localhost:8799/trip.html?trip=1', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(1500);
  await p.evaluate(() => document.querySelector('[data-go="day2"]').click()); await p.waitForTimeout(500);
  const titles = () => { const x = [...saved].reverse().find(v => v.snapshot); return x ? x.snapshot.days[1].items.filter(i => i.kind === 'stop').map(i => i.title) : []; };
  const ask = async (q, action) => {
    next = answer(action);
    await p.locator('#btn-ai').click(); await p.waitForTimeout(400);
    await p.fill('#ai-q', q); await p.locator('[data-ai="ask"]').click(); await p.waitForTimeout(900);
    await p.locator('#ai-chat .adv-change [data-sec-go]').last().click(); await p.waitForTimeout(1800);
    await p.keyboard.press('Escape'); await p.waitForTimeout(300);
  };
  await ask('加晚餐 17:30', { do: 'add_stop', day: 'day2', name: '燒肉晚餐', time: '約 17:30', type: 'eat' });
  let t = titles();
  ok('17:30 嘅晚餐放喺「晚上」嗰站之前，唔係最尾', t.indexOf('燒肉晚餐') === t.indexOf('南山塔 韓牛燒肉') - 1 && t.indexOf('燒肉晚餐') > t.indexOf('北村韓屋村'), t);
  await ask('景福宮之後食午餐', { do: 'add_stop', day: 'day2', name: '土俗村蔘雞湯', time: '約 12:00', after: '景福宮', type: 'eat' });
  t = titles();
  ok('AI 講明放喺邊個站之後，就放喺嗰度', t.indexOf('土俗村蔘雞湯') === t.indexOf('景福宮') + 1, t);
  ok('冇 JS 錯誤', errs.length === 0, errs);
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
