// 行程顧問: with no question asked, the secretary reads the whole trip and
// says which travel card or pass to buy, what is right beside each day's
// stops (added in one tap, after the stop it is beside), and what to book.
//
//   node tests/review.js        (needs a static server on :8799)
const { chromium } = require('playwright');
const { snap: base } = require('./fixture.js');
const snap = JSON.parse(JSON.stringify(base));
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c){ pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  → ' + JSON.stringify(x) : '')); } };
const REVIEW = { ok: true, summary: '行程排得幾好，D2 景福宮隔籬嘅通仁市場好易 miss。',
  passes: [{ name: 'T-money 交通卡', kr: '티머니', price: '大約 ₩4,000', covers: '地鐵巴士', worth: '你哋三日大約搭 12 程，一定要有', verdict: 'buy', where: '便利店買' },
           { name: '首爾轉轉卡', kr: '', price: '大約 ₩15,000', covers: '無限次地鐵', worth: '用你行程計唔抵', verdict: 'skip', where: '' }],
  nearby: [
    { day: 'day2', near: '景福宮', name: '通仁市場', kr: '통인시장', kind: 'eat', why: '銅錢便當，行過去 8 分鐘', placeId: 'pTONG', gname: '통인시장', lat: 37.5809, lng: 126.9700, meters: 600, rating: 4.3 },
    { day: 'day1', near: '明洞餃子', name: '明洞聖堂', kr: '명동성당', kind: 'see', why: '食完餃子行兩步', placeId: 'pCATH', gname: '명동성당', lat: 37.5633, lng: 126.9873, meters: 250, rating: 4.6 },
  ],
  tips: [{ kind: 'booking', title: '南山塔要早買飛', detail: '黃昏人多，網上買定。', day: 'day2' }] };

(async () => {
  const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const p = await (await b.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } })).newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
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
    if (body.action === 'trip-review') return J(REVIEW);
    return J({ ok: true });
  });
  await p.route('**tile**', r => r.abort());
  await p.goto('http://localhost:8799/trip.html?trip=1', { waitUntil: 'domcontentloaded' });
  await p.evaluate(() => document.querySelector('[data-go="overview"]') && document.querySelector('[data-go="overview"]').click());
  await p.waitForTimeout(8500);
  const last = () => { const x = [...saved].reverse().find(v => v.snapshot); return x && x.snapshot; };
  const rv = calls.filter(c => c.action === 'trip-review');

  console.log('\nA. 自己睇成個行程');
  ok('冇問都自己去睇', rv.length === 1 && Array.isArray(rv[0].itinerary && rv[0].itinerary.days), rv.length);
  const card = p.locator('[data-ovcard="review"]');
  const txt = await card.innerText().catch(() => '');
  ok('總覽有「睇過你個行程」卡', /睇過你個行程/.test(txt), txt.slice(0, 80));
  ok('講交通卡要唔要買', /T-money 交通卡/.test(txt) && /要買/.test(txt) && /唔使買/.test(txt));
  ok('講埋點解（用佢行程計）', /三日大約搭 12 程/.test(txt));
  ok('順路景點寫明近邊個站、行幾耐', /通仁市場/.test(txt) && /近「景福宮」・行 10 分鐘/.test(txt), txt);
  ok('要訂嘅嘢', /南山塔要早買飛/.test(txt));

  console.log('\nA2. 問 AI 一行提你有建議，撳入去睇');
  await p.locator('#btn-ai').click(); await p.waitForTimeout(500);
  ok('問 AI 一開只係一行「N 個建議」', /個建議/.test(await p.locator('.sheet .secline').innerText().catch(() => '')) && await p.locator('.sheet #ai-feed').count() === 0);
  await p.locator('[data-secsheet]').click(); await p.waitForTimeout(500);
  const feed = p.locator('#ai-feed');
  const ft = await feed.innerText().catch(() => '');
  ok('問 AI 一開就有建議', /我建議/.test(ft), ft.slice(0, 60));
  ok('有交通卡建議', /要買：T-money 交通卡/.test(ft));
  ok('有順路地方，撳得加', /順路：(通仁市場|明洞聖堂)/.test(ft) && await feed.locator('[data-rvadd]').count() >= 1);
  ok('每張都有「問多啲」', await feed.locator('[data-feedask]').count() >= 2);
  const fc = feed.locator('.feed-card').first();
  await fc.locator('.adv-h').click(); await p.waitForTimeout(150);
  ok('撳張建議會打開睇晒全文', await fc.evaluate(e => e.classList.contains('open') && getComputedStyle(e.querySelector('.adv-d')).webkitLineClamp !== '2'));
  const before = calls.filter(c => c.action === 'assistant' && !c.proactive).length;
  // 問多啲 goes back to 問 AI and asks
  await feed.locator('[data-feedask]').first().click(); await p.waitForTimeout(900);
  const q = calls.filter(c => c.action === 'assistant' && !c.proactive);
  ok('撳「問多啲」就問 AI 嗰樣嘢', q.length === before + 1 && /T-money/.test(q[q.length - 1].question), q.length && q[q.length - 1].question);
  ok('顯示建議唔使額外叫 AI', calls.filter(c => c.action === 'trip-review').length === 1);
  await p.locator('#ai-new').click().catch(() => {}); await p.waitForTimeout(200);
  await p.keyboard.press('Escape'); await p.waitForTimeout(300);

  console.log('\nB. 每日都見到順路可以去埋');
  await p.evaluate(() => document.querySelector('[data-go="day2"]').click()); await p.waitForTimeout(600);
  const box = p.locator('.rv-day-box');
  ok('Day 2 有「順路可以去埋」', /順路可以去埋/.test(await box.innerText().catch(() => '')));
  ok('只出 Day 2 嘅', /通仁市場/.test(await box.innerText()) && !/明洞聖堂/.test(await box.innerText()));
  await box.locator('[data-rvadd]').click(); await p.waitForTimeout(1800);
  const t = last().days[1].items.filter(i => i.kind === 'stop').map(i => i.title);
  ok('加咗，放喺景福宮後面', t.indexOf('通仁市場') === t.indexOf('景福宮') + 1, t);
  const st = last().days[1].items.find(i => i.title === '通仁市場');
  ok('睇過嘅存咗落行程，下次唔使再問', (last() || {}).review && last().review.nearby.length === 2);
  ok('帶埋 Google 位置', st && st.placeId === 'pTONG' && Math.abs(st.lat - 37.5809) < 1e-6);
  ok('加咗就唔再出', await p.locator('.rv-day-box').count() === 0);

  console.log('\nC. 行程改咗會再睇');
  await p.evaluate(() => document.querySelector('[data-go="overview"]').click()); await p.waitForTimeout(500);
  ok('講明行程改過，可以再睇', /行程改過，撳我再睇/.test(await card.innerText()));
  ok('行程改咗唔會自己再睇（慳 token）', calls.filter(c => c.action === 'trip-review').length === 1);
  await card.locator('.rv-stale').click(); await p.waitForTimeout(1200);
  ok('撳咗再睇', calls.filter(c => c.action === 'trip-review').length === 2);
  await p.locator('#btn-ai').click(); await p.waitForTimeout(400);
  await p.fill('#ai-q', '要買咩卡？'); await p.locator('[data-ai="ask"]').click(); await p.waitForTimeout(800);
  const ask = calls.filter(c => c.action === 'assistant' && !c.proactive).pop();
  ok('問 AI 會知道之前睇過咩', ask && /T-money/.test(ask.context || ''), ask && ask.context);
  await p.keyboard.press('Escape'); await p.waitForTimeout(300);
  await card.screenshot({ path: '/tmp/claude-0/review.png' });
  ok('冇 JS 錯誤', errs.length === 0, errs);
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
