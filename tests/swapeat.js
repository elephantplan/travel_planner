// A restaurant says what kind of food it is, and 換一間 asks what you'd
// rather have (several kinds at once, price, nearby, 百名店 in Japan), then
// offers a few nearby that are open then: one replaces it, others can be backups.
//
//   node tests/swapeat.js        (needs a static server on :8799)
const { chromium } = require('playwright');
const { snap: base } = require('./fixture.js');
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c){ pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  → ' + JSON.stringify(x) : '')); } };

async function run(b, japan){
  const snap = JSON.parse(JSON.stringify(base));
  if (japan) Object.assign(snap.meta, { destinationLocal: 'Hokkaido', title: 'Hokkaido 行程' });
  Object.assign(snap.days[1].items.find(i => i.title === '南山塔 韓牛燒肉'), { title: '晚餐：韓牛燒肉', type: 'eat', time: '約 19:00', placeId: 'pOLD', weekdayText: ['星期六: 11:00–22:00'] });
  const p = await (await b.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 900 } })).newPage();
  await p.addInitScript(() => { try { localStorage.setItem('dumbofly_cards', 'full'); } catch (_){} });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  const saved = [], wants = [], manyBodies = [];
  await p.route('**/rest/v1/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await p.route('**/rest/v1/itinerary_versions**', r => {
    if (r.request().method() === 'POST'){ try { saved.push(JSON.parse(r.request().postData())); } catch (_){}
      return r.fulfill({ status: 201, contentType: 'application/json', body: '[]' }); }
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 1, created_at: '2026-09-20T00:00:00Z',
      edited_by: 'x', source: 'seed', summary: 's', snapshot: snap, has_snapshot: true }]) });
  });
  const hours = { pA: ['星期六: 11:00–14:00'], pB: ['星期六: 17:00–23:00'], pC: ['星期六: 11:00–23:00'], pH: ['星期六: 18:00–23:00'] };
  await p.route('**/functions/v1/**', r => {
    let body = {}; try { body = JSON.parse(r.request().postData() || '{}'); } catch (_){}
    const j = o => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(o) });
    // a real place-brief takes seconds: nothing on screen may wait for it
    if (body.mode === 'place-brief') return new Promise(res => setTimeout(res, 6000)).then(() => j({ ok: true, brief: null })).catch(() => {});
    if (body.mode === 'suggest-add'){ wants.push(body.want);
      if (body.want === 'ラーメン') return j({ ok: true, places: [] });
      if (/そば|うどん/.test(body.want)) return j({ ok: true, unverified: true, ranked: true, message: 'Google 地點搜尋冇答（OVER_QUERY_LIMIT）', places: [{ placeId: '', name: '二八そば 本店', name_zh: '二八蕎麥', fit: '當地人推介嘅手打蕎麥', unverified: true, famous: true }] });
      if (/カフェ/.test(body.want)) return j({ ok: false, message: 'Google 出錯' });      // nothing by keyword in Japan
      return j({ ok: true, places: /壽司|스시|寿司/.test(body.want)
        ? [{ placeId: 'pA', name: 'Sushi Lunch', lat: 37.551, lng: 126.988, rating: 4.7, ratingCount: 900 }, { placeId: 'pB', name: 'Sushi Night', name_zh: '夜鮨', lat: 37.5512, lng: 126.9881, rating: 4.5, ratingCount: 700, walk: 3, famous: true, fit: '當地人專程去嘅老店' }]
        : [{ placeId: 'pC', name: 'Ramen C', lat: 37.5513, lng: 126.9883, rating: 4.3, ratingCount: 400, walk: 4 }] }); }
    if (body.mode === 'near-search' && /カフェ/.test(body.query)) return j({ ok: true, places: [] });
    if (body.mode === 'near-search'){ wants.push('near:' + body.query);
      return j({ ok: true, places: [{ placeId: 'pN', name: '札幌ラーメン横丁 N', lat: 37.5515, lng: 126.9885, rating: 4.1, ratingCount: 3000, meters: 300 }] }); }
    if (body.mode === 'brief-many'){ manyBodies.push(body); } if (body.mode === 'brief-many') return j({ ok: true, briefs: { pB: { what: '夜晚先開嘅鮨店', mustTry: '海膽' } } });
    if (body.mode === 'hyakumeiten') return j({ ok: true, places: [{ name_jp: '名店H', genre: 'ラーメン', award: '百名店 2025 ラーメン', why: '湯底濃' }] });
    if (body.action === 'place-search') return j({ places: [{ name: body.query, placeId: 'pH', lat: 37.5514, lng: 126.9884, rating: 4.6, ratingCount: 2000 }] });
    if (body.action === 'place-hours') return j({ ok: true, weekdayText: hours[body.placeId] || [], summary: 'x' });
    return j({ ok: true });
  });
  await p.route('**tile**', r => r.abort());
  await p.goto('http://localhost:8799/trip.html?trip=1', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(1200);
  await p.evaluate(() => document.querySelector('[data-go="day2"]').click());
  await p.waitForTimeout(1000);
  const last = () => { const x = [...saved].reverse().find(v => v.snapshot); return x && x.snapshot; };
  return { p, errs, wants, last, manyBodies };
}

(async () => {
  const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  // Seoul: types, several kinds, open then, pick one, keep another as backup
  { const { p, errs, wants, last, manyBodies } = await run(b, false);
    ok('餐廳卡講明係咩菜', /🥩 燒肉/.test(await p.locator('.meta-chip.cuisine').first().innerText().catch(() => '')));
    ok('餐廳卡有「換一間」', await p.locator('[data-swapeat]').count() === 1);
    await p.locator('[data-swapeat]').click(); await p.waitForTimeout(300);
    ok('問想食咩，有常見選擇', await p.locator('[data-po-cuisine]').count() >= 10 && /晚餐・約 19:00/.test(await p.locator('.sheet').innerText()));
    ok('韓國行程冇百名店選項', await p.locator('[data-po-flag="hyaku"]').count() === 0);
    await p.locator('[data-po-cuisine]', { hasText: '壽司' }).click();
    await p.locator('[data-po-cuisine]', { hasText: '拉麵' }).click();
    await p.locator('#sw-go').click();
    ok('撳咗搵：表格收埋，喺頂度顯示食物動畫', await p.locator('#sw-form').isHidden() && await p.locator('#sw-out .ldrscan').count() === 1);
    await p.waitForTimeout(1500);
    ok('有結果之後有「改條件再搵」', await p.locator('#sw-edit').isVisible());
    ok('每間都有「留做後備」，底下有計數同「全部留低」', await p.locator('[data-swkeep]').count() === 2 && /想之後再考慮嘅/.test(await p.locator('.sw-tray').innerText()) && await p.locator('#sw-keepall').count() === 1);
    ok('「全部留低」嗰條喺結果上面，唔會遮住', await p.evaluate(() => { const t = document.querySelector('.sw-tray'), c = document.querySelector('.swcard');
      return !!t && !!c && t.getBoundingClientRect().bottom <= c.getBoundingClientRect().top && getComputedStyle(t).position === 'static'; }));
    ok('搵完彈返去最頂', await p.evaluate(() => document.querySelector('#layer .sheet').scrollTop) === 0);
    await p.locator('.swcard', { hasText: 'Ramen C' }).locator('[data-swkeep]').click(); await p.waitForTimeout(300);
    ok('撳咗即刻變「已留做後備」，張卡有絲帶，底下計 1 間', await p.locator('.swcard.kept', { hasText: 'Ramen C' }).count() === 1
      && /已留做後備/.test(await p.locator('.swcard', { hasText: 'Ramen C' }).innerText()) && /已留 1 間/.test(await p.locator('.sw-tray').innerText()));
    await p.screenshot({ path: '/tmp/claude-0/swkeep.png' });
    await p.waitForTimeout(1600);
    { const s0 = last() && last().days[1].items.find(i => i.placeId === 'pOLD');
      ok('只係撳咗嗰間做咗後備', s0 && JSON.stringify((s0.alts || []).map(a => a.placeId)) === '["pC"]', s0 && s0.alts); }
    ok('揀咗幾類就逐類搵，用當地語言（韓文）', wants.includes('스시') && wants.includes('라멘'), wants);
    const txt = await p.locator('#sw-out').innerText();
    ok('嗰陣冇開嘅唔出', !/Sushi Lunch/.test(txt) && /跳過咗 1 間/.test(txt), txt.slice(0, 200));
    ok('列出幾間有開嘅，講埋類型同幾時開', /夜鮨/.test(txt) && /Ramen C/.test(txt) && /嗰陣有開（17:00–23:00）/.test(txt), txt.slice(0, 300));
    ok('列表唔會為每間攞 Google 評論', manyBodies.every(b => !b.placeIds), manyBodies);
    ok('名店有標明，講埋點解值得去', /名店/.test(txt) && /當地人專程去嘅老店/.test(txt));
    ok('名店排先', txt.indexOf('夜鮨') >= 0 && txt.indexOf('夜鮨') < txt.indexOf('Ramen C'));
    await p.locator('.swcard', { hasText: '夜鮨' }).locator('[data-swpick]').click(); await p.waitForTimeout(1500);
    const st = last().days[1].items.find(i => i.placeId === 'pB');
    ok('揀咗嗰間取代原本', st && st.title === '晚餐：夜鮨', st && st.title);
    ok('揀咗嗰間唔會再喺後備度', st && !(st.alts || []).some(a => a.placeId === st.placeId), st && (st.alts || []).map(a => a.placeId));
    ok('揀咗一間，留咗嗰間仲喺後備', st && (st.alts || []).filter(a => a.placeId === 'pC').length === 1, st && (st.alts || []).map(a => a.placeId));
    ok('原本嗰間同另一間都做咗後備', st && (st.alts || []).some(a => a.placeId === 'pOLD') && (st.alts || []).some(a => a.placeId === 'pC'), st && (st.alts || []).map(a => a.placeId));
    ok('新嗰間顯示壽司', /🍣 壽司/.test(await p.locator('.meta-chip.cuisine').first().innerText().catch(() => '')));
    ok('冇 JS error', !errs.length, errs);
  }
  // pick one, then keep the rest in one tap
  { const { p, errs, last } = await run(b, false);
    await p.locator('[data-swapeat]').click(); await p.waitForTimeout(300);
    ok('換一間唔用 emoji', !/[\u{1F300}-\u{1FAFF}]/u.test(await p.locator('.sheet').innerText()));
    await p.locator('[data-po-cuisine]', { hasText: '壽司' }).click();
    await p.locator('[data-po-cuisine]', { hasText: '拉麵' }).click();
    await p.locator('#sw-go').click(); await p.waitForTimeout(1800);
    ok('結果卡都冇 emoji', !/[\u{1F300}-\u{1FAFF}]/u.test(await p.locator('#sw-out').innerText()));
    await p.locator('.swcard', { hasText: '夜鮨' }).locator('[data-swpick]').click(); await p.waitForTimeout(400);
    ok('揀咗即刻有反應（唔等介紹）', /換咗做「夜鮨」/.test(await p.locator('.sheet h3').innerText()) && await p.locator('[data-keep-suggestion]').count() === 1);
    await p.screenshot({ path: '/tmp/claude-0/swdone.png' });
    await p.locator('[data-keep-suggestion]').click(); await p.locator('.sw-done [data-close]').click(); await p.waitForTimeout(1800);
    const st = last().days[1].items.find(i => i.placeId === 'pB');
    const ids = st ? (st.alts || []).map(a => a.placeId) : [];
    ok('一撳：原本嗰間同其他都做咗後備', ids.includes('pOLD') && ids.includes('pC') && !ids.includes('pB'), ids);
    ok('閂咗個頁', await p.locator('#layer .sheet').count() === 0);
    ok('冇 JS error（揀咗再留其他）', !errs.length, errs);
    await p.context().close();
  }
  // closing adds nothing by itself; 全部留低 keeps them all, tapping one again takes it out
  for (const all of [false, true]){
    const { p, errs, last } = await run(b, false);
    await p.locator('[data-swapeat]').click(); await p.waitForTimeout(300);
    await p.locator('[data-po-cuisine]', { hasText: '壽司' }).click();
    await p.locator('[data-po-cuisine]', { hasText: '拉麵' }).click();
    await p.locator('#sw-go').click(); await p.waitForTimeout(1800);
    if (all){
      await p.locator('#sw-keepall').click(); await p.waitForTimeout(300);
      ok('全部留低之後顯示「完成」', /已留 2 間/.test(await p.locator('.sw-tray').innerText()) && await p.locator('.sw-tray [data-close]').count() === 1);
      await p.locator('.swcard', { hasText: '夜鮨' }).locator('[data-swkeep]').click(); await p.waitForTimeout(300);
      ok('再撳一次就唔留', /已留 1 間/.test(await p.locator('.sw-tray').innerText()) && await p.locator('#sw-keepall').count() === 1);
    }
    await p.locator('.sheet-close').click(); await p.waitForTimeout(1800);
    const s0 = last() && last().days[1].items.find(i => i.placeId === 'pOLD');
    const ids = s0 ? (s0.alts || []).map(a => a.placeId) : [];
    if (all) ok('閂咗：只留低剔咗嘅（Ramen C）', JSON.stringify(ids) === '["pC"]', ids);
    else ok('冇撳就閂：乜都唔加', !ids.length, ids);
    ok('冇 JS error（' + (all ? '全部留低' : '直接閂') + '）', !errs.length, errs);
    await p.context().close();
  }
  // Japan: 百名店 only
  { const { p, errs, wants: wantsJ } = await run(b, true);
    await p.locator('[data-swapeat]').click(); await p.waitForTimeout(300);
    ok('英文寫「Hokkaido」都認得係日本，有「淨係百名店」', await p.locator('[data-po-flag="hyaku"]').count() === 1);
    await p.locator('[data-po-cuisine]', { hasText: '拉麵' }).click();
    await p.locator('#sw-go').click(); await p.waitForTimeout(2000);
    const t0 = await p.locator('#sw-out').innerText();
    ok('日本用日文搵（ラーメン）；搵唔到就擴大用文字搜尋', wantsJ.includes('ラーメン') && wantsJ.includes('near:ラーメン') && /札幌ラーメン横丁/.test(t0), [wantsJ, t0.slice(0, 120)]);
    await p.locator('#sw-edit').click();
    await p.locator('[data-po-cuisine]', { hasText: '拉麵' }).click();
    await p.locator('[data-po-cuisine]', { hasText: '咖啡' }).click();
    await p.locator('#sw-go').click(); await p.waitForTimeout(1500);
    const tE = await p.locator('#sw-out').innerText();
    ok('揀嗰類冇：照列附近嗰陣有開嘅其他餐廳，講明唔係嗰類', /以下係附近嗰陣有開嘅其他餐廳/.test(tE) && /揀呢間/.test(tE), tE.slice(0, 200));
    ok('有「點解？」睇到搵咗幾多、跳過幾多', await p.locator('.sw-diag').count() === 1 && /咖啡：搵到 \d+ 間/.test(await p.locator('.sw-diag').textContent()) && /嗰陣冇開而跳過/.test(await p.locator('.sw-diag').textContent()), await p.locator('.sw-diag').textContent());
    await p.locator('#sw-edit').click();
    await p.locator('[data-po-cuisine]', { hasText: '咖啡' }).click();
    await p.locator('[data-po-flag="hyaku"]').click(); await p.locator('#sw-go').click(); await p.waitForTimeout(2000);
    const txt = await p.locator('#sw-out').innerText();
    ok('百名店有標明', /百名店 2025 ラーメン/.test(txt) && /名店H/.test(txt), txt.slice(0, 200));
    // Google refusing: the AI's own picks, marked, and still pickable
    await p.locator('#sw-edit').click();
    await p.locator('[data-po-flag="hyaku"]').click();
    await p.locator('[data-po-cuisine]', { hasText: '蕎麥' }).click();
    await p.locator('#sw-go').click(); await p.waitForTimeout(1500);
    const tU = await p.locator('#sw-out').innerText();
    ok('Google 唔肯答：照出 AI 推介，標明未經 Google 核實', /二八蕎麥/.test(tU) && /未經 Google 核實/.test(tU) && /揀呢間/.test(tU), tU.slice(0, 200));
    ok('冇 JS error（日本）', !errs.length, errs);
  }
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
