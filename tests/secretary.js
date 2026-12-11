// 問 AI as a secretary: the AI hands back a reply plus things to do, the app
// lists them, and 照做 carries every one out.
//
//   node tests/secretary.js        (needs a static server on :8799)
const { chromium } = require('playwright');
const { snap } = require('./fixture.js');
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c){ pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  → ' + JSON.stringify(x) : '')); } };

(async () => {
  const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  async function boot(reply, tweak){
    const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 900 } });
    const p = await ctx.newPage();
    const errs = []; p.on('pageerror', e => errs.push(e.message));
    const cur = JSON.parse(JSON.stringify(snap));
    if (tweak) tweak(cur);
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
      // the secretary's own check on opening isn't what these cases are about
      if (body.action === 'assistant' && /自動 check/.test(body.question || '')) return J({ ok: true, reply: '', actions: [] });
      if (body.action === 'assistant') return J(reply(body));
      if (body.action === 'weather') return J({ ok: true, summary: '12-03: 晴，8–15°C，降雨機率10%', aiSummary: '早晚凍，著厚褸' });
      if (body.action === 'foliage') return J({ ok: true, aiSummary: '永觀堂而家落葉期，仲有紅葉地毯' });
      if (body.action === 'day-plan') return J({ ok: true, notes: '好', changes: (body.dayIds || []).map(id =>
        ({ op: 'add', dayId: id, stop: { time: '約 12:30', title: '壽司店 ' + id, type: 'eat', desc: 'x' }, reason: '壽司' })), dayTitles: {} });
      if (body.action === 'place-search') return J({ ok: true, places: [{ name: '樂天酒店 首爾', placeId: 'lotte', lat: 37.565, lng: 126.981 }] });
      return J({ ok: true });
    });
    await p.route('**tile**', r => r.abort());
    await p.goto('http://localhost:8799/trip.html?trip=1', { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(1300);
    return { p, errs, saved, calls };
  }
  const last = saved => { const x = [...saved].reverse().find(v => v.snapshot); return x && x.snapshot; };
  const stops = (s, id) => s.days.find(d => d.id === id).items.filter(i => i.kind === 'stop').map(i => i.title);
  const say = async (p, text) => {
    await p.locator('#btn-ai').click(); await p.waitForTimeout(300);
    await p.fill('#ai-q', text); await p.locator('[data-ai="ask"]').click();
    await p.waitForSelector('.sec-plan, .ai-turn .qa-a:not(:empty)', { timeout: 8000 }).catch(() => {});
    await p.waitForTimeout(400);
  };

  console.log('\nA. 一句講幾樣嘢：對調、搬、刪、改名、加壽司、換酒店');
  {
    const { p, errs, saved, calls } = await boot(() => ({ ok: true, reply: '好，幫你搞掂。', actions: [
      { do: 'swap_days', a: 'day2', b: 'day3' },
      { do: 'move_stop', from: 'day1', to: 'day2', title: '明洞餃子', time: '約 18:00' },
      { do: 'remove_stop', day: 'day3', title: '北村韓屋村' },
      { do: 'rename_day', day: 'day1', title: '落機慢慢嚟' },
      { do: 'plan_days', days: ['day2'], ask: '加間壽司', clear: false },
      { do: 'change_hotel', name: '樂天酒店首爾', ask: '', from: '', to: '' },
    ] }));
    await say(p, 'Day 2 同 3 對調，餃子搬去 Day 2，唔去北村，Day 1 改名，加壽司，酒店轉樂天');
    const body = await p.locator('.sec-plan').innerText().catch(() => '');
    ok('列出要做嘅嘢', /Day 2 同 Day 3 成日對調/.test(body) && /明洞餃子/.test(body) && /樂天酒店首爾/.test(body), body);
    ok('未撳照做之前冇改', !saved.some(v => /對調/.test(v.summary || '')));
    const sent = calls.find(c => c.action === 'assistant');
    ok('問嘅嘢連行程交俾秘書', sent && /對調/.test(sent.question) && sent.itinerary && sent.itinerary.days.length === 3);
    await p.locator('[data-sec-go]').click();
    await p.waitForFunction(() => /做好咗 \d+ 樣|AI 幫你做好咗/.test(document.body.innerText), null, { timeout: 20000 }).catch(() => {});
    await p.waitForTimeout(800);
    const s = last(saved);
    ok('對調咗', s && s.days[1].title === '聖水洞・咖啡一日', s && s.days.map(d => d.title));
    ok('餃子搬咗去 Day 2', s && stops(s, 'day2').includes('明洞餃子') && !stops(s, 'day1').includes('明洞餃子'), s && [stops(s, 'day1'), stops(s, 'day2')]);
    ok('北村刪咗（對調後喺 Day 3）', s && !stops(s, 'day3').includes('北村韓屋村') && stops(s, 'day3').includes('景福宮'), s && stops(s, 'day3'));
    ok('Day 1 改咗名', s && s.days[0].title === '落機慢慢嚟');
    ok('Day 2 加咗壽司', s && stops(s, 'day2').includes('壽司店 day2'), s && stops(s, 'day2'));
    ok('酒店換咗', s && s.stays.length === 1 && s.stays[0].placeId === 'lotte', s && s.stays);
    ok('冇 JS error', !errs.length, errs);
  }

  console.log('\nB. 撳「唔使」就乜都唔改');
  {
    const { p, errs, saved } = await boot(() => ({ ok: true, reply: '可以將 Day 2 同 3 對調。', actions: [{ do: 'swap_days', a: 'day2', b: 'day3' }] }));
    await say(p, '你覺得點？');
    const n = saved.length;
    await p.locator('[data-sec-no]').click(); await p.waitForTimeout(500);
    ok('冇改', saved.length === n && !/冇改到嘢/.test('') && await p.locator('.sec-plan-done').innerText() === '冇改到嘢。');
    ok('冇 JS error', !errs.length, errs);
  }

  console.log('\nC. 淨係問嘢：只答，冇清單');
  {
    const { p, errs } = await boot(() => ({ ok: true, reply: '明洞夜晚好多人，早啲去。', actions: [] }));
    await say(p, '明洞夜晚多唔多人？');
    ok('有答案', /早啲去/.test(await p.locator('.ai-turn .qa-a').innerText()));
    ok('冇要做嘅清單', await p.locator('.sec-plan').count() === 0);
    ok('冇 JS error', !errs.length, errs);
  }

  console.log('\nD. 搵唔到嗰個站：標住做唔到，其他照做');
  {
    const { p, errs, saved } = await boot(() => ({ ok: true, reply: '好。', actions: [
      { do: 'remove_stop', day: 'day2', title: '唔存在嘅地方' }, { do: 'set_time', day: 'day2', title: '景福宮', time: '約 11:00' }] }));
    await say(p, '刪咗佢，景福宮改 11 點');
    await p.locator('[data-sec-go]').click();
    await p.waitForSelector('.sec-plan-done', { timeout: 10000 }).catch(() => {});
    await p.waitForTimeout(1500);
    const fails = await p.locator('.sec-plan li.fail').count(), dones = await p.locator('.sec-plan li.done').count();
    ok('一樣做唔到、一樣做咗', fails === 1 && dones === 1, [fails, dones]);
    const s = last(saved);
    const kb = s && s.days[1].items.find(i => i.title === '景福宮');
    ok('景福宮改咗時間', kb && /11:00/.test(kb.time), [kb && kb.time, saved.map(v => v.summary)]);
    ok('冇 JS error', !errs.length, errs);
  }

  console.log('\nF. 「全部還原」一次過還原成張清單');
  {
    const { p, errs, saved } = await boot(() => ({ ok: true, reply: '好。', actions: [
      { do: 'swap_days', a: 'day1', b: 'day2' }, { do: 'rename_day', day: 'day3', title: '新名' }] }));
    await say(p, '對調同改名');
    await p.locator('[data-sec-go]').click();
    await p.waitForSelector('[data-sec-undo]', { timeout: 10000 }).catch(() => {});
    await p.waitForTimeout(600);
    ok('有「全部還原」', await p.locator('[data-sec-undo]').count() === 1);
    await p.locator('[data-sec-undo]').click();
    await p.waitForTimeout(1500);
    const x = [...saved].reverse().find(v => v.snapshot), s2 = x && x.snapshot;
    ok('兩樣都還原咗', s2 && s2.days[0].title === '抵達・明洞落腳' && s2.days[2].title === '聖水洞・咖啡一日', s2 && s2.days.map(d => d.title));
    ok('冇 JS error', !errs.length, errs);
  }

  console.log('\nG. 換完酒店：講返邊日最後一站離酒店好遠');
  {
    const { p, errs } = await boot(() => ({ ok: true, reply: '好。', actions: [{ do: 'change_hotel', name: '樂天酒店首爾', ask: '', from: '', to: '' }] }),
      cur => { const d = cur.days[1]; d.items.push({ kind: 'stop', title: '水原華城', time: '約 18:00', type: 'sight', lat: 37.287, lng: 127.012 }); });
    await say(p, '酒店轉樂天');
    await p.locator('[data-sec-go]').click();
    await p.waitForSelector('.sec-check', { timeout: 10000 }).catch(() => {});
    const t = await p.locator('.sec-check').innerText().catch(() => '');
    ok('講 Day 2 離酒店好遠', /Day 2/.test(t) && /水原華城/.test(t) && /公里/.test(t), t);
    ok('冇 JS error', !errs.length, errs);
  }

  console.log('\nH. AI 塞車答唔到：問題留低，撳「再問一次」再問');
  {
    let n = 0;
    const { p, errs, calls } = await boot(() => (++n === 1 ? { ok: false, message: 'Google 而家好多人用緊' } : { ok: true, reply: '早啲去就唔使排。', actions: [] }));
    await say(p, '明洞幾點去好？');
    const t = await p.locator('.ai-turn').last().innerText();
    ok('問題仲喺度、講咗出咩事', /明洞幾點去好/.test(t) && /好多人用緊/.test(t), t);
    ok('有「再問一次」', await p.locator('[data-ai-retry]').count() === 1);
    await p.locator('[data-ai-retry]').click();
    await p.waitForSelector('.ai-turn .qa-a:not(:empty)', { timeout: 8000 }).catch(() => {});
    await p.waitForTimeout(500);
    const all = await p.locator('.ai-turn').allInnerTexts();
    ok('再問到答案，冇重複嘅問題', all.length === 1 && /早啲去/.test(all[0]) && /明洞幾點去好/.test(all[0]), all);
    ok('問咗兩次', calls.filter(c => c.action === 'assistant').length === 2);
    ok('冇 JS error', !errs.length, errs);
  }

  console.log('\nI. 問天氣同紅葉：查實時，唔係靠 AI 估');
  {
    const { p, errs, calls } = await boot(() => ({ ok: true, reply: '12 月通常好凍。', actions: [] }));
    await say(p, '天氣點 紅葉點');
    await p.waitForTimeout(600);
    const t = await p.locator('.ai-turn').last().innerText();
    ok('查咗實時天氣同季節', calls.some(c => c.action === 'weather') && calls.some(c => c.action === 'foliage'), calls.map(c => c.action));
    ok('冇交俾秘書估', !calls.some(c => c.action === 'assistant'));
    ok('答案有預報同紅葉', /8–15°C/.test(t) && /落葉期/.test(t), t);
    ok('冇 JS error', !errs.length, errs);
  }

  console.log('\nE. 推介晚餐唔會放喺倒數後面；答案冇多餘空行');
  {
    const { p, errs } = await boot(() => ({ ok: true, reply: '可以返東京食。\n\n【推介】今半｜今半｜壽喜燒晚餐，食完去倒數｜Day 2｜跨年倒數\n【推介】天丼店｜天丼｜晚餐｜Day 2｜跨年倒數\n\n記得訂位。', actions: [] }),
      cur => cur.days[1].items.push({ kind: 'stop', title: '跨年倒數', time: '約 23:30', type: 'sight', desc: '淺草寺初詣' }));
    await say(p, '晚餐去邊好？');
    const labels = await p.locator('.qa-rec .usec-add').allInnerTexts();
    ok('放喺倒數之前', labels.length === 2 && labels.every(t => /南山塔/.test(t)), labels);
    const html = await p.locator('.ai-turn .qa-a').innerHTML();
    ok('卡之間冇空行', !html.replace(/\n\s*<select/g, '<select').includes('\n'), html.split('\n').map(x => x.slice(-80)));
    ok('冇 JS error', !errs.length, errs);
  }

  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
