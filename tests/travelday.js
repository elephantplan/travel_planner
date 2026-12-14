// The features for the trip itself: today's next stop, the taxi card, hours
// and tight-schedule warnings, 夾錢, the checklist, the read-only link and
// the offline copy.
//
//   node tests/travelday.js        (needs a static server on :8799)
const { chromium } = require('playwright');
const { snap } = require('./fixture.js');
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c){ pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  → ' + JSON.stringify(x) : '')); } };

const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const WD = ['日', '一', '二', '三', '四', '五', '六'];
const label = d => `${d.getMonth() + 1}月${d.getDate()}日（${WD[d.getDay()]}）`;

(async () => {
  const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });

  async function boot(patch, opts = {}){
    const ctx = opts.ctx || await b.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 1000 } });
    const p = await ctx.newPage();
    const errs = []; p.on('pageerror', e => errs.push(e.message));
    const cur = JSON.parse(JSON.stringify(snap));
    if (patch) patch(cur);
    const saved = [];
    await p.route('**/rest/v1/itinerary_versions**', r => {
      if (opts.offline) return r.abort();
      if (r.request().method() === 'POST'){ try { saved.push(JSON.parse(r.request().postData())); } catch (_){}
        return r.fulfill({ status: 201, contentType: 'application/json', body: '[]' }); }
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 1, created_at: '2026-09-20T00:00:00Z',
        edited_by: 'x', source: 'seed', summary: 's', snapshot: cur, has_snapshot: true }]) });
    });
    await p.route('**/rest/v1/ai_notes**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
    await p.route('**/functions/v1/**', r => {
      let b = {}; try { b = JSON.parse(r.request().postData() || '{}'); } catch (_){}
      if (b.mode === 'place-contact') return r.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify(b.lang === 'en' ? { ok: true, address: '123 Myeongdong, Jung-gu, Seoul', phone: '02-1234-5678' } : { ok: true, address: '서울특별시 중구 명동 123', phone: '02-1234-5678', intl: '+82 2-1234-5678' }) });
      return r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
    });
    await p.route('**tile**', r => r.abort());
    await p.route('**/storage/v1/object/public/**', r => { photoHits.push(r.request().url());
      r.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64') }); });
    await p.goto('http://localhost:8799/trip.html?trip=1' + (opts.query || ''), { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(1300);
    return { p, ctx, errs, saved, cur };
  }
  const photoHits = [];
  const lastSnap = saved => { const x = [...saved].reverse().find(v => v.snapshot); return x && x.snapshot; };

  let nextLabel = '', earlyHour = false;
  console.log('\nA. 今日模式');
  {
    // make day 2 today, with one stop still ahead later tonight
    const now = new Date(), start = new Date(now); start.setDate(now.getDate() - 1);
    const end = new Date(now); end.setDate(now.getDate() + 1);
    const { p, errs } = await boot(c => {
      c.meta.dateStart = iso(start); c.meta.dateEnd = iso(end);
      c.days.forEach((d, i) => { const x = new Date(start); x.setDate(start.getDate() + i); d.date = label(x); });
      const stops = c.days[1].items.filter(i => i.kind === 'stop');
      // times relative to now, so the test means the same at any hour:
      // the others an hour or more gone, the last one still ahead
      const nowMin = now.getHours() * 60 + now.getMinutes();
      const hm = m => `約 ${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      stops.forEach(s => { s.time = hm(Math.max(0, nowMin - 90)); });
      stops[stops.length - 1].time = hm(Math.min(1439, nowMin + 60));
      stops[0].photoUrl = 'https://aczykqleoamxdekfsgqh.supabase.co/storage/v1/object/public/trip-photos/p_a_0.jpg';
      stops[1].photoUrl = 'https://aczykqleoamxdekfsgqh.supabase.co/storage/v1/object/public/trip-photos/p_b_0.jpg';
      // in the first 40 minutes after midnight nothing can be "long gone",
      // so the first stop is rightly still the next one
      earlyHour = nowMin < 40;
      nextLabel = (earlyHour ? hm(0) : hm(Math.min(1439, nowMin + 60))).replace('約 ', '');
    });
    ok('旅程中一開就喺今日嗰日', /Day\s*2/i.test(await p.locator('.dayhead').innerText()), await p.locator('.dayhead .dno').innerText());
    const panel = p.locator('.todaywrap .nextstop');
    const nx = await panel.innerText();
    ok('講明下一站', /下一站/.test(nx) && nx.includes(nextLabel) && (earlyHour ? /景福宮/ : /韓牛燒肉/).test(nx), nx);
    ok('有導航掣', await panel.locator('a[href*="google.com/maps/dir"]').count() === 1);
    ok('有「到咗」', await panel.locator('[data-arrive]').count() === 1);
    await p.screenshot({ path: '/tmp/claude-0/nextstop.png' });
    // 到咗 on the first stop of the day: the panel moves to the second
    const names = await p.evaluate(() => [...document.querySelectorAll('.stopcard .stoptitle, .stopcard h3')].map(x => x.textContent.trim()).slice(0, 3));
    await p.evaluate(() => { localStorage.clear(); });
    await p.evaluate(() => document.querySelector('[data-arrive]').click());
    await p.waitForTimeout(300);
    const nx2 = await p.locator('.todaywrap .nextstop').innerText();
    ok('撳「到咗」就跳去再下一個站', nx2 !== nx && /返上一站/.test(nx2), [nx.slice(0, 40), nx2.slice(0, 40)]);
    await p.locator('[data-arrive-undo]').click(); await p.waitForTimeout(300);
    ok('「返上一站」就返返轉頭', (await p.locator('.todaywrap .nextstop').innerText()) === nx);
    await p.evaluate(() => document.querySelector('[data-go="overview"]').click());
    await p.waitForTimeout(400);
    ok('總覽頂有今日卡', /今日/.test(await p.locator('.todaycard').innerText()));
    // 準備離線: every photo fetched once, and a plain account of what works
    photoHits.length = 0;
    ok('旅程期間總覽有「準備離線」', /準備離線/.test(await p.locator('.offrow').innerText()));
    await p.locator('.offrow').click(); await p.waitForTimeout(300);
    await p.locator('#offline-go').click(); await p.waitForTimeout(1500);
    const box = await p.locator('#offline-box').innerText();
    ok('相片全部下載咗', /2／2 張已經存低/.test(box) && photoHits.length >= 2, [box, photoHits.length]);
    ok('講明地圖要網、點樣準備', /地圖底圖要網絡/.test(box) && /離線地圖/.test(box));
    await p.locator('.sheet-close').click(); await p.waitForTimeout(300);
    ok('準備好之後總覽講明', /冇網都睇得・.*準備好/.test(await p.locator('.offrow').innerText()), await p.locator('.offrow').innerText());
    await p.locator('#btn-all').click(); await p.waitForTimeout(300);
    ok('「全部功能」入面有「準備離線」', await p.locator('.sheet [data-all="offline"]').count() === 1);
    await p.locator('.sheet [data-all="offline"]').click(); await p.waitForTimeout(300);
    ok('撳咗就開準備離線頁', await p.locator('#offline-go').count() === 1);
    await p.locator('.sheet-close').click(); await p.waitForTimeout(200);
    ok('冇 JS 錯誤', errs.length === 0, errs);
    await p.close();
  }

  console.log('\nA2. 冇寫時間嘅酒店喺晚餐之前：下一站係酒店');
  {
    const now = new Date(), start = new Date(now); start.setDate(now.getDate() - 1);
    const end = new Date(now); end.setDate(now.getDate() + 1);
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const hm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    let first = '', third = '';
    const { p, errs } = await boot(c => {
      c.meta.dateStart = iso(start); c.meta.dateEnd = iso(end);
      c.days.forEach((d, i) => { const x = new Date(start); x.setDate(start.getDate() + i); d.date = label(x); });
      const stops = c.days[1].items.filter(i => i.kind === 'stop');
      stops.forEach(s => { s.time = ''; });
      // the first stop already gone by an hour ago, the second has no time,
      // the last one later today
      if (nowMin >= 120) stops[0].time = hm(nowMin - 90);
      stops[stops.length - 1].time = hm(Math.min(1439, nowMin + 120));
      first = stops[0].title; third = stops[1].title;
    });
    const nx = await p.locator('.todaywrap .nextstop').innerText();
    ok('下一站係冇時間嗰個，唔係跳去之後有時間嗰個', nx.includes(nowMin >= 120 ? third : first), nx);
    ok('冇 JS 錯誤', errs.length === 0, errs);
    await p.close();
  }

  console.log('\nB. 營業時間撞期同時間好趕');
  {
    const { p, errs, saved } = await boot(c => {
      const st = c.days[1].items.filter(i => i.kind === 'stop');
      st[0].time = '約 19:00';
      st[0].weekdayText = ['星期一: 09:00 – 18:00','星期二: 09:00 – 18:00','星期三: 09:00 – 18:00','星期四: 09:00 – 18:00','星期五: 09:00 – 18:00','星期六: 09:00 – 18:00','星期日: 09:00 – 18:00'];
      // 北村 at 19:05, then a 40-minute ride, then 南山 at 19:20
      st[1].time = '約 19:05';
      st[2].time = '約 19:20';
      const at = c.days[1].items.indexOf(st[2]);
      c.days[1].items.splice(at, 0, { kind: 'connector', mode: 'metro', text: '地鐵約 40 分鐘', html: '地鐵約 40 分鐘' });
    });
    await p.evaluate(() => document.querySelector('.dayline[data-go="day2"]').click());
    await p.waitForTimeout(600);
    const t = await p.locator('#app').innerText();
    ok('講明到嗰陣已經關門', /19:00 到，佢 18:00 已經關門/.test(t), t.match(/你約[^\n]*/) && t.match(/你約[^\n]*/)[0]);
    ok('交通長過兩站相隔就警告', /時間好趕：交通要 40 分鐘，但兩個站只隔 15 分鐘/.test(t), t.match(/時間好趕[^\n]*/) && t.match(/時間好趕[^\n]*/)[0]);
    // the same problems, in one list at the top of the day
    const badge = p.locator('#dayissues');
    ok('日頂有「要留意」', await badge.count() === 1 && /個要留意/.test(await badge.innerText()), await badge.count() && await badge.innerText());
    await badge.click(); await p.waitForTimeout(300);
    const list = await p.locator('.issues').innerText();
    ok('清單列出關門同時間好趕', /已經關門/.test(list) && /交通要 40 分鐘，但同上一站只隔 15 分鐘/.test(list), list);
    await p.screenshot({ path: '/tmp/claude-0/issues.png' });
    await p.locator('.issue', { hasText: '交通要 40 分鐘' }).locator('[data-fix]').click();
    await p.waitForTimeout(1500);
    const moved = lastSnap(saved).days[1].items.filter(i => i.kind === 'stop')[2];
    ok('撳「推後到」就改咗時間', moved && moved.time === '約 19:45', moved && moved.time);
    ok('改完唔再話時間好趕', !/時間好趕/.test(await p.locator('#app').innerText()));
    ok('冇 JS 錯誤', errs.length === 0, errs);
    await p.close();
  }

  console.log('\nC. 畀司機睇');
  {
    const { p, errs } = await boot(c => { c.stays[0].kr = '서울 중구 명동 L7 호텔'; });
    await p.evaluate(() => document.querySelector('[data-go="stays"]').click());
    await p.waitForTimeout(400);
    const btn = p.locator('[data-hskey="acc"] [data-taxi]');
    ok('酒店有「畀司機睇」', await btn.count() >= 1);
    await btn.first().click();
    await p.waitForTimeout(200);
    const card = await p.locator('.taxicard').innerText();
    ok('全螢幕顯示當地文字同一句請帶我去', /여기로 가 주세요/.test(card) && /[가-힣]/.test(card), card.slice(0, 60));
    await p.waitForTimeout(500);
    const card2 = await p.locator('.taxicard').innerText();
    ok('有當地文地址同電話', /서울특별시 중구 명동 123/.test(card2) && /02-1234-5678/.test(card2) && /123 Myeongdong/.test(card2) && /주소 Address/.test(card2), card2);
    ok('電話撳得打', await p.locator('.taxicard a[href="tel:+82212345678"]').count() === 1);
    await p.locator('.taxicard').click();
    ok('撳一下就收', await p.locator('.taxicard').count() === 0);
    ok('冇 JS 錯誤', errs.length === 0, errs);
    await p.close();
  }

  console.log('\nD. 夾錢');
  {
    const { p, errs, saved } = await boot(c => { c.money = { people: ['爸爸', '媽媽', '我'], items: [] }; });
    await p.evaluate(() => { const b = document.querySelector('[data-go-info]'); b && b.click(); }); await p.waitForTimeout(400);
    await p.locator('[data-fold="money"]').click();
    await p.waitForTimeout(300);
    await p.locator('[data-moneyadd]').click();
    await p.waitForTimeout(200);
    await p.fill('[data-mf="what"]', '晚餐');
    await p.fill('[data-mf="amount"]', '30000');
    await p.selectOption('[data-mf="paidBy"]', '爸爸');
    await p.locator('[data-esave]').click();
    await p.waitForTimeout(900);
    const t = await p.locator('[data-hskey="money"]').innerText();
    ok('記低咗', /晚餐/.test(t) && /30,000/.test(t), t.slice(0, 80));
    ok('計到邊個要比返幾多', /媽媽\s*→\s*爸爸\s*KRW 10,000/.test(t) && /我\s*→\s*爸爸\s*KRW 10,000/.test(t), t);
    const m = (lastSnap(saved) || {}).money;
    ok('存咗落 server', m && m.items.length === 1 && m.items[0].paidBy === '爸爸');
    ok('冇 JS 錯誤', errs.length === 0, errs);
    await p.close();
  }

  console.log('\nD2. 夾錢：由零開始加人');
  {
    const { p, errs, saved } = await boot();
    await p.evaluate(() => { const b = document.querySelector('[data-go-info]'); b && b.click(); }); await p.waitForTimeout(400);
    await p.locator('[data-fold="money"]').click();
    await p.waitForTimeout(300);
    await p.fill('#mp-inline', '爸爸 媽媽、我');
    await p.keyboard.press('Enter');
    await p.waitForTimeout(900);
    ok('一次打幾個名，撳 Enter 就加咗', await p.locator('[data-hskey="money"] .mn-p').count() === 3);
    let m = (lastSnap(saved) || {}).money;
    ok('一加即刻存，唔使記數先存到', m && m.people.join() === '爸爸,媽媽,我', m && m.people);
    await p.locator('[data-mp-del="1"]').click();
    await p.waitForTimeout(900);
    m = (lastSnap(saved) || {}).money;
    ok('撳 × 拎走一個人', m && m.people.join() === '爸爸,我', m && m.people);
    await p.locator('[data-moneyadd]').click();
    await p.waitForTimeout(300);
    ok('有人之後「記一筆」直接開記數', await p.locator('[data-mf="amount"]').count() === 1);
    ok('冇 JS 錯誤', errs.length === 0, errs);
    await p.close();
  }

  console.log('\nE. 出發前 checklist');
  {
    const { p, errs, saved } = await boot();
    // once the trip has started the checklist lives on 旅行資料
    await p.evaluate(() => { if (!document.querySelector('[data-hskey="checklist"]')){ const b = document.querySelector('[data-go-info]'); b && b.click(); } }); await p.waitForTimeout(400);
    await p.evaluate(k => { const b = document.querySelector(`[data-fold="${k}"]`); if (b && b.getAttribute("aria-expanded") !== "true") b.click(); }, "prep");
    await p.waitForTimeout(300);
    const blk = p.locator('[data-hskey="checklist"]');
    ok('有 checklist', await blk.count() === 1);
    ok('韓國行程有 K-ETA 同 T-money', /K-ETA/.test(await blk.innerText()) && /T-money/.test(await blk.innerText()));
    await blk.locator('[data-ck="0"]').check();
    await p.waitForTimeout(900);
    ok('剔咗會顯示進度', /搞掂咗 1／/.test(await p.locator('[data-hskey="checklist"]').innerText()));
    const cl = (lastSnap(saved) || {}).checklist;
    ok('存咗落 server', cl && cl[0].done === true);
    ok('冇 JS 錯誤', errs.length === 0, errs);
    await p.close();
  }

  console.log('\nF. 唯讀連結');
  {
    const { p, errs, saved } = await boot(null, { query: '&view=1' });
    ok('講明係唯讀', /唯讀/.test(await p.locator('.robar').innerText()));
    ok('冇改嘢嘅掣', await p.locator('.secedit:visible, .editbtn:visible').count() === 0);
    await p.evaluate(() => document.querySelector('.dayline[data-go="day1"]').click());
    await p.waitForTimeout(500);
    ok('日頁都冇改嘢嘅掣', await p.locator('.editbtn:visible, .addstop:visible, .insertrow:visible').count() === 0);
    await p.waitForTimeout(1500);
    ok('一筆都冇存過', saved.length === 0, saved.length);
    ok('冇 JS 錯誤', errs.length === 0, errs);
    await p.close();
  }

  console.log('\nG. 冇網絡都睇到');
  {
    const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 1000 } });
    const first = await boot(null, { ctx });
    await first.p.close();
    const { p, errs } = await boot(null, { ctx, offline: true });
    ok('照樣顯示行程', /首爾秋楓銀杏行/.test(await p.locator('#app').innerText()));
    ok('講明係離線版本', /冇網絡/.test(await p.locator('.robar').innerText()));
    ok('離線時唔可以改', await p.locator('.secedit:visible').count() === 0);
    ok('冇 JS 錯誤', errs.length === 0, errs);
    await p.close();
  }

  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
