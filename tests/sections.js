// Custom sections, and the choice of where one lives. A section used to have
// exactly one home — the 自己加嘅資料 fold at the bottom — but most of what
// people write down before a trip belongs next to the weather, not below it.
//
//   node tests/sections.js        (needs a static server on :8799)
const { chromium } = require('playwright');
const { snap } = require('./fixture.js');
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c){ pass++; console.log('  ok   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  → ' + JSON.stringify(x) : '')); } };

const sec = (title, where) => ({ icon: '', title, sub: '', lines: [title + ' 內容'],
  links: [], source: 'manual', topic: title, aiRefresh: false, ...(where ? { where } : {}) });

(async () => {
  const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });

  async function boot(sections, patch){
    const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 1000 }, colorScheme: 'dark' });
    const p = await ctx.newPage();
    const errs = []; p.on('pageerror', e => errs.push(e.message));
    const cur = JSON.parse(JSON.stringify(snap));
    if (sections) cur.sections = sections;
    if (patch) patch(cur);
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
    await p.route('**/functions/v1/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }));
    await p.route('**tile**', r => r.abort());
    await p.goto('http://localhost:8799/trip.html?trip=1', { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(1100);
    await p.evaluate(() => { const b = document.querySelector('[data-go-info]') || document.querySelector('[data-go="overview"]'); b && b.click(); }); await p.waitForTimeout(400);
    await p.evaluate(() => { const b = document.querySelector('[data-go-info]'); b && b.click(); }); await p.waitForTimeout(400);
    return { p, errs, saved };
  }
  const openFold = async (p, k) => { await p.evaluate(k => { const b = document.querySelector(`[data-fold="${k}"]`); if (b && b.getAttribute("aria-expanded") !== "true") b.click(); }, k); await p.waitForTimeout(350); };
  const lastSnap = saved => { for (let i = saved.length - 1; i >= 0; i--) if (saved[i] && saved[i].snapshot) return saved[i].snapshot; return null; };

  console.log('\nA. 一個 section 擺得入「行前準備」');
  {
    const { p, errs } = await boot([sec('換錢攻略', 'prep'), sec('手信買咩好', 'extra')]);
    await openFold(p, 'prep');
    const prep = await p.locator('[data-fold="prep"]').locator('xpath=..').innerText();
    ok('行前準備入面見到佢', /換錢攻略/.test(prep), prep.slice(0, 120));
    ok('行前準備唔會順手拉埋第二個入嚟', !/手信買咩好/.test(prep));
    ok('喺參考資料入面', /參考資料/.test(prep) && /換錢攻略/.test(prep), prep.slice(0, 80));

    await openFold(p, 'extra');
    const extra = await p.locator('[data-fold="extra"]').locator('xpath=..').innerText();
    ok('自己加嘅資料入面係另一個', /手信買咩好/.test(extra));
    ok('唔會兩邊都出一次', !/換錢攻略/.test(extra), extra.slice(0, 120));
    ok('冇 JS 錯誤', errs.length === 0, errs);
    await p.close();
  }

  console.log('\nB. 以前寫落嘅 section 唔會自己走位');
  {
    // no `where` at all — exactly what every section saved before this change
    const { p, errs } = await boot([sec('行李清單'), sec('上網卡')]);
    await openFold(p, 'prep');
    ok('舊 section 唔會突然彈咗上行前準備',
       !/行李清單/.test(await p.locator('[data-fold="prep"]').locator('xpath=..').innerText()));
    await openFold(p, 'extra');
    const extra = await p.locator('[data-fold="extra"]').locator('xpath=..').innerText();
    ok('照舊喺自己加嘅資料度', /行李清單/.test(extra) && /上網卡/.test(extra));
    ok('冇 JS 錯誤', errs.length === 0, errs);
    await p.close();
  }

  console.log('\nC. 改嗰度揀得到擺喺邊，揀完真係搬');
  {
    const { p, errs, saved } = await boot([sec('手信買咩好', 'extra')]);
    await openFold(p, 'extra');
    await p.locator('[data-usecedit]').first().click();
    await p.waitForTimeout(400);
    const sel = p.locator('select.input').last();
    ok('編輯版有「擺喺邊」', await sel.count() === 1);
    ok('而家揀住自己加嘅資料', await sel.inputValue() === 'extra');

    await sel.selectOption('prep');
    await p.locator('[data-esave]').click();
    await p.waitForTimeout(900);

    await openFold(p, 'prep');
    ok('搬咗去行前準備', /手信買咩好/.test(await p.locator('[data-fold="prep"]').locator('xpath=..').innerText()));
    ok('存低嘅資料記住咗位置', ((lastSnap(saved) || {}).sections || [])[0]?.where === 'prep',
       ((lastSnap(saved) || {}).sections || [])[0]);
    ok('其他嘢冇蝕', /手信買咩好 內容/.test(await p.locator('[data-fold="prep"]').locator('xpath=..').innerText()));
    ok('冇 JS 錯誤', errs.length === 0, errs);
    await p.close();
  }

  console.log('\nD. 兩邊各有自己嘅「加一個」掣，加落正確嗰邊');
  {
    const { p, errs } = await boot([sec('手信買咩好', 'extra')]);
    await openFold(p, 'prep');
    const prepAdd = p.locator('[data-fold="prep"]').locator('xpath=..').locator('[data-addusec="prep"]');
    ok('行前準備有自己粒加掣', await prepAdd.count() === 1);
    await prepAdd.click();
    await p.waitForTimeout(400);
    await p.locator('#usec-manual').click();
    await p.waitForTimeout(400);
    ok('開新 section 預設就係行前準備', await p.locator('select.input').last().inputValue() === 'prep');
    ok('冇 JS 錯誤', errs.length === 0, errs);
    await p.close();
  }

  console.log('\nE. 刪同改係搵啱嗰個，唔係搵錯位');
  {
    // the edit/delete buttons address d.sections by real index — a filtered
    // list would quietly point them at the section one slot over
    const { p, errs, saved } = await boot([sec('A 喺行前準備', 'prep'), sec('B 喺下面', 'extra'), sec('C 喺行前準備', 'prep')]);
    await openFold(p, 'prep');
    const box = p.locator('[data-fold="prep"]').locator('xpath=..');
    const second = box.locator('.usec').nth(1);
    ok('行前準備入面有兩個', await box.locator('.usec').count() === 2);
    ok('第二個係 C', /C 喺行前準備/.test(await second.innerText()));

    await second.locator('[data-usecedit]').click();
    await p.waitForTimeout(400);
    const title = p.locator('#layer input.input').nth(1);
    ok('撳改開到嘅真係 C，唔係隔籬嗰個', (await title.inputValue()) === 'C 喺行前準備',
       await title.inputValue());
    await p.locator('[data-ecancel]').click();
    await p.waitForTimeout(300);

    p.evaluate(() => new Promise(r => { const t = setInterval(() => { const y = document.querySelector('[role=alertdialog] [data-yes]'); if (y){ const m = y.closest('[role=alertdialog]').querySelector('p').textContent; y.click(); clearInterval(t); r(m); } }, 30); }));
    await second.locator('[data-usecdel]').click();
    await p.waitForTimeout(900);
    const left = ((lastSnap(saved) || {}).sections || []).map(x => x.title);
    ok('刪走嘅係 C', JSON.stringify(left) === JSON.stringify(['A 喺行前準備', 'B 喺下面']), left);
    ok('冇 JS 錯誤', errs.length === 0, errs);
    await p.close();
  }

  console.log('\nF. 粒加掣要講明係加落邊度');
  {
    const { p, errs } = await boot([sec('手信買咩好', 'extra')]);
    await openFold(p, 'prep');
    const label = await p.locator('[data-addusec="prep"]').innerText();
    ok('粒掣寫住係加落「參考資料」', /參考資料/.test(label), label);
    await openFold(p, 'extra');
    ok('另一組嗰粒寫住自己嗰個名',
       /自己加嘅資料/.test(await p.locator('[data-addusec="extra"]').innerText()));
    await p.locator('[data-addusec="prep"]').click();
    await p.waitForTimeout(400);
    ok('揭開個版都再講一次', /喺「參考資料」加一個 section/.test(await p.locator('.sheet, .layer').innerText()));
    ok('冇 JS 錯誤', errs.length === 0, errs);
    await p.close();
  }

  // Reported: you type a topic, choose 我自己寫, and the editor opens blank.
  console.log('\nG. 打咗個題目再揀「我自己寫」，個題目要跟住入去');
  {
    const { p, errs } = await boot([]);
    await openFold(p, 'prep');
    await p.locator('[data-addusec="prep"]').click();
    await p.waitForTimeout(400);
    await p.locator('#usec-topic').fill('換錢攻略');
    await p.locator('#usec-manual').click();
    await p.waitForTimeout(400);
    ok('標題格預先填咗', (await p.locator('#layer input.input').nth(1).inputValue()) === '換錢攻略',
       await p.locator('#layer input.input').nth(1).inputValue());
    ok('AI 更新用嘅題目都一齊帶咗入去',
       (await p.locator('#layer input.input').nth(3).inputValue()) === '換錢攻略',
       await p.locator('#layer input.input').nth(3).inputValue());
    ok('冇 JS 錯誤', errs.length === 0, errs);
    await p.close();
  }

  // "點解準備上下改位唔得？交通又冇得上下郁？" — 行前準備 had three separate
  // orderings: a grip on weather/clothing/access, ↑↓ among written sections
  // only (so a lone section had both arrows disabled), and nothing at all on
  // 季節提示 and 交通. It is one list now, and every block moves through it.
  console.log('\nH. 行前準備係一條次序：每一段都郁得，郁得過任何一段');
  {
    const { p, errs, saved } = await boot([sec('準備', 'prep'), sec('B', 'extra')]);
    await openFold(p, 'prep');
    const box = p.locator('[data-prepblocks]');
    const names = async () => box.locator(':scope > .hsblock > h3, :scope > .usec > h3').evaluateAll(e =>
      e.map(x => x.firstChild ? x.firstChild.textContent.trim() : ''));
    const start = await names();
    ok('交通同自己寫嗰段喺同一條列表', start.some(x => /交通/.test(x)) && start.includes('準備'), start);
    ok('自己寫嗰段喺最尾', start[start.length - 1] === '準備', start);

    // every visible block has both movers, disabled only at the two ends
    const movers = await box.locator(':scope > .hsblock, :scope > .usec').evaluateAll(els => els.map(e => ({
      up: e.querySelector('[data-prepmove$="|-1"]'), down: e.querySelector('[data-prepmove$="|1"]'),
    })).map(m => ({ up: !!m.up && !m.up.disabled, down: !!m.down && !m.down.disabled, has: !!m.up && !!m.down })));
    ok('每一段都有 ↑↓', movers.every(m => m.has), movers);
    ok('得第一段唔俾向上', movers.filter(m => !m.up).length === 1 && !movers[0].up, movers);
    ok('得最後一段唔俾向落', movers.filter(m => !m.down).length === 1 && !movers[movers.length - 1].down, movers);

    // the reported case: lift 準備 above 交通
    const ti = start.findIndex(x => /交通/.test(x));
    for (let n = start.length - 1; n > ti; n--){
      await box.locator(':scope > .usec').first().locator('[data-prepmove$="|-1"]').click();
      await p.waitForTimeout(500);
    }
    const lifted = await names();
    ok('準備郁得過交通', lifted.indexOf('準備') < lifted.findIndex(x => /交通/.test(x)), lifted);

    // and 交通 itself moves
    await box.locator('[data-hskey="transit"] [data-prepmove$="|-1"]').click();
    await p.waitForTimeout(600);
    const moved = await names();
    ok('交通都郁得', moved.findIndex(x => /交通/.test(x)) === lifted.findIndex(x => /交通/.test(x)) - 1, moved);

    await p.waitForTimeout(1800);           // the move is saved after a short pause
    const snap = lastSnap(saved) || {};
    const id = ((snap.sections || []).find(x => x.title === '準備') || {}).id;
    ok('次序存低咗', Array.isArray(snap.homeOrder) && snap.homeOrder.includes('s:' + id)
       && snap.homeOrder.indexOf('s:' + id) < snap.homeOrder.indexOf('transit'), snap.homeOrder);
    ok('第二組冇俾人郁過', ((snap.sections || []).find(x => x.title === 'B') || {}).where === 'extra');
    ok('冇 JS 錯誤', errs.length === 0, errs);
    await p.close();
  }

  console.log('\nH2. 重開 app，次序仲喺度');
  {
    const { p, errs } = await boot([], c => {
      c.sections = [{ ...sec('準備', 'prep'), id: 'sKEEP' }];
      c.homeOrder = ['s:sKEEP', 'transit', 'weather', 'clothing', 'access', 'foliage', 'schedule'];
    });
    await openFold(p, 'prep');
    const names = await p.locator('[data-prepblocks]').locator(':scope > .hsblock > h3, :scope > .usec > h3')
      .evaluateAll(e => e.map(x => x.firstChild ? x.firstChild.textContent.trim() : ''));
    ok('自己寫嗰段排第一', names[0] === '準備', names);
    ok('交通排第二', /交通/.test(names[1] || ''), names);
    ok('冇 JS 錯誤', errs.length === 0, errs);
    await p.close();
  }

  console.log('\nH3. 舊嘅次序（得天氣、著衫、無障礙）唔會令其他嘢唔見');
  {
    const { p, errs } = await boot([sec('準備', 'prep')], c => { c.homeOrder = ['access', 'weather', 'clothing', 'acc']; });
    await openFold(p, 'prep');
    const names = await p.locator('[data-prepblocks]').locator(':scope > .hsblock > h3, :scope > .usec > h3')
      .evaluateAll(e => e.map(x => x.firstChild ? x.firstChild.textContent.trim() : ''));
    ok('舊次序照跟（天氣著衫搬咗去總覽）', /無障礙/.test(names[0]), names);
    ok('季節提示、交通、自己寫嘅都仲喺度',
       names.some(x => /季節/.test(x)) && names.some(x => /交通/.test(x)) && names.includes('準備'), names);
    ok('冇 JS 錯誤', errs.length === 0, errs);
    await p.close();
  }

  console.log('\nI. 行前準備同其他大段落一視同仁');
  {
    const { p, errs, saved } = await boot([sec('電子入境卡', 'prep')]);
    await openFold(p, 'prep');
    const box = p.locator('[data-fold="prep"]').locator('xpath=..');
    ok('冇咗「自己加嘅準備事項」呢個分界', !/自己加嘅準備事項/.test(await box.innerText()));
    ok('自己加嘅 section 同其他資料排埋一齊',
       /電子入境卡/.test(await box.innerText()) && /交通/.test(await box.innerText()));

    // the button belongs at the top, under the title — where it was circled
    const order = await box.evaluate(el => {
      const add = el.querySelector('[data-addusec="prep"]');
      const first = el.querySelector('[data-prepblocks]');
      return add && first ? (add.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING) > 0 : null;
    });
    ok('粒「加一個 section」喺最頂，唔係碌到底先見到', order === true, order);

    ok('行前準備自己都有改名', await box.locator('[data-groupedit="prep"]').count() === 1);
    ok('行前準備自己都有得收埋', await box.locator('[data-delsec="prep"]').count() === 1);

    await box.locator('[data-groupedit="prep"]').click();
    await p.waitForTimeout(400);
    await p.locator('#layer input.input').first().fill('出發前搞掂佢');
    await p.locator('[data-esave]').click();
    await p.waitForTimeout(900);
    ok('改到名', /出發前搞掂佢/.test(await p.locator('#app').innerText()));
    ok('舊名冇咗', !/行前準備/.test(await p.locator('#app').innerText()));
    ok('存低咗', ((lastSnap(saved) || {}).groupTitles || {}).prep === '出發前搞掂佢',
       (lastSnap(saved) || {}).groupTitles);
    ok('粒加掣跟住改埋', /喺「出發前搞掂佢」加一個 section/.test(
       await p.locator('[data-addusec="prep"]').innerText()));
    ok('入面啲嘢一個都冇少', /電子入境卡/.test(await p.locator('#app').innerText()));
    ok('冇 JS 錯誤', errs.length === 0, errs);
    await p.close();
  }

  console.log('\nJ. 收埋成個行前準備，仲搵得返');
  {
    const { p, errs } = await boot([sec('電子入境卡', 'prep')]);
    await openFold(p, 'prep');
    p.evaluate(() => new Promise(r => { const t = setInterval(() => { const y = document.querySelector('[role=alertdialog] [data-yes]'); if (y){ const m = y.closest('[role=alertdialog]').querySelector('p').textContent; y.click(); clearInterval(t); r(m); } }, 30); }));
    await p.locator('[data-delsec="prep"]').click();
    await p.waitForTimeout(1000);
    ok('整段冇咗', await p.locator('[data-fold="prep"]').count() === 0);
    await openFold(p, 'hidden');
    ok('喺「隱藏咗嘅段落」搵得返',
       /行前準備/.test(await p.locator('[data-fold="hidden"]').locator('xpath=..').innerText()));
    ok('冇 JS 錯誤', errs.length === 0, errs);
    await p.close();
  }

  // "仲唔係個個 section 可以 edit delete / 新加既 section UI 又唔同" — 交通點畀錢
  // had no controls at all, and a section you wrote was a bordered card with
  // four round buttons sitting next to plain headings. Both are the same
  // thing now, and this is the test that says so.
  console.log('\nK. 行前準備入面每一段都長得一樣、做得到一樣嘅嘢');
  {
    const { p, errs } = await boot([sec('準備', 'prep')]);
    await openFold(p, 'prep');
    const box = p.locator('[data-fold="prep"]').locator('xpath=..');

    const blocks = await box.locator('.hsblock, .usec').evaluateAll(els => els.map(e => {
      const h = e.querySelector('h3');
      return {
        name: h && h.firstChild ? h.firstChild.textContent.trim() : '(冇標題)',
        edit: !!e.querySelector('[data-editsec], [data-usecedit]'),
        move: !!e.querySelector('[data-prepmove]'),
        del:  !!e.querySelector('.secdel'),
        card: getComputedStyle(e).borderTopWidth !== '0px',
      };
    }));
    ok('至少四段嘢喺度', blocks.length >= 4, blocks.map(x => x.name));
    ok('交通點畀錢都喺呢個列表入面', blocks.some(x => /交通/.test(x.name)), blocks.map(x => x.name));
    ok('自己寫嗰個都喺同一個列表', blocks.some(x => /準備/.test(x.name)), blocks.map(x => x.name));
    ok('每一段都有得改', blocks.every(x => x.edit), blocks.filter(x => !x.edit).map(x => x.name));
    ok('每一段都有得上下郁', blocks.every(x => x.move), blocks.filter(x => !x.move).map(x => x.name));
    ok('每一段都有得刪／收埋', blocks.every(x => x.del), blocks.filter(x => !x.del).map(x => x.name));
    // every block is a card now; what matters is that none is drawn differently
    ok('冇一段係特登畫到唔同樣', blocks.every(x => x.card === blocks[0].card), blocks.map(x => [x.name, x.card]));
    ok('每一段都係一張卡', blocks.every(x => x.card), blocks.filter(x => !x.card).map(x => x.name));
    ok('冇 JS 錯誤', errs.length === 0, errs);
    await p.close();
  }

  console.log('\nL. 交通點畀錢枝筆唔係裝飾');
  {
    const { p, errs, saved } = await boot([]);
    await openFold(p, 'prep');
    await p.locator('[data-hskey="transit"] [data-editsec]').click();
    await p.waitForTimeout(400);
    ok('開到編輯版', (await p.locator('#layer input.input').first().inputValue()) === '交通點畀錢');
    await p.locator('#layer input.input').first().fill('車錢點計');
    await p.locator('#tr-save').click();
    await p.waitForTimeout(900);
    ok('改到名', /車錢點計/.test(await p.locator('#app').innerText()));
    ok('入面啲卡冇蝕', /T-money/.test(await p.locator('#app').innerText()));
    ok('存低咗', ((lastSnap(saved) || {}).transitInfo || {}).title === '車錢點計');

    p.evaluate(() => new Promise(r => { const t = setInterval(() => { const y = document.querySelector('[role=alertdialog] [data-yes]'); if (y){ const m = y.closest('[role=alertdialog]').querySelector('p').textContent; y.click(); clearInterval(t); r(m); } }, 30); }));
    await p.locator('[data-hskey="transit"] .secdel').first().click();
    await p.waitForTimeout(1000);
    ok('收埋到成段', await p.locator('[data-hskey="transit"]').count() === 0);
    await openFold(p, 'hidden');
    ok('搵得返', /交通點畀錢/.test(await p.locator('[data-fold="hidden"]').locator('xpath=..').innerText()));
    ok('冇 JS 錯誤', errs.length === 0, errs);
    await p.close();
  }

  // "呢啲字可以點改？" — the line beside 行前準備 was a hardcoded
  // 「天氣・衣著・交通・無障礙」 that could not be edited and went stale the
  // moment anything was hidden, added or reordered.
  console.log('\nM. 行前準備旁邊嗰句副題');
  {
    const { p, errs, saved } = await boot([sec('準備', 'prep')], c => { c.hiddenSections = ['transit', 'checklist']; });
    const head = () => p.locator('[data-fold="prep"]').innerText();
    let h = await head();
    ok('預設係跟返入面有咩', /無障礙・季節・準備/.test(h) && !/天氣/.test(h), h);
    ok('收埋咗嘅交通唔會再寫出嚟', !/交通/.test(h), h);

    await openFold(p, 'prep');
    await p.waitForTimeout(400);
    ok('粒掣講明改得副題', /改名同副題/.test(await p.locator('[data-groupedit="prep"]').innerText()));
    await p.locator('[data-groupedit="prep"]').click();
    await p.waitForTimeout(400);
    await p.locator('#layer input.input').nth(1).fill('入境卡・換錢・天氣');
    await p.locator('[data-esave]').click();
    await p.waitForTimeout(900);
    h = await head();
    ok('改到', /入境卡・換錢・天氣/.test(h), h);
    ok('存低咗', ((lastSnap(saved) || {}).groupHints || {}).prep === '入境卡・換錢・天氣');

    // clearing it hands it back to the automatic list rather than leaving it blank
    await p.locator('[data-groupedit="prep"]').click();
    await p.waitForTimeout(400);
    await p.locator('#layer input.input').nth(1).fill('');
    await p.locator('[data-esave]').click();
    await p.waitForTimeout(900);
    h = await head();
    ok('清空就變返自動', /無障礙・季節/.test(h), h);
    ok('冇 JS 錯誤', errs.length === 0, errs);
    await p.close();
  }

  console.log('\nN. 調位之後副題跟住次序');
  {
    const { p, errs } = await boot([], c => { c.homeOrder = ['transit', 'weather', 'clothing', 'access', 'foliage', 'schedule']; });
    const h = await p.locator('[data-fold="prep"]').innerText();
    ok('交通排第一，副題都寫交通先', /^[^\n]*\n交通・無障礙/.test(h), h);
    ok('冇 JS 錯誤', errs.length === 0, errs);
    await p.close();
  }

  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
