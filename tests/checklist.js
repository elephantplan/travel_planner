// A section the family wrote themselves is a checklist: all items show,
// each ticks off (saved with the trip), and a new one is typed straight in.
//
//   node tests/checklist.js        (needs a static server on :8799)
const { chromium } = require('playwright');
const { snap } = require('./fixture.js');
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c){ pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  → ' + JSON.stringify(x) : '')); } };

(async () => {
  const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const p = await (await b.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 900 } })).newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  const cur = JSON.parse(JSON.stringify(snap));
  cur.sections = [{ id: 's1', icon: '', title: '去到要做', sub: '', lines: ['飲益力多', '食布甸', '7仔Mix果汁', '買眼藥水', '買聖誕禮物', '買口罩', '買眼罩'], links: [], source: 'manual', topic: '', aiRefresh: false, where: 'extra' },
    { id: 's2', icon: '', title: 'AI 貼士', sub: '', lines: ['一', '二', '三', '四', '五', '六'], links: [], source: 'ai', topic: '貼士', aiRefresh: true, where: 'extra' }];
  const saved = [];
  await p.route('**/rest/v1/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await p.route('**/rest/v1/itinerary_versions**', r => {
    if (r.request().method() === 'POST'){ try { saved.push(JSON.parse(r.request().postData())); } catch (_){}
      return r.fulfill({ status: 201, contentType: 'application/json', body: '[]' }); }
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 1, created_at: '2026-09-20T00:00:00Z', edited_by: 'x', source: 'seed', summary: 's', snapshot: cur, has_snapshot: true }]) });
  });
  await p.route('**/functions/v1/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }));
  await p.route('**tile**', r => r.abort());
  await p.goto('http://localhost:8799/trip.html?trip=1', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(1300);
  const last = () => { const x = [...saved].reverse().find(v => v.snapshot); return x && x.snapshot; };
  await p.evaluate(() => document.querySelector('[data-go="overview"]').click()); await p.waitForTimeout(500);
  await p.evaluate(() => document.querySelector('[data-go-info]').click()); await p.waitForTimeout(400);
  if (await p.locator('[data-fold="extra"]').getAttribute('aria-expanded') !== 'true'){ await p.locator('[data-fold="extra"]').click(); await p.waitForTimeout(300); }
  const sec = p.locator('.usec', { hasText: '去到要做' });
  ok('七項全部見到，冇收埋', await sec.locator('.usec-chk').count() === 7 && await sec.locator('.usec-more').count() === 0);
  ok('冇「問 AI 攞最新資料」', await sec.locator('[data-secrefresh]').count() === 0);
  ok('AI 嘅仍然收埋第六項', await p.locator('.usec', { hasText: 'AI 貼士' }).locator('.usec-more').count() === 1);
  await sec.locator('[data-usectick]').nth(1).click();
  await p.waitForTimeout(1800);
  ok('剔咗：打剔同計數', await sec.locator('.usec-chk.done').count() === 1 && /1／7/.test(await sec.locator('h3').innerText()));
  ok('剔咗嘅存落行程', (last() || {}).sections && last().sections[0].done.includes('食布甸'), last() && last().sections[0].done);
  await sec.locator('.usec-addrow input').fill('買暖包');
  await sec.locator('.usec-addrow input').press('Enter');
  await p.waitForTimeout(300);
  ok('直接加咗新一項', await sec.locator('.usec-chk').count() === 8 && /買暖包/.test(await sec.innerText()));
  ok('格仔清空、仲可以再打', (await sec.locator('.usec-addrow input').inputValue()) === '' && await p.evaluate(() => document.activeElement && document.activeElement.closest('[data-usecaddrow]') !== null));
  await sec.locator('.usec-addrow input').fill('買藥膏'); await sec.locator('.usec-addrow button').click();
  await p.waitForTimeout(1800);
  ok('撳 + 都加得，存咗', last() && last().sections[0].lines.slice(-2).join() === '買暖包,買藥膏', last() && last().sections[0].lines);
  await sec.locator('[data-usecx]').first().click();
  await p.waitForTimeout(1800);
  ok('刪走一項', last() && !last().sections[0].lines.includes('飲益力多') && last().sections[0].lines.length === 8);
  ok('冇 JS error', !errs.length, errs);
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
