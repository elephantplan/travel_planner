// A walk through the app as a person would use it, checking the things
// that only show up when you actually use it: every item in 全部功能 opens
// something, 加地點 asks which day, the card switch says what it will do,
// 問 AI keeps its box on screen for a follow-up and doesn't look like a
// page you're on, no text box is small enough for the iPhone to zoom into,
// and nothing is wider than the screen.
//
//   node tests/walkthrough.js        (needs a static server on :8799)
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
  // a trip that starts in three weeks
  const iso = d => d.toISOString().slice(0, 10), st = new Date(); st.setDate(st.getDate() + 21);
  const en = new Date(st); en.setDate(st.getDate() + 2); cur.meta.dateStart = iso(st); cur.meta.dateEnd = iso(en);
  let asks = 0;
  await p.route('**/rest/v1/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await p.route('**/rest/v1/itinerary_versions**', r => r.request().method() === 'POST' ? r.fulfill({ status: 201, body: '[]' })
    : r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 1, created_at: '2026-09-20T00:00:00Z', edited_by: 'x', source: 'seed', summary: 's', snapshot: cur, has_snapshot: true }]) }));
  await p.route('**/functions/v1/**', r => { let body = {}; try { body = JSON.parse(r.request().postData() || '{}'); } catch (_){}
    if (body.action === 'assistant' && /自動 check/.test(body.question || '')) return r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true,"reply":"","actions":[]}' });
    if (body.action === 'assistant'){ asks++; return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true,
      reply: asks === 1 ? '既然 12月30同31日兩間教堂都關門，建議將輕井澤行程調去 1月1日（Day 3），咁就可以參觀到有開嘅輕井澤高原教會。' : '可以，Day 3 夜晚都有好多選擇。',
      actions: asks === 1 ? [{ do: 'swap_days', a: 'day2', b: 'day3' }] : [] }) }); }
    return r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }); });
  await p.route('**tile**', r => r.abort());
  await p.goto('http://localhost:8799/trip.html?trip=1', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(1300);
  const noSideways = async () => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1 &&
    [...document.querySelectorAll('.sheet')].every(s => s.scrollWidth <= s.clientWidth + 1));
  const smallBoxes = async () => p.evaluate(() => [...document.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea, select')]
    .filter(e => e.offsetParent && parseFloat(getComputedStyle(e).fontSize) < 16).map(e => (e.id || e.className) + ':' + getComputedStyle(e).fontSize));

  console.log('\nA. 底部 bar');
  const bg = await p.evaluate(() => getComputedStyle(document.querySelector('#btn-ai')).backgroundImage + '|' + getComputedStyle(document.querySelector('#btn-ai')).backgroundColor);
  ok('問 AI 唔似係「而家喺呢頁」（冇實色底）', /none\|rgba\(0, 0, 0, 0\)/.test(bg), bg);
  await p.locator('#btn-today').click(); await p.waitForTimeout(400);
  ok('未出發撳「今日」去 Day 1', await p.evaluate(() => !!document.querySelector('[data-go="day1"][aria-selected="true"]')));

  console.log('\nB. 全部功能：每一樣都開到嘢');
  const keys = ['add', 'dates', 'tripinfo', 'stays', 'boards', 'info', 'offline', 'notes', 'memory', 'display', 'history', 'share'];
  for (const k of keys){
    await p.evaluate(() => { document.querySelectorAll('.sheet-close').forEach(x => x.click()); });
    await p.waitForTimeout(150);
    await p.locator('#btn-all').click(); await p.waitForTimeout(250);
    const label = (await p.locator(`[data-all="${k}"]`).innerText()).trim();
    const before = await p.evaluate(() => location.hash + '|' + document.querySelector('#app').innerText.length);
    await p.locator(`[data-all="${k}"]`).click(); await p.waitForTimeout(500);
    const after = await p.evaluate(k => ({ sheet: !!document.querySelector('.sheet'), title: (document.querySelector('.sheet h3') || {}).textContent || '', app: location.hash + '|' + document.querySelector('#app').innerText.length,
      fold: document.querySelector(`[data-fold="${k}"]`)?.getAttribute('aria-expanded') === 'true' }), k);
    ok(`「${label}」有反應`, after.sheet || after.app !== before || after.fold, after);
    ok(`「${label}」冇打橫爆出畫面`, await noSideways());
    if (k === 'add') ok('加地點先問加去邊日', /加去邊日/.test(after.title) && await p.locator('[data-pickday]').count() === 3, after.title);
  }
  await p.evaluate(() => { document.querySelectorAll('.sheet-close').forEach(x => x.click()); }); await p.waitForTimeout(200);

  console.log('\nC. 加地點：揀日子');
  await p.locator('#btn-all').click(); await p.waitForTimeout(250);
  await p.locator('[data-all="add"]').click(); await p.waitForTimeout(300);
  await p.locator('[data-pickday="day3"]').click(); await p.waitForTimeout(500);
  ok('揀 Day 3 就開 Day 3 加地點', await p.locator('.sheet h3', { hasText: '加地點' }).count() === 1 && await p.evaluate(() => !!document.querySelector('[data-go="day3"][aria-selected="true"]')));
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);

  console.log('\nD. 地點卡開關講明會做咩');
  await p.evaluate(() => { localStorage.removeItem('dumbofly_cards'); }); await p.reload(); await p.waitForTimeout(1300);
  await p.evaluate(() => document.querySelector('[data-go="day2"]').click()); await p.waitForTimeout(400);
  const openDisp = async () => { await p.locator('#btn-all').click(); await p.waitForTimeout(250); await p.locator('[data-all="display"]').click(); await p.waitForTimeout(250); };
  await openDisp();
  const l1 = (await p.locator('[data-disp="cards"]').innerText()).trim();
  ok('精簡嗰陣寫「轉做詳細」', /轉做詳細/.test(l1) && await p.locator('.stopcard.compact').count() > 0, l1);
  await p.locator('[data-disp="cards"]').click(); await p.waitForTimeout(300);
  ok('撳咗真係變詳細', await p.locator('.stopcard.compact').count() === 0);
  await openDisp();
  ok('而家寫「轉做精簡」', /轉做精簡/.test(await p.locator('[data-disp="cards"]').innerText()));
  await p.locator('[data-disp="cards"]').click(); await p.waitForTimeout(300);

  console.log('\nE. 問 AI：答完可以繼續問');
  await p.locator('#btn-ai').click(); await p.waitForTimeout(300);
  ok('打字格字夠大，iPhone 唔會放大', !(await smallBoxes()).length, await smallBoxes());
  await p.fill('#ai-q', 'Both churches are closed on 30th and 31st December. For 1st and 2nd January, Karuizawa Kogen Church is open but Stone Church is not open for free visit (without staff). 咁教堂點安排最好？');
  await p.locator('[data-ai="ask"]').click(); await p.waitForTimeout(1200);
  ok('答案出咗、有「照做」', await p.locator('.sec-plan [data-sec-go]').count() === 1);
  ok('長英文都冇爆出畫面', await noSideways());
  const box = await p.evaluate(() => { const r = document.querySelector('#ai-q').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; });
  ok('答完打字格仍然喺畫面見到', box);
  await p.fill('#ai-q', '咁 Day 3 夜晚食咩好？'); await p.locator('[data-ai="ask"]').click(); await p.waitForTimeout(1000);
  ok('可以直接繼續問', asks === 2 && /夜晚都有好多選擇/.test(await p.locator('#ai-chat').innerText()));
  ok('全個 app 冇細過 16px 嘅打字格', !(await smallBoxes()).length, await smallBoxes());
  ok('冇 JS error', !errs.length, errs);
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
