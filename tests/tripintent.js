// Typed to the AI, two things it could never do by adding places: swap two
// days, and redo the whole trip. Both are now done directly.
//
//   node tests/tripintent.js        (needs a static server on :8799)
const { chromium } = require('playwright');
const { snap } = require('./fixture.js');
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c){ pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  → ' + JSON.stringify(x) : '')); } };

(async () => {
  const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  async function boot(){
    const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 900 } });
    const p = await ctx.newPage();
    const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.addInitScript(() => setInterval(() => { const y = document.querySelector('[role=alertdialog] [data-yes]'); if (y) y.click(); }, 200));
    const cur = JSON.parse(JSON.stringify(snap));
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
      // an older server, so the old way is still covered
      if (body.action === 'assistant') return r.fulfill({ status: 400, contentType: 'application/json', body: '{"error":"Unknown action"}' });
      if (body.action === 'day-plan'){
        const changes = (body.dayIds || []).flatMap(id => [['約 10:00', '新景點 ' + id, 'normal'], ['約 12:30', '平價午餐 ' + id, 'eat']]
          .map(([time, title, type]) => ({ op: 'add', dayId: id, stop: { time, title, type, desc: 'x' }, reason: '慳錢' })));
        const dayTitles = Object.fromEntries((body.dayIds || []).map(id => [id, '慳錢路線 ' + id]));
        return J({ ok: true, notes: '好', changes, dayTitles });
      }
      if (body.action === 'place-search'){
        const q = String(body.query || '');
        if (/樂天/.test(q)) return J({ ok: true, places: [{ name: '樂天酒店 首爾', address: '首爾中區乙支路 30', placeId: 'lotte', lat: 37.565, lng: 126.981 }] });
        return J({ ok: true, places: [{ name: q, placeId: 'p' + q.length, lat: 37.55, lng: 126.92, rating: /디자인|設計/.test(q) ? 4.6 : 4.1, ratingCount: 900 }] });
      }
      if (body.mode === 'stay-areas') return J({ ok: true, stays: { areas: [{ area: '弘大', best: true, pros: '平', cons: '嘈' }], plan: [{ fromDay: 1, toDay: 3, area: '弘大' }] } });
      if (body.mode === 'stay-suggest') return J({ ok: true, stays: { areas: [], plan: [], hotels: [
        { name: '弘大平價酒店', local: '홍대 호텔', area: '弘大', fromDay: 1, toDay: 3, highlights: ['近站'] },
        { name: '弘大設計酒店', local: '홍대 디자인 호텔', area: '弘大', fromDay: 1, toDay: 3, highlights: ['新'] }] } });
      if (body.action === 'ask') return J({ ok: true, aiSummary: /分配每日/.test(body.question) ? 'day1｜明洞｜x\nday2｜鍾路｜y\nday3｜聖水｜z' : '而家幾好。' });
      return J({ ok: true });
    });
    await p.route('**tile**', r => r.abort());
    await p.goto('http://localhost:8799/trip.html?trip=1', { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(1300);
    return { p, errs, saved, calls };
  }
  const last = saved => { const x = [...saved].reverse().find(v => v.snapshot); return x && x.snapshot; };
  const stops = (s, id) => s.days.find(d => d.id === id).items.filter(i => i.kind === 'stop').map(i => i.title);

  console.log('\nA. 喺某日「AI 諗行程」打「同第3日對調」');
  {
    const { p, errs, saved, calls } = await boot();
    await p.evaluate(() => document.querySelector('[data-go="day1"]').click()); await p.waitForTimeout(500);
    await p.locator('#dayai').click(); await p.waitForTimeout(300); await p.locator('#sp-all').click(); await p.waitForTimeout(300);
    await p.fill('#ai-q', '同第3日對調'); await p.locator('[data-ai="ask"]').click();
    await p.waitForTimeout(1200);
    const s = last(saved);
    ok('兩日成日對調咗', s && s.days[0].title === '聖水洞・咖啡一日' && s.days[2].title === '抵達・明洞落腳' && stops(s, 'day3').includes('明洞餃子'), s && s.days.map(d => d.title));
    ok('冇叫 AI 加地點', !calls.some(c => c.action === 'day-plan'));
    ok('冇 JS error', !errs.length, errs);
  }

  console.log('\nB. 問 AI 打「Day 2 同 Day 3 調轉」');
  {
    const { p, errs, saved, calls } = await boot();
    await p.locator('#btn-ai').click(); await p.waitForTimeout(300);
    await p.fill('#ai-q', 'Day 2 同 Day 3 調轉'); await p.locator('[data-ai="ask"]').click();
    await p.waitForTimeout(1200);
    const s = last(saved);
    ok('Day 2、3 對調咗', s && s.days[1].title === '聖水洞・咖啡一日' && stops(s, 'day3').includes('景福宮'), s && s.days.map(d => d.title));
    ok('冇問 AI', !calls.some(c => c.action === 'ask' && /調轉/.test(c.question || '')));
    ok('冇 JS error', !errs.length, errs);
  }

  console.log('\nC. 問 AI 打「全程改做慳錢路線」');
  {
    const { p, errs, saved, calls } = await boot();
    await p.locator('#btn-ai').click(); await p.waitForTimeout(300);
    await p.fill('#ai-q', '全程改做慳錢路線'); await p.locator('[data-ai="ask"]').click();
    await p.waitForFunction(() => /成個行程重新排好咗|排好咗/.test(document.body.innerText), null, { timeout: 30000 }).catch(() => {});
    await p.waitForTimeout(800);
    const s = last(saved);
    const plans = calls.filter(c => c.action === 'day-plan');
    ok('每日都由 AI 重新排', plans.flatMap(c => c.dayIds).sort().join() === 'day1,day2,day3', plans.map(c => c.dayIds));
    ok('要求帶埋去 AI', plans.every(c => /全程改做慳錢路線/.test(c.question)));
    ok('舊地點清走，新地點加咗', s && !stops(s, 'day2').includes('景福宮') && stops(s, 'day2').includes('新景點 day2'), s && stops(s, 'day2'));
    ok('標題跟新主題', s && s.days.every(d => /慳錢路線/.test(d.title)), s && s.days.map(d => d.title));
    ok('改動紀錄有清之前嗰版', saved.some(v => /清咗全程/.test(v.summary || '')));
    ok('冇 JS error', !errs.length, errs);
  }

  console.log('\nD. 問問題唔會清行程');
  {
    const { p, errs, saved, calls } = await boot();
    await p.locator('#btn-ai').click(); await p.waitForTimeout(300);
    await p.fill('#ai-q', '全程有冇咩要改？'); await p.locator('[data-ai="ask"]').click();
    await p.waitForTimeout(1200);
    ok('照問 AI', calls.some(c => c.action === 'ask'));
    ok('冇清任何嘢', !saved.some(v => /清咗全程/.test(v.summary || '')));
    ok('冇 JS error', !errs.length, errs);
  }
  console.log('\nE. 問 AI 打「酒店轉去樂天酒店首爾」');
  {
    const { p, errs, saved } = await boot();
    await p.locator('#btn-ai').click(); await p.waitForTimeout(300);
    await p.fill('#ai-q', '酒店轉去樂天酒店首爾'); await p.locator('[data-ai="ask"]').click();
    await p.waitForTimeout(1800);
    const s = last(saved);
    ok('住宿換咗做嗰間', s && s.stays.length === 1 && s.stays[0].name === '樂天酒店 首爾' && s.stays[0].placeId === 'lotte', s && s.stays);
    ok('成個行程都住佢', s && s.stays[0].from === 'day1' && s.stays[0].to === 'day3');
    ok('冇 JS error', !errs.length, errs);
  }

  console.log('\nF. 問 AI 打「幫我轉間近地鐵站平啲嘅酒店」');
  {
    const { p, errs, saved, calls } = await boot();
    await p.locator('#btn-ai').click(); await p.waitForTimeout(300);
    await p.fill('#ai-q', '幫我轉間近地鐵站平啲嘅酒店'); await p.locator('[data-ai="ask"]').click();
    await p.waitForFunction(() => /住宿換好咗/.test(document.body.innerText), null, { timeout: 20000 }).catch(() => {});
    await p.waitForTimeout(1200);
    const s = last(saved);
    ok('要求交咗俾 AI 搵酒店', calls.some(c => c.mode === 'stay-suggest' && /平啲/.test(c.text || '')));
    ok('換咗做 AI 揀嘅最好嗰間', s && s.stays.length === 1 && s.stays[0].name === '弘大設計酒店', [s && s.stays, await p.locator('body').innerText().then(t => t.slice(0, 300))]);
    ok('冇問 AI 傾偈', !calls.some(c => c.action === 'ask' && /平啲/.test(c.question || '')));
    ok('冇 JS error', !errs.length, errs);
  }

  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
