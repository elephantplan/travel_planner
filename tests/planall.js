// Days left empty (the first plan died): the overview says so, shows the
// trip's own wants to edit, and one tap plans them with those wants.
//
//   node tests/planall.js        (needs a static server on :8799)
const { chromium } = require('playwright');
const { snap } = require('./fixture.js');
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c){ pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  → ' + JSON.stringify(x) : '')); } };

(async () => {
  const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 900 } });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  const cur = JSON.parse(JSON.stringify(snap));
  cur.tripBrief = '你係一個廣東話（香港口語）旅遊助理，幫緊去 首爾（2026-10-01 至 2026-10-03）嘅一次旅行。想食韓牛同去聖水';
  const saved = [], calls = [];
  await p.route('**/rest/v1/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await p.route('**/rest/v1/itinerary_versions**', r => {
    if (r.request().method() === 'POST'){ try { saved.push(JSON.parse(r.request().postData())); } catch (_){}
      return r.fulfill({ status: 201, contentType: 'application/json', body: '[]' }); }
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 1, created_at: '2026-09-20T00:00:00Z',
      edited_by: 'x', source: 'seed', summary: 's', snapshot: cur, has_snapshot: true }]) });
  });
  await p.route('**/functions/v1/**', async r => {
    let body = {}; try { body = JSON.parse(r.request().postData() || '{}'); } catch (_){}
    calls.push(body);
    const J = o => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(o) });
    if (body.action === 'day-plan') return J({ ok: true, notes: '', changes: (body.dayIds || []).flatMap(id => [
      { op: 'add', dayId: id, stop: { time: '約 10:00', title: '聖水咖啡 ' + id, type: 'normal' } },
      { op: 'add', dayId: id, stop: { time: '約 19:00', title: '韓牛 ' + id, type: 'eat' } }]), dayTitles: { day3: '聖水・韓牛' } });
    return J({ ok: true });
  });
  await p.route('**tile**', r => r.abort());
  await p.goto('http://localhost:8799/trip.html?trip=1', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(1300);

  const card = p.locator('.planall');
  ok('主頁有「仲係空白」卡', await card.count() === 1 && /1 日仲係空白/.test(await card.innerText()), await card.count());
  ok('顯示開 trip 時嘅要求（冇前面嗰句設定）', await p.inputValue('#planall-want') === '想食韓牛同去聖水');
  await p.fill('#planall-want', '想食韓牛同去聖水，唔好太趕');
  await p.locator('#planall-go').click();
  await p.waitForFunction(() => /排好咗/.test(document.body.innerText), null, { timeout: 20000 }).catch(() => {});
  await p.waitForTimeout(800);
  const last = [...saved].reverse().find(v => v.snapshot);
  const s = last && last.snapshot;
  const plan = calls.find(c => c.action === 'day-plan');
  ok('淨係排空白嗰日', plan && plan.dayIds.join() === 'day3', plan && plan.dayIds);
  ok('改過嘅要求帶埋去 AI', plan && /唔好太趕/.test(plan.brief || ''), plan && plan.brief);
  ok('要求存低咗', s && /想食韓牛同去聖水，唔好太趕$/.test(s.tripBrief) && /^你係一個廣東話/.test(s.tripBrief), s && s.tripBrief);
  ok('Day 3 有地點', s && s.days[2].items.some(i => i.title === '韓牛 day3'));
  ok('其他日冇郁', s && s.days[1].items.filter(i => i.kind === 'stop').length === 3);
  ok('排完張卡收埋', await p.locator('.planall').count() === 0);
  ok('冇 JS error', !errs.length, errs);
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
