// 「你想點？」: an answer ends with a few choices to tap, like a friend
// asking which way to go. A tapped one is marked and the rest fade; picking
// a place adds it and tells the AI; 「再俾其他推介」 asks again without the
// places already offered; a name in the answer jumps to its card. The
// secretary has a face and a name the family can change.
//
//   node tests/choices.js        (needs a static server on :8799)
const { chromium } = require('playwright');
const { snap } = require('./fixture.js');
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c){ pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  → ' + JSON.stringify(x) : '')); } };

const place = (name, kr, detail) => ({ kind: 'place', title: name, detail, why: '', place: { name, kr, day: 'day2', after: '北村韓屋村' }, actions: [] });
const answer = (summary, places, choices) => {
  const advice = places;
  return { ok: true, summary, advice, choices, followups: [], sources: [],
    reply: summary + '\n' + advice.map(x => `【推介】${x.place.name}｜${x.place.kr}｜${x.detail}｜Day 2｜${x.place.after}`).join('\n'), actions: [] };
};
const FIRST = answer('明白，咁就揀近北村嘅。我自己會揀明洞烤肉，因為唔使排太耐。你想點？',
  [place('明洞烤肉', '명동고기', '韓牛好食。'), place('廣藏市場', '광장시장', '綠豆煎餅。')],
  [{ label: '揀明洞烤肉', kind: 'pick', ref: 0 }, { label: '揀廣藏市場', kind: 'pick', ref: 1 }, { label: '再俾其他推介', kind: 'more' }, { label: '平價啲', kind: 'refine' }]);
const MORE = answer('仲有呢兩間。', [place('土俗村蔘雞湯', '토속촌', '人蔘雞湯。'), place('陳玉華一隻雞', '진옥화할매원조닭한마리', '一隻雞。')],
  [{ label: '揀土俗村蔘雞湯', kind: 'pick', ref: 0 }, { label: '再俾其他推介', kind: 'more' }]);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

(async () => {
  const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const p = await (await b.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } })).newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  const asks = [], saved = [];
  await p.route('**/rest/v1/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await p.route('**/rest/v1/itinerary_versions**', r => {
    if (r.request().method() === 'POST'){ try { saved.push(JSON.parse(r.request().postData())); } catch (_){}
      return r.fulfill({ status: 201, contentType: 'application/json', body: '[]' }); }
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 1, created_at: '2026-09-20T00:00:00Z', edited_by: 'x', source: 'seed', summary: 's', snapshot: snap, has_snapshot: true }]) });
  });
  await p.route('**/functions/v1/place-photo-store', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, url: 'http://localhost:8799/pic.png', urls: ['http://localhost:8799/pic.png'] }) }));
  await p.route('**/pic.png', r => r.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
  await p.route('**/functions/v1/ai-assistant', r => {
    let body = {}; try { body = JSON.parse(r.request().postData() || '{}'); } catch (_){}
    const J = o => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(o) });
    if (body.action === 'assistant'){
      asks.push(body);
      if (/再俾其他/.test(body.question)) return J(MORE);
      if (/我揀/.test(body.question)) return J(answer('好，加咗。去之前記得預約。', [place('南山塔', '남산타워', '睇夜景。')], [{ label: '點去南山塔？', kind: 'ask' }]));
      return J(FIRST);
    }
    if (body.action === 'place-search') return J({ ok: true, places: [{ name: body.query, placeId: 'pid-' + body.query.length, lat: 37.57, lng: 126.98, rating: 4.5, ratingCount: 800 }] });
    return J({ ok: true });
  });
  await p.route('**tile**', r => r.abort());
  await p.goto('http://localhost:8799/trip.html?trip=1', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(1300);
  await p.evaluate(() => document.querySelector('[data-go="day2"]').click()); await p.waitForTimeout(500);

  console.log('\nA. 秘書有樣有名');
  await p.locator('#btn-ai').click(); await p.waitForTimeout(400);
  ok('問 AI 頂部有大象同個名', await p.locator('.sheet .ai-head .ele').count() === 1 && /象秘書/.test(await p.locator('.sheet .ai-head').innerText()));

  console.log('\nB. 你想點？');
  await p.fill('#ai-q', 'Day 2 夜晚食咩好'); await p.locator('[data-ai="ask"]').click(); await p.waitForTimeout(1500);
  const t1 = p.locator('#ai-chat .ai-turn').first();
  ok('答案開頭有秘書個頭像', await t1.locator('.adv-who .ele').count() === 1);
  ok('會講自己揀邊個', /我自己會揀明洞烤肉/.test(await t1.locator('.adv-sum').innerText()));
  ok('最尾有一排選項', (await t1.locator('.adv-ch').allInnerTexts()).map(x => x.trim()).join('|') === '揀明洞烤肉|揀廣藏市場|再俾其他推介|平價啲', await t1.locator('.adv-ch').allInnerTexts());
  ok('冇咗舊嘅細 chip', await t1.locator('.adv-fu, .adv-clar').count() === 0);
  ok('地方卡有相', await t1.locator('.adv.has-thumb .adv-thumb').count() >= 1, await t1.locator('.adv-thumb').count());
  await t1.locator('.adv-sum [data-goadv="0"]').click(); await p.waitForTimeout(300);
  ok('答案入面個名撳得，跳去嗰張卡', await t1.locator('[data-adv="0"].adv-flash').count() === 1);
  ok('冇打橫走位', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

  console.log('\nC. 撳「再俾其他推介」');
  await t1.locator('[data-ch="2"]').click(); await p.waitForTimeout(1500);
  ok('撳咗嗰個打剔，其他變淡', await t1.locator('.adv-ch.on').count() === 1 && /再俾其他推介/.test(await t1.locator('.adv-ch.on').innerText()) && await t1.locator('.adv-ch.off').count() === 3);
  ok('唔撳得第二次', await t1.locator('.adv-ch:not([disabled])').count() === 0);
  const more = asks[asks.length - 1];
  ok('當你講咗嗰句', more.question === '再俾其他推介');
  ok('話埋 AI 之前推介過邊幾間', ['明洞烤肉', '廣藏市場'].every(n => (more.exclude || []).includes(n)), more.exclude);
  const t2 = p.locator('#ai-chat .ai-turn').last();
  ok('出咗新推介', /土俗村蔘雞湯/.test(await t2.innerText()));

  console.log('\nD. 撳「揀」：幫你加，再接住講');
  const n0 = saved.length;
  await t2.locator('[data-ch="0"]').click(); await p.waitForTimeout(2500);
  const last = [...saved].reverse().find(v => v.snapshot);
  ok('加咗去 Day 2', saved.length > n0 && last && last.snapshot.days.find(d => d.id === 'day2').items.some(i => /土俗村/.test(i.title || '')), last && last.snapshot.days.find(d => d.id === 'day2').items.map(i => i.title));
  ok('自動話 AI 知揀咗邊個', /我揀「土俗村蔘雞湯」/.test(asks[asks.length - 1].question), asks[asks.length - 1].question);
  ok('AI 接住講下一步', /去之前記得預約/.test(await p.locator('#ai-chat .ai-turn').last().innerText()));

  console.log('\nE. 揀咗邊個會記得');
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);
  await p.locator('#btn-ai').click(); await p.waitForTimeout(500);
  await p.locator('#ai-chat .ai-turn').first().locator('.ai-q').click(); await p.waitForTimeout(200);
  ok('重新打開，「再俾其他推介」仲係揀咗', /再俾其他推介/.test(await p.locator('#ai-chat .ai-turn').first().locator('.adv-ch.on').innerText()));

  console.log('\nF. 改秘書個名');
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);
  await p.locator('#btn-all').click(); await p.waitForTimeout(300);
  await p.locator('[data-all="memory"]').click(); await p.waitForTimeout(300);
  await p.fill('#ai-name', '小象'); await p.locator('#ai-name-go').click();
  await p.waitForFunction(() => true, null, { timeout: 100 }); await p.waitForTimeout(2500);
  ok('存咗新名', saved.some(v => v.snapshot && v.snapshot.aiName === '小象'), saved.slice(-2).map(v => v.summary));
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);
  await p.locator('#btn-ai').click(); await p.waitForTimeout(400);
  ok('問 AI 頂部即刻用新名', /小象/.test(await p.locator('.sheet .ai-head').innerText()));
  ok('答案開頭都係新名', /小象/.test(await p.locator('#ai-chat .ai-turn').last().locator('.adv-who').innerText()));
  ok('冇 JS error', !errs.length, errs);
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
