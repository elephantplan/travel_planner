// 問 AI like a secretary who knows the place: one question gets a short
// answer and several pieces of advice as cards, each with its own button,
// then what to ask next. It remembers what the family tells it, and keeps an
// eye on what they ask it to watch.
//
//   node tests/advice.js        (needs a static server on :8799)
const { chromium } = require('playwright');
const { snap } = require('./fixture.js');
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c){ pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  → ' + JSON.stringify(x) : '')); } };

const ADVICE = {
  ok: true, summary: '我最推薦食烤肉，近南山塔，夜晚睇完夜景就到。',
  advice: [
    { kind: 'place', title: '明洞烤肉', detail: '行 10 分鐘，韓牛好食。', why: '啱老人家，唔使排太耐', place: { name: '明洞烤肉', kr: '명동고기', day: 'day2', after: '北村韓屋村' }, actions: [] },
    { kind: 'place', title: '廣藏市場', detail: '綠豆煎餅、生拌牛肉。', why: '', place: { name: '廣藏市場', kr: '광장시장', day: 'day2', after: '北村韓屋村' }, actions: [] },
    { kind: 'change', title: '景福宮早啲去', detail: '9:30 開門就入，避開旅行團。', why: '', place: null, actions: [{ do: 'set_time', day: 'day2', title: '景福宮', time: '約 09:30' }] },
    { kind: 'warn', title: '北村唔好太夜', detail: '17:00 後居民區要靜。', why: '', place: null, actions: [{ do: 'remove_stop', day: 'day2', title: '北村韓屋村' }] },
    { kind: 'booking', title: '南山纜車要排', detail: '黃昏排 40 分鐘，早啲上。', why: '', place: null, actions: [] },
  ],
  followups: ['烤肉要唔要訂位？', '落雨點算？', '附近有冇甜品？'],
  clarify: { q: '想食貴啲定平啲？', options: ['平價', '中價', '高級'] },
  sources: [{ title: 'visitkorea', uri: 'https://example.com/a' }],
};
ADVICE.reply = ADVICE.summary + '\n' + ADVICE.advice.map(x => x.place ? `【推介】${x.place.name}｜${x.place.kr}｜${x.detail}｜Day 2｜${x.place.after}` : `・${x.title}：${x.detail}`).join('\n');
ADVICE.actions = ADVICE.advice.flatMap(x => x.actions);

(async () => {
  const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const p = await (await b.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } })).newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.clock.setFixedTime(new Date('2026-10-24T10:00:00'));
  const calls = [], saved = [];
  let wxSummary = '10-24: 晴，10–18°C，降雨機率10%\n10-25: 晴，9–17°C，降雨機率10%';
  let next = null;   // the next ordinary answer
  await p.route('**/rest/v1/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await p.route('**/rest/v1/itinerary_versions**', r => {
    if (r.request().method() === 'POST'){ try { saved.push(JSON.parse(r.request().postData())); } catch (_){}
      return r.fulfill({ status: 201, contentType: 'application/json', body: '[]' }); }
    if (/select=id,created_at,edited_by/.test(r.request().url())) return r.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 1, created_at: '2026-09-20T00:00:00Z', edited_by: 'x', source: 'seed', summary: 's', snapshot: snap, has_snapshot: true }]) });
  });
  await p.route('**/functions/v1/**', r => {
    let body = {}; try { body = JSON.parse(r.request().postData() || '{}'); } catch (_){}
    calls.push(body);
    const J = o => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(o) });
    if (body.action === 'weather') return J({ ok: true, summary: wxSummary, aiSummary: '' });
    if (body.action === 'assistant' && body.proactive) return J({ ok: true, summary: '今日天氣好，照原定。', advice: [{ kind: 'tip', title: '帶水', detail: '景福宮好大，帶定水。', why: '', place: null, actions: [] }], followups: ['今晚食咩好？'], reply: '今日天氣好，照原定。', actions: [] });
    if (body.action === 'assistant'){ const o = next || ADVICE; next = null; return J(o); }
    if (body.action === 'place-search') return J({ ok: true, places: [] });
    return J({ ok: true });
  });
  await p.route('**tile**', r => r.abort());
  await p.goto('http://localhost:8799/trip.html?trip=1', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(3500);
  const ask = async text => { await p.fill('#ai-q', text); await p.locator('[data-ai="ask"]').click(); await p.waitForTimeout(900); };
  const asked = () => calls.filter(c => c.action === 'assistant' && !c.proactive);

  console.log('\nA. 一問，幾條建議');
  await p.locator('#btn-ai').click(); await p.waitForTimeout(400);
  await ask('Day 2 夜晚食咩好');
  const turn = p.locator('#ai-chat .ai-turn').last();
  ok('先答一句', /最推薦食烤肉/.test(await turn.locator('.adv-sum').innerText()));
  ok('跟住有幾張建議卡', await turn.locator('.adv').count() === 5, await turn.locator('.adv').count());
  ok('卡有標題、內容、原因', /明洞烤肉/.test(await turn.locator('.adv').first().innerText()) && /啱老人家/.test(await turn.locator('.adv').first().innerText()));
  ok('推介嘅地方有「加去行程」', await turn.locator('.adv-place .usec-add').count() === 2);
  ok('要改嘅建議各自有「照做」', await turn.locator('.adv-change [data-sec-go]').count() === 1 && await turn.locator('.adv-warn [data-sec-go]').count() === 1);
  ok('有資料來源', /visitkorea/.test(await turn.locator('.adv-src').innerText()));
  ok('有「你可能想問」', (await turn.locator('.adv-fu [data-fu]').allInnerTexts()).length === 3);
  ok('AI 唔夠資料會問你，有選項', (await turn.locator('.adv-clar [data-fu]').allInnerTexts()).join('|') === '平價|中價|高級');
  const sent = asked()[0];
  ok('問嘅時候講埋而家幾點', /2026-10-24（星期六）10:00/.test(sent.now), sent.now);
  ok('同埋秘書 check 到嘅情況', /Day 2/.test(sent.context || ''), sent.context);
  ok('冇打橫走位', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

  console.log('\nB. 每張卡自己照做');
  const n0 = saved.length;
  await turn.locator('.adv-change [data-sec-go]').click(); await p.waitForTimeout(1200);
  const s1 = [...saved].reverse().find(v => v.snapshot);
  const d2 = s1 && s1.snapshot.days.find(d => d.id === 'day2');
  ok('撳咗嗰張就改咗嗰樣', saved.length > n0 && d2 && d2.items.find(i => i.title === '景福宮').time === '約 09:30', d2 && d2.items.filter(i => i.kind === 'stop').map(i => [i.title, i.time]));
  ok('另一張冇撳嘅冇郁', d2 && d2.items.some(i => i.title === '北村韓屋村'));
  ok('另一張仲可以照做', await turn.locator('.adv-warn [data-sec-go]').count() === 1);

  console.log('\nC. 接住問');
  next = { ok: true, summary: '要，夜晚好多人。', advice: [{ kind: 'booking', title: '網上訂位', detail: '用 Catchtable 訂。', why: '', place: null, actions: [] }, { kind: 'tip', title: '早啲到', detail: '六點前到。', why: '', place: null, actions: [] }, { kind: 'tip', title: '帶現金', detail: '有啲唔收卡。', why: '', place: null, actions: [] }], followups: [], clarify: null, reply: '要，夜晚好多人。', actions: [] };
  await turn.locator('.adv-fu [data-fu]').first().click(); await p.waitForTimeout(900);
  ok('撳「你可能想問」就即刻問', asked().length === 2 && asked()[1].question === '烤肉要唔要訂位？');
  ok('上一個答案縮埋，新答案喺度', await p.locator('#ai-chat .ai-turn.folded').count() === 1 && /夜晚好多人/.test(await p.locator('#ai-chat .ai-turn').last().innerText()));
  ok('縮埋嗰個講有幾多條建議', /5 條建議/.test(await p.locator('#ai-chat .ai-turn.folded .ai-q').evaluate(e => e.dataset.more)));
  await p.locator('#ai-chat .ai-turn.folded .ai-q').click(); await p.waitForTimeout(200);
  ok('撳返就打開', await p.locator('#ai-chat .ai-turn.folded').count() === 0 && await p.locator('#ai-chat .ai-turn').first().locator('.adv').count() === 5);
  ok('上一個答案嘅內容帶埋去問', (asked()[1].history || []).some(t => /最推薦食烤肉/.test(t.a)));

  console.log('\nD. 記住');
  next = { ok: true, summary: '好，我會記住。', advice: [{ kind: 'tip', title: '記住咗', detail: '以後揀地方會避開樓梯多嘅。', why: '', place: null, actions: [{ do: 'remember', text: '姨姨唔行得樓梯' }] }], followups: [], reply: '好', actions: [{ do: 'remember', text: '姨姨唔行得樓梯' }] };
  await ask('記住姨姨唔行得樓梯');
  await p.locator('#ai-chat .ai-turn').last().locator('[data-sec-go]').click(); await p.waitForTimeout(800);
  const s2 = [...saved].reverse().find(v => v.snapshot);
  ok('撳照做就記低', s2 && (s2.snapshot.aiMemory || []).some(m => m.t === '姨姨唔行得樓梯'), s2 && s2.snapshot.aiMemory);
  await ask('Day 3 去邊好');
  ok('之後每次問 AI 都帶住', /姨姨唔行得樓梯/.test(asked().pop().brief || ''));
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);
  await p.locator('#btn-all').click(); await p.waitForTimeout(300);
  await p.locator('[data-all="memory"]').click(); await p.waitForTimeout(300);
  ok('全部功能有「AI 記得嘅嘢」，列晒出嚟', /姨姨唔行得樓梯/.test(await p.locator('.sheet').innerText()));
  await p.fill('#mem-add', '唔食辣'); await p.locator('#mem-go').click(); await p.waitForTimeout(500);
  ok('自己加都得', /唔食辣/.test(await p.locator('.sheet').innerText()));
  await p.locator('[data-memdel="0"]').click(); await p.waitForTimeout(500);
  ok('刪得', !/姨姨唔行得樓梯/.test(await p.locator('.sheet .memlist').first().innerText()));
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);

  console.log('\nE. 幫你留意');
  next = { ok: true, summary: '好，我幫你留意。', advice: [{ kind: 'tip', title: '幫你留意', detail: 'Day 2 天氣有變會話你知。', why: '', place: null, actions: [{ do: 'watch', what: 'weather', day: 'day2', place: '', text: 'Day 2 天氣' }] }], followups: [], reply: '好', actions: [] };
  await p.locator('#btn-ai').click(); await p.waitForTimeout(400);
  await ask('幫我留意 Day 2 天氣');
  await p.locator('#ai-chat .ai-turn').last().locator('[data-sec-go]').click(); await p.waitForTimeout(2500);
  const s3 = [...saved].reverse().find(v => v.snapshot);
  ok('開咗個留意', s3 && (s3.snapshot.watches || []).some(w => w.what === 'weather' && w.day === 'day2'));
  await p.locator('.sheet-close').click(); await p.waitForTimeout(250);
  await p.locator('#btn-ai').click(); await p.waitForTimeout(300);
  await p.locator('[data-secsheet]').click(); await p.waitForTimeout(1500);
  let items = await p.locator('#sec-brief .secb-list li').allInnerTexts();
  ok('秘書即刻 check 咗，講現況', items.some(t => /留意緊「Day 2 天氣」：晴/.test(t)), items);
  wxSummary = '10-24: 大雨，8–15°C，降雨機率90%\n10-25: 晴，9–17°C，降雨機率10%';
  await p.evaluate(() => localStorage.removeItem('sec_wx_1'));
  await p.locator('[data-sec-re]').click(); await p.waitForTimeout(2000);
  items = await p.locator('#sec-brief .secb-list li').allInnerTexts();
  ok('天氣變咗，秘書話你知「有變」', items.some(t => /留意緊「Day 2 天氣」：有變！大雨/.test(t)), items);
  ok('秘書都係用建議卡', await p.locator('#sec-brief .adv').count() >= 1);

  await p.locator('.sheet-close').click(); await p.waitForTimeout(250);
  await p.locator('#btn-ai').click(); await p.waitForTimeout(300);
  console.log('\nF. 舊格式照用得');
  next = { ok: true, reply: '好，幫你搞掂。', actions: [{ do: 'rename_day', day: 'day1', title: '落機慢慢嚟' }] };
  await ask('Day 1 改名');
  ok('冇建議卡都照出「照做」', await p.locator('#ai-chat .ai-turn').last().locator('.sec-plan [data-sec-go]').count() === 1);
  ok('冇 JS error', !errs.length, errs);
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
