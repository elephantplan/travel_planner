// The 「Check 實時」 buttons. They used to fetch the real answer, print it, and
// leave the section itself stale while the timestamp under it read 「啱啱」.
// These tests are about the write-back: that the answer lands in the block
// it belongs to as soon as it arrives, that it can be undone, and that an
// answer with nothing in it leaves the block alone.
//
//   node tests/livecheck.js        (needs a static server on :8799)
const { chromium } = require('playwright');
const { snap } = require('./fixture.js');
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c){ pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  → ' + JSON.stringify(x) : '')); } };

// what the edge function answers for action:"weather" — Open-Meteo's daily
// block rides along in `raw`, which is where the table's numbers come from
const WEATHER = {
  summary: '首爾未來幾日：日間 15°C 上下，早晚涼。',
  aiSummary: '帶件薄羽絨，日夜溫差大。',
  raw: { daily: {
    time: ['2026-10-23', '2026-10-24', '2026-10-25'],
    temperature_2m_max: [16.4, 14.8, 13.2],
    temperature_2m_min: [7.6, 6.1, 5.4],
    precipitation_probability_max: [10, 40, 0],
  } },
};
const FOLIAGE = { aiSummary: '2026 年銀杏絕頂 10 月 30 日，首爾市區十月下旬黃綠參半。' };

(async () => {
  const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });

  async function boot(){
    const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 1000 }, colorScheme: 'dark' });
    const p = await ctx.newPage();
    const errs = []; p.on('pageerror', e => errs.push(e.message));
    const cur = JSON.parse(JSON.stringify(snap));
    const saved = [];
    await p.route('**/rest/v1/itinerary_versions**', r => {
      if (r.request().method() === 'POST'){
        try { saved.push(JSON.parse(r.request().postData() || '{}')); } catch (_){}
        return r.fulfill({ status: 201, contentType: 'application/json', body: '[]' });
      }
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 1,
        created_at: '2026-09-20T00:00:00Z', edited_by: 'x', source: 'seed', summary: 's',
        snapshot: cur, has_snapshot: true }]) });
    });
    await p.route('**/rest/v1/ai_notes**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
    await p.route('**/functions/v1/**', async r => {
      let body = {};
      try { body = JSON.parse(r.request().postData() || '{}'); } catch (_){}
      const out = body.action === 'weather' ? WEATHER
                : body.action === 'foliage' ? FOLIAGE
                : { ok: true };
      await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(out) });
    });
    await p.route('**tile**', r => r.abort());
    await p.goto('http://localhost:8799/trip.html?trip=1', { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(1100);
    await p.evaluate(k => { const b = document.querySelector(`[data-fold="${k}"]`); if (b && b.getAttribute("aria-expanded") !== "true") b.click(); }, "prep");      // the weather/foliage blocks live in here
    await p.waitForTimeout(400);
    return { p, errs, saved };
  }
  // the snapshot in the newest save this page sent
  const lastSnap = saved => {
    for (let i = saved.length - 1; i >= 0; i--) if (saved[i] && saved[i].snapshot) return saved[i].snapshot;
    return null;
  };

  console.log('\nA. 天氣：check 完即刻寫返入張表，有得還原');
  {
    const { p, errs, saved } = await boot();
    const before = await p.locator('[data-hskey="weather"] .wx-lines').innerText();
    ok('原本張表係 fixture 嗰啲數', /10-23/.test(before) && /19°/.test(before), before.slice(0, 40));

    await p.locator('[data-livecheck="weather"]').click();
    await p.waitForTimeout(1200);
    const after = await p.locator('[data-hskey="weather"] .wx-lines').innerText();
    ok('唔使撳多粒掣，張表已經變咗實時預報', /16°/.test(after) && /降雨機率 40%/.test(after), after.slice(0, 80));
    ok('同一日唔會出兩行（10-23 同 10/23 係同一日）', !/10-23/.test(after) && (after.match(/10\/23/g) || []).length === 1, after.slice(0, 120));
    ok('上面講明係實時預報', /實時預報/.test(await p.locator('[data-hskey="weather"] .sec-sub').innerText()));
    const out = p.locator('#livecheck-weather');
    ok('答案仲喺下面', /日間 15°C/.test(await out.innerText()) && /帶件薄羽絨/.test(await out.innerText()));
    ok('講明更新咗咩，有還原掣', /已經更新咗上面嘅天氣表（3 日）/.test(await out.innerText()) && await out.locator('[data-liveundo]').count() === 1);
    ok('真係存返落 server', /16°/.test(JSON.stringify(lastSnap(saved) || {})));
    ok('存低嗰版寫明做過咩', saved.some(x => /天氣表/.test(String(x.summary || ''))), saved.map(x => x.summary));

    await out.locator('[data-liveundo]').click();
    await p.waitForTimeout(900);
    const back = await p.locator('[data-hskey="weather"] .wx-lines').innerText();
    ok('撳還原：返返原本嗰張', back === before, back.slice(0, 80));
    ok('還原都有存', saved.some(x => /還原咗天氣表/.test(String(x.summary || ''))));
    ok('冇 JS 錯誤', errs.length === 0, errs);
    await p.close();
  }

  console.log('\nB. 季節提示：一樣即刻寫返入去');
  {
    const { p, errs, saved } = await boot();
    await p.evaluate(() => document.querySelector('[data-go-info]').click()); await p.waitForTimeout(400);
    await p.evaluate(k => { const b = document.querySelector(`[data-fold="${k}"]`); if (b && b.getAttribute("aria-expanded") !== "true") b.click(); }, "prep"); await p.waitForTimeout(300);
    const before = await p.locator('.sec-sub').filter({ hasText: '銀杏' }).first().innerText();
    ok('原本有段舊嘅季節提示', /轉黃/.test(before), before);
    await p.locator('[data-livecheck="foliage"]').click();
    await p.waitForTimeout(1200);
    const page = await p.locator('#app').innerText();
    ok('段文字換咗做新嗰份', /銀杏絕頂 10 月 30 日/.test(page));
    ok('舊嗰句冇咗', !/下旬銀杏開始轉黃/.test(page), page.slice(0, 60));
    ok('講明更新咗季節提示', /已經更新咗上面嘅季節提示/.test(await p.locator('#livecheck-foliage').innerText()));
    ok('真係存返落 server', /銀杏絕頂 10 月 30 日/.test(JSON.stringify(lastSnap(saved) || {})));
    ok('冇 JS 錯誤', errs.length === 0, errs);
    await p.close();
  }

  console.log('\nD. AI 助手入面問天氣，都會更新張表');
  {
    const { p, errs } = await boot();
    await p.locator('#btn-ai').click(); await p.waitForTimeout(300);
    await p.locator('.sheet [data-ai="weather"]').click(); await p.waitForTimeout(1200);
    ok('AI 助手講明更新咗天氣表', /已經更新咗上面嘅天氣表/.test(await p.locator('#ai-out').innerText()));
    await p.locator('.sheet-close').click(); await p.waitForTimeout(300);
    ok('閂咗睇返，張表已經係實時預報', /16°/.test(await p.locator('[data-hskey="weather"] .wx-lines').innerText()));
    ok('冇 JS 錯誤', errs.length === 0, errs);
    await p.close();
  }

  console.log('\nC. 冇嘢可以套用嘅時候唔好扮有');
  {
    const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 1000 }, colorScheme: 'dark' });
    const p = await ctx.newPage();
    const errs = []; p.on('pageerror', e => errs.push(e.message));
    const cur = JSON.parse(JSON.stringify(snap));
    await p.route('**/rest/v1/itinerary_versions**', r => r.request().method() === 'POST'
      ? r.fulfill({ status: 201, contentType: 'application/json', body: '[]' })
      : r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 1,
          created_at: '2026-09-20T00:00:00Z', edited_by: 'x', source: 'seed', summary: 's',
          snapshot: cur, has_snapshot: true }]) }));
    await p.route('**/rest/v1/ai_notes**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
    // the function answers, but with no forecast behind it
    await p.route('**/functions/v1/**', r => r.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ aiNotice: '而家攞唔到實時預報。' }) }));
    await p.route('**tile**', r => r.abort());
    await p.goto('http://localhost:8799/trip.html?trip=1', { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(1100);
    await p.evaluate(k => { const b = document.querySelector(`[data-fold="${k}"]`); if (b && b.getAttribute("aria-expanded") !== "true") b.click(); }, "prep");
    await p.waitForTimeout(400);
    const before = await p.locator('[data-hskey="weather"] .wx-lines').innerText();

    await p.locator('[data-livecheck="weather"]').click();
    await p.waitForTimeout(900);
    ok('冇預報就唔會話更新咗', await p.locator('#livecheck-weather .liveapplied').count() === 0);
    ok('張表更加唔會俾人清空', (await p.locator('[data-hskey="weather"] .wx-lines').innerText()) === before);
    ok('但照樣話返你知發生咩事', /攞唔到實時預報/.test(await p.locator('#livecheck-weather').innerText()));
    ok('冇 JS 錯誤', errs.length === 0, errs);
    await p.close();
  }

  console.log('\nF. 日本：用日本氣象廳官方預報');
  {
    const keep = WEATHER.raw.daily;
    WEATHER.raw.daily = { time: ['2026-10-23', '2026-10-24', '2026-10-25'],
      temperature_2m_max: [18, 19, 15.3], temperature_2m_min: [11, 12, 10.9], precipitation_probability_max: [40, 30, 77],
      source: ['jma', 'jma', 'open-meteo'], sky: ['多雲', '多雲間中天晴', ''], reliability: ['中', '中', ''] };
    const { p, errs } = await boot();
    await p.locator('[data-livecheck="weather"]').click();
    await p.waitForTimeout(1200);
    const t = await p.locator('[data-hskey="weather"] .wx-lines').innerText();
    ok('寫埋天氣同可信度', /多雲間中天晴/.test(t) && /可信度中/.test(t), t.slice(0, 160));
    const sub = await p.locator('[data-hskey="weather"] .sec-sub').innerText();
    ok('講明頭 2 日係氣象廳，之後 Open-Meteo', /頭 2 日係日本氣象廳官方預報/.test(sub) && /Open-Meteo/.test(sub), sub);
    await p.locator('[data-hskey="weather"]').screenshot({ path: '/tmp/claude-0/jma.png' });
    ok('冇 JS 錯誤', errs.length === 0, errs);
    await p.close();
    WEATHER.raw.daily = keep;
  }

  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
