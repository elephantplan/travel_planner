// AI 諗行程 asked to find a restaurant gives several choices for the slot:
// pick one, the rest can be its backups. AI 助手 answers mark the places they
// recommend, and each gets a 「加去行程」 button.
//
//   node tests/aichoices.js        (needs a static server on :8799)
const { chromium } = require('playwright');
const { snap } = require('./fixture.js');
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c){ pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  → ' + JSON.stringify(x) : '')); } };

(async () => {
  const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const p = await (await b.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 900 } })).newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  const saved = [];
  const stops = sn => sn.days[1].items.filter(i => i.kind !== 'connector' && i.kind !== 'note' && i.title).map(s => s.title);
  const orig = stops(snap);
  await p.route('**/rest/v1/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await p.route('**/rest/v1/itinerary_versions**', r => {
    if (r.request().method() === 'POST'){ try { saved.push(JSON.parse(r.request().postData())); } catch (_){}
      return r.fulfill({ status: 201, contentType: 'application/json', body: '[]' }); }
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 1, created_at: '2026-09-20T00:00:00Z',
      edited_by: 'x', source: 'seed', summary: 's', snapshot: snap, has_snapshot: true }]) });
  });
  const asked = [], askBodies = [];
  await p.route('**/functions/v1/**', r => {
    let body = {}; try { body = JSON.parse(r.request().postData() || '{}'); } catch (_){}
    const j = o => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(o) });
    // an older server, so the old way is still covered
    if (body.action === 'assistant') return r.fulfill({ status: 400, contentType: 'application/json', body: '{"error":"Unknown action"}' });
    if (body.action === 'day-plan'){ asked.push(body.question);
      return j({ ok: true, notes: '', changes: ['甲', '乙', '丙'].map((n, k) => ({ op: 'add', dayId: 'day2', stop: { title: '餐廳' + n, time: '約 19:00', type: 'eat' }, reason: `選擇${k + 1}：好食` })) }); }
    if (body.action === 'ask'){ asked.push(body.question); askBodies.push(body);
      if (/第二間/.test(body.question)) return j({ ok: true, aiSummary: '**麵包戊** 朝早 8 點開：\n* 牛油可頌必食\n* 可以外賣' });
      return j({ ok: true, aiSummary: '可以試吓呢兩間：\n【推介】喫茶丁｜喫茶ティー｜老派咖啡店｜Day 2｜景福宮\n【推介】麵包戊｜パン戊｜早餐好｜Day 2｜最前\n記得早啲去。' }); }
    if (body.mode === 'near-search') return j({ ok: true, places: body.query === '喫茶ティー' ? [{ placeId: 'pKISSA', name: '喫茶ティー', lat: 37.58, lng: 126.98, meters: 320, rating: 4.4, ratingCount: 2180 }] : [] });
    return j({ ok: true });
  });
  await p.route('**tile**', r => r.abort());
  await p.goto('http://localhost:8799/trip.html?trip=1', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(1200);
  await p.evaluate(() => document.querySelector('[data-go="day2"]').click());
  await p.waitForTimeout(1000);
  const last = () => { const x = [...saved].reverse().find(v => v.snapshot); return x && x.snapshot; };

  await p.locator('#dayai').click(); await p.waitForTimeout(300); await p.locator('#sp-all').click();
  await p.waitForTimeout(300);
  await p.fill('#ai-q', '搵間晚餐餐廳');
  await p.locator('[data-ai="ask"]').click();
  await p.waitForTimeout(1000);
  ok('叫佢搵餐廳會叫 AI 俾幾個選擇', asked.some(q => /搵間晚餐/.test(q) && /3 至 5 個/.test(q)), asked);
  ok('同一時間嘅幾間變成一組選擇', await p.locator('.ai-opt').count() === 3 && await p.locator('.ai-optshead').count() === 1);
  ok('選擇唔會被「全部套用」一次過加晒', await p.locator('[data-applyall]').count() === 0);
  await p.locator('.ai-opt [data-apply]').nth(1).click();
  await p.waitForTimeout(2000);
  let d2 = last().days[1].items.filter(i => i.title && /^餐廳/.test(i.title));
  ok('揀咗嗰間加咗落去', d2.length === 1 && d2[0].title === '餐廳乙', d2.map(x => x.title));
  const other = p.locator('.ai-opt').nth(0);
  ok('其他有「加落行程」同「加做後備」', await other.locator('[data-apply]', { hasText: '加落行程' }).count() === 1 && await other.locator('[data-apply]', { hasText: '後備' }).count() === 1);
  await other.locator('[data-apply]', { hasText: '後備' }).click();
  await p.waitForTimeout(2000);
  d2 = last().days[1].items.filter(i => i.title && /^餐廳/.test(i.title));
  ok('第二個做咗後備', d2.length === 1 && (d2[0].alts || []).some(a => a.title === '餐廳甲'), d2.map(x => [x.title, (x.alts || []).map(a => a.title)]));
  await p.keyboard.press('Escape'); await p.waitForTimeout(300);
  await p.evaluate(() => { document.querySelectorAll('.layer, .sheet-layer').forEach(x => x.remove()); });

  // AI 助手
  await p.locator('#btn-ai').click(); await p.waitForTimeout(300);
  await p.fill('#ai-q', '附近有咩好咖啡店？');
  await p.locator('[data-ai="ask"]').click();
  await p.waitForTimeout(1000);
  ok('問嘢會叫 AI 標住推介地點', asked.some(q => /咖啡店？/.test(q) && /【推介】/.test(q)), asked);
  ok('每個推介地點都有「加去」', await p.locator('#ai-chat [data-askadd]').count() === 2, await p.locator('#ai-chat').innerText());
  ok('講明建議加去邊日邊個位', /加去 D2・「景福宮」之後/.test(await p.locator('#ai-chat').innerText()), await p.locator('#ai-chat').innerText());
  await p.waitForTimeout(800);
  ok('推介有 Google 評分、幾多人評同地圖連結', /4\.4\s*（2,180 個評價）/.test(await p.locator("#ai-chat").innerText()) && await p.locator('#ai-chat .rec-facts a[href*="google"]').count() >= 1, await p.locator('#ai-chat').innerText());
  await p.locator('#ai-chat [data-askadd]').first().click();
  await p.waitForTimeout(300);
  ok('加完個 AI 助手唔會關', await p.locator('#ai-chat').isVisible() && /已加去 D2/.test(await p.locator('#ai-chat').innerText()));
  // the second one: 改位置 → Day 1, after its first stop
  await p.locator('#ai-chat .rec-move').nth(1).click();
  await p.locator('#ai-chat .rw-day').nth(1).selectOption('day1');
  await p.locator('#ai-chat .rw-after').nth(1).selectOption({ index: 1 });
  await p.locator('#ai-chat .rw-go').nth(1).click();
  await p.waitForTimeout(3000);
  const sn = last();
  const r2 = sn.days[1].items.filter(i => i.kind === 'stop').map(i => i.title);
  const r1 = sn.days[0].items.filter(i => i.kind === 'stop').map(i => i.title);
  ok('第一個跟 AI 建議：Day 2 景福宮之後，連當地名', r2[1] === '喫茶丁' && sn.days[1].items.find(i => i.title === '喫茶丁').kr === '喫茶ティー' && sn.days[1].items.find(i => i.title === '喫茶丁').placeId === 'pKISSA', r2);
  ok('第二個改咗位：Day 1 第一個站之後', r1[1] === '麵包戊', r1);
  // a follow-up question carries the conversation, and both turns stay on screen
  await p.fill('#ai-q', '第二間幾點開？');
  await p.locator('[data-ai="ask"]').click();
  await p.waitForTimeout(1000);
  const fb = askBodies[askBodies.length - 1];
  ok('跟進問題會連埋之前講過嘅傳過去', fb && fb.history && fb.history.length === 1 && /咖啡店/.test(fb.history[0].q) && /喫茶丁/.test(fb.history[0].a), fb && fb.history);
  ok('兩輪問答都留喺畫面', await p.locator('#ai-chat .ai-turn').count() === 2 && await p.locator('#ai-chat .ai-q').nth(1).innerText() === '第二間幾點開？');
  const ans = await p.locator('#ai-chat .ai-turn').nth(1).locator('.qa-a').innerHTML();
  ok('** 變粗體、* 變「・」，冇殘留星號', /<b>麵包戊<\/b>/.test(ans) && /・牛油可頌/.test(ans) && !/\*/.test(ans), ans);
  ok('有「新對話」掣，輸入格講明會記得', await p.locator('#ai-new').isVisible() && /記得上面/.test(await p.getAttribute('#ai-q', 'placeholder')));
  await p.locator('.sheet-close').click(); await p.waitForTimeout(300);
  await p.locator('#btn-ai').click(); await p.waitForTimeout(300);
  ok('閂咗再開，對話仲喺度', await p.locator('#ai-chat .ai-turn').count() === 2);
  await p.locator('#ai-new').click(); await p.waitForTimeout(200);
  ok('撳「新對話」就清空', await p.locator('#ai-chat .ai-turn').count() === 0 && await p.locator('#ai-new').isHidden());
  ok('叫 AI 每樣俾幾個選擇', asked.some(q => /3 至 5 個唔同選擇/.test(q)));
  ok('冇 JS error', !errs.length, errs);
  await b.close();
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
