// Every page and sheet on a small phone, light and dark: nothing off the
// edge, no sideways scroll, no box small enough to make an iPhone zoom in,
// no phone date wheel, no text cut off, no JS error. Screenshots of each
// land in /tmp/claude-0/uiaudit for a look by eye.
//
//   node tests/uiaudit.js        (needs a static server on :8799)
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const { snap: base } = require('./fixture.js');
const snap = JSON.parse(JSON.stringify(base));
snap.days[2].items.push({ kind: 'stop', title: '聖水洞咖啡街', kr: '성수동', time: '約 10:00', desc: '' });
snap.review = { at: '2026-10-08T10:00:00Z', sig: 'x', summary: '行程幾好，D2 景福宮隔籬嘅通仁市場好易 miss。',
  passes: [{ name: 'T-money 交通卡', price: '大約 ₩4,000', covers: '地鐵巴士', worth: '三日大約 12 程，一定要有', verdict: 'buy', where: '便利店' }],
  nearby: [{ day: 'day2', near: '景福宮', name: '通仁市場', kr: '통인시장', kind: 'eat', why: '銅錢便當', placeId: 'p1', lat: 37.58, lng: 126.97, meters: 600, rating: 4.3 }],
  tips: [{ kind: 'booking', title: '南山塔要早買飛', detail: '網上買定。', day: 'day2' }] };
snap.events = { at: '2026-10-08T10:00:00Z', items: [{ name: '首爾燈節', kr: '', when: '10/20–10/30', where: '清溪川', kind: 'lights', why: '晚上睇燈', url: '' }], sources: [] };
const OUT = process.argv[2] || '/tmp/claude-0/uiaudit';
fs.mkdirSync(OUT, { recursive: true });
const LF = path.join(ROOT, 'node_modules', 'leaflet', 'dist');
const problems = [];
(async () => {
  const b = await chromium.launch();
  for (const scheme of ['light', 'dark']){
    const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 375, height: 740 }, colorScheme: scheme, deviceScaleFactor: 1 });
    const p = await ctx.newPage();
    const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.clock.setFixedTime(new Date('2026-10-09T10:00:00'));
    if (fs.existsSync(LF)){
      await p.route('**/unpkg.com/leaflet@1.9.4/dist/leaflet.js', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: fs.readFileSync(path.join(LF, 'leaflet.js')) }));
      await p.route('**/unpkg.com/leaflet@1.9.4/dist/leaflet.css', r => r.fulfill({ status: 200, contentType: 'text/css', body: fs.readFileSync(path.join(LF, 'leaflet.css')) }));
    }
    await p.route('**/rest/v1/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
    await p.route('**/rest/v1/itinerary_versions**', r => r.request().method() === 'POST' ? r.fulfill({ status: 201, body: '[]' })
      : r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 1, created_at: '2026-09-20T00:00:00Z', edited_by: 'x', source: 'seed', summary: 's', snapshot: snap, has_snapshot: true }]) }));
    await p.route('**/functions/v1/**', r => {
      let body = {}; try { body = JSON.parse(r.request().postData() || '{}'); } catch (_){}
      const J = o => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(o) });
      if (body.action === 'assistant') return J({ ok: true, summary: '明洞餃子開到 21:30。', advice: [{ kind: 'place', title: '明洞餃子', detail: '19:00 去啱啱好。', why: '近酒店', place: { name: '明洞餃子', kr: '명동교자', day: 'day1', after: '' }, actions: [] }, { kind: 'warn', title: '夜晚人多', detail: '早啲去。', why: '', place: null, actions: [] }], choices: [{ label: '再俾其他', kind: 'more' }], followups: [], sources: [], reply: '明洞餃子開到 21:30。', actions: [] });
      return J({ ok: true });
    });
    await p.route('**tile**', r => r.abort());
    await p.goto('http://localhost:8799/trip.html?trip=1', { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(2500);
    let n = 0;
    const check = async (name) => {
      const r = await p.evaluate(() => {
        const W = innerWidth, out = [];
        const sheet = document.querySelector('.sheet');
        const root = sheet || document.querySelector('#app');
        const box = sheet ? sheet.getBoundingClientRect() : { left: 0, right: W };
        if (document.documentElement.scrollWidth > W + 1) out.push(`page scrolls sideways (${document.documentElement.scrollWidth}px)`);
        const vis = e => { const s = getComputedStyle(e); const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden'; };
        const label = e => (e.id ? '#' + e.id : '') + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).slice(0, 2).join('.') : '') + ' "' + (e.innerText || e.value || '').trim().slice(0, 20).replace(/\n/g, ' ') + '"';
        const all = [...root.querySelectorAll('*')].filter(vis);
        for (const e of all){
          const r = e.getBoundingClientRect();
          if (e.closest('.leaflet-container, .mx-cards, .linemap, .scrollx, [data-scroll-x], .mx-days, .tabs, .linetabs, .instabs')) continue;
          const sx = getComputedStyle(e.parentElement || e).overflowX;
          if (r.right > box.right + 1.5 || r.left < box.left - 1.5){
            // inside a horizontal scroller is fine
            let q = e.parentElement, ok = false; while (q && q !== root){ const o = getComputedStyle(q).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden') { ok = true; break; } q = q.parentElement; }
            if (!ok) out.push(`off the edge: ${label(e)} (${Math.round(r.left)}–${Math.round(r.right)})`);
          }
        }
        for (const e of root.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=hidden]), textarea, select')){
          if (!vis(e)) continue;
          if (parseFloat(getComputedStyle(e).fontSize) < 16) out.push(`iPhone zooms in (font ${getComputedStyle(e).fontSize}): ${label(e)}`);
          if (e.type === 'date') out.push(`native date box: ${label(e)}`);
        }
        for (const e of root.querySelectorAll('button, a.btn, [role=button]')){
          if (!vis(e) || e.closest('.leaflet-container, .rc-g')) continue;
          const r = e.getBoundingClientRect();
          // a small icon counts by its tap area (an ::after can make it bigger)
          const af = getComputedStyle(e, '::after'), ah = af.content !== 'none' && af.position === 'absolute' ? parseFloat(af.height) || 0 : 0;
          if (Math.max(r.height, ah) < 28 && r.width < 28) out.push(`tiny tap target ${Math.round(r.width)}×${Math.round(r.height)}: ${label(e)}`);
          if (e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).overflow !== 'visible') out.push(`text cut off: ${label(e)}`);
        }
        return [...new Set(out)].slice(0, 12);
      });
      const file = `${scheme}-${String(++n).padStart(2, '0')}-${name}.png`;
      await p.screenshot({ path: path.join(OUT, file), fullPage: false });
      if (r.length) problems.push({ where: `${scheme} ${name}`, file, r });
    };
    const close = async () => { await p.evaluate(() => { document.querySelectorAll('.sheet-close, .mx-close').forEach(x => x.click()); }); await p.waitForTimeout(250); };
    const go = async v => { await p.evaluate(v => { const b = document.querySelector(`[data-go="${v}"]`) || document.querySelector(`[data-go-${v}]`); b && b.click(); }, v); await p.waitForTimeout(500); };
    // pages
    await go('overview'); await check('overview');
    await p.evaluate(() => document.querySelector('[data-go-info]') && document.querySelector('[data-go-info]').click()); await p.waitForTimeout(500); await check('info');
    await go('overview'); await p.evaluate(() => document.querySelector('[data-go-food]') && document.querySelector('[data-go-food]').click()); await p.waitForTimeout(400); await check('food');
    await go('stays'); await check('stays');
    for (const d of ['day1', 'day2', 'day3']){ await go(d); await check(d); }
    // day sheets
    await go('day2');
    await p.locator('#daymore').click().catch(() => {}); await p.waitForTimeout(200); await check('day-more'); await p.locator('#daymore').click().catch(() => {});
    await p.locator('[data-insert="2"]').click().catch(() => {}); await p.waitForTimeout(400); await check('insert'); await close();
    await p.locator('.stopcard').first().click().catch(() => {}); await p.waitForTimeout(300); await check('stop-open');
    // 全部功能 and each item
    const keys = ['add', 'dates', 'tripinfo', 'boards', 'offline', 'memory', 'display', 'history', 'share'];
    for (const k of keys){
      await close();
      await p.locator('#btn-all').click(); await p.waitForTimeout(250);
      if (k === 'add') await check('all');
      await p.locator(`[data-all="${k}"]`).click().catch(() => {}); await p.waitForTimeout(500);
      await check('all-' + k);
    }
    await close();
    // AI
    await p.locator('#btn-ai').click(); await p.waitForTimeout(400); await check('ai');
    await p.fill('#ai-q', '幾點開？'); await p.locator('[data-ai="ask"]').click(); await p.waitForTimeout(1200); await check('ai-answer');
    await close();
    await p.locator('#btn-export').click().catch(() => {}); await p.waitForTimeout(300);
    await p.evaluate(() => document.querySelectorAll('details').forEach(d => d.open = true)); await check('share-all'); await close();
    await p.locator('#btn-map').click().catch(() => {}); await p.waitForTimeout(800); await check('map'); await close();
    if (errs.length) problems.push({ where: scheme + ' js errors', r: errs });
    await ctx.close();
  }
  await b.close();
  problems.forEach(x => console.log('  FAIL ' + x.where + (x.file ? ' (' + x.file + ')' : '') + '\n       ' + x.r.join('\n       ')));
  console.log(problems.length ? `\n0 passed, ${problems.length} failed` : '  ok   all pages and sheets clean\n\n1 passed, 0 failed');
  process.exit(problems.length ? 1 : 0);
})();
