// 秘書: nobody asks. When the app opens the secretary checks the trip on
// its own (what is next, the forecast, what the others changed, what is
// wrong), says it above the dock and on 問 AI, writes it up with the AI,
// and offers changes that wait for 照做. It asks the AI again only when
// something changed.
//
//   node tests/secbrief.js        (needs a static server on :8799)
const { chromium } = require('playwright');
const { snap } = require('./fixture.js');
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c){ pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  → ' + JSON.stringify(x) : '')); } };

(async () => {
  const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  // Day 2 of the trip, mid-morning
  await p.clock.setFixedTime(new Date('2026-10-24T10:00:00'));
  const calls = [];
  await p.route('**/rest/v1/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await p.route('**/rest/v1/itinerary_versions**', r => {
    if (r.request().method() === 'POST') return r.fulfill({ status: 201, contentType: 'application/json', body: '[]' });
    if (/select=id,created_at,edited_by/.test(r.request().url()))
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([
        { id: 3, created_at: '2026-10-24T01:30:00Z', edited_by: 'Tiffany', source: 'edit', summary: '加咗廣藏市場', trivial: false, has_snapshot: true },
        { id: 2, created_at: '2026-10-20T01:30:00Z', edited_by: 'Tiffany', source: 'edit', summary: '好耐之前改嘅', trivial: false, has_snapshot: true },
        { id: 1, created_at: '2026-09-20T00:00:00Z', edited_by: 'x', source: 'seed', summary: 's', trivial: false, has_snapshot: true }]) });
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 3, created_at: '2026-10-24T01:30:00Z', edited_by: 'Tiffany', source: 'edit', summary: 's', snapshot: snap, has_snapshot: true }]) });
  });
  await p.route('**/functions/v1/**', r => {
    let body = {}; try { body = JSON.parse(r.request().postData() || '{}'); } catch (_){}
    calls.push(body);
    const J = o => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(o) });
    if (body.action === 'weather') return J({ ok: true, summary: '10-24: 大雨，8–15°C，降雨機率80%\n10-25: 晴，9–17°C，降雨機率10%', aiSummary: '今日帶遮' });
    if (body.action === 'assistant' && /自動 check/.test(body.question))
      return J({ ok: true, reply: '今日下晝會落大雨，北村韓屋村喺室外，我建議搬去聽日。Tiffany 加咗廣藏市場。', actions: [{ do: 'set_time', day: 'day2', title: '北村韓屋村', time: '約 15:00' }] });
    if (body.action === 'assistant') return J({ ok: true, reply: '好，就咁做。', actions: [] });
    return J({ ok: true });
  });
  await p.route('**tile**', r => r.abort());
  await p.goto('http://localhost:8799/trip.html?trip=1', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(5000);

  console.log('\nA. 唔使問，佢自己 check');
  const asked = calls.filter(c => c.action === 'assistant');
  ok('一開 app 就自己 check 天氣', calls.some(c => c.action === 'weather'));
  ok('自己叫 AI 寫重點', asked.length === 1, asked.length);
  const q = (asked[0] || {}).question || '';
  ok('交畀 AI 嘅係 check 到嘅嘢：今日、天氣、邊個改咗', /Day 2/.test(q) && /降雨機率80%/.test(q) && /Tiffany/.test(q) && /廣藏市場/.test(q), q.slice(0, 400));
  ok('舊嘅改動唔會再講', !/好耐之前改嘅/.test(q));
  ok('問 AI 掣有紅點', await p.locator('#btn-ai .secdot').count() === 1);
  const pill = p.locator('#secpill');
  ok('底部有一行秘書提你', await pill.count() === 1 && /秘書/.test(await pill.innerText()), await pill.count() && await pill.innerText());
  ok('最要緊嘅先講（落雨／有人改咗）', /(大雨|Tiffany)/.test(await pill.locator('.secpill-t').innerText()), await pill.locator('.secpill-t').innerText());

  console.log('\nB. 打開睇');
  await pill.locator('.secpill-go').click(); await p.waitForTimeout(500);
  const box = p.locator('#sec-brief .secbrief');
  ok('問 AI 一開，秘書先講', await box.count() === 1 && /落大雨/.test(await box.locator('.secb-say').innerText()));
  const items = await box.locator('.secb-list li').allInnerTexts();
  ok('逐樣列出嚟', items.some(t => /下一站/.test(t)) && items.some(t => /Day 2 天氣：大雨/.test(t)) && items.some(t => /Tiffany/.test(t)), items);
  ok('每樣有掣處理', await box.locator('.secb-list li .btn').count() >= 3);
  ok('佢建議嘅改動等你撳照做', await box.locator('.sec-plan [data-sec-go]').count() === 1 && /北村韓屋村/.test(await box.locator('.sec-plan').innerText()));
  ok('睇咗就冇咗紅點同提示', await p.locator('#btn-ai .secdot').count() === 0 && await p.locator('#secpill').count() === 0);
  await p.locator('.sheet-close').click(); await p.waitForTimeout(250);
  await p.locator('#btn-ai').click(); await p.waitForTimeout(400);
  ok('問 AI 一開得一行秘書提示，唔會塞滿字', await p.locator('.sheet #sec-line .secline').count() === 1 && await p.locator('.sheet .secb-list').count() === 0);
  ok('打字格喺度，可以接住問', await p.locator('#ai-q').isVisible());

  console.log('\nC. 接住問，佢記得自己講過咩');
  await p.locator('#ai-q').fill('好，照你講');
  await p.locator('[data-ai="ask"]').click(); await p.waitForTimeout(800);
  const follow = calls.filter(c => c.action === 'assistant').pop();
  ok('跟住問嗰陣，秘書講過嘅一齊帶返去', (follow.history || []).some(t => /秘書主動匯報/.test(t.q) && /落大雨/.test(t.a)), follow.history);

  ok('秘書 check 天氣唔使 AI 寫嘢', calls.filter(c => c.action === 'weather').every(c => c.noAi === true) && calls.some(c => c.action === 'weather'));
  console.log('\nD. 唔會亂嘥 AI');
  const n0 = calls.filter(c => c.action === 'assistant' && /自動 check/.test(c.question)).length;
  await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await p.waitForTimeout(800);
  ok('啱啱 check 完，返嚟 app 唔會即刻再 check', calls.filter(c => c.action === 'assistant' && /自動 check/.test(c.question)).length === n0);
  await p.locator('[data-secsheet]').click(); await p.waitForTimeout(400);
  await p.locator('[data-sec-re]').click(); await p.waitForTimeout(1500);
  ok('撳「再 check」就即刻再 check', calls.filter(c => c.action === 'assistant' && /自動 check/.test(c.question)).length === n0 + 1);
  ok('天氣三個鐘內唔使再問', calls.filter(c => c.action === 'weather').length === 1, calls.filter(c => c.action === 'weather').length);
  ok('冇 JS error', !errs.length, errs);
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
