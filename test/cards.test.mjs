// Card layout tests: one set of text sizes, one row, one box; dates in the reader's
// language and on the right day in Malaysia. Widths need a real browser: open
// test/phone-widths.html on the site. Needs jsdom, see monsoon.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
process.env.TZ = 'Asia/Kuala_Lumpur';   // UTC+8, where a local midnight is still the day before in UTC

const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
let JSDOM, VirtualConsole;
try { ({ JSDOM, VirtualConsole } = createRequire(path.join(process.env.ENSO_TEST_MODULES || root, 'x.js'))('jsdom')); } catch { /* skipped below */ }
const t = (name, fn) => test(name, { skip: !JSDOM && 'jsdom not installed', timeout: 30000 }, fn);
const HTML = fs.readFileSync(process.env.ENSO_HTML || path.join(root, 'index.html'), 'utf8');
const NOW = Date.parse('2026-12-27T02:00:00Z');
const RONI = 'SEAS YR ANOM\nJJA 2026 1.36\nJAS 2026 1.69\nASO 2026 2.01\nSON 2026 2.15';
const WEEKS = ['30SEP', '07OCT', '14OCT', '21OCT', '28OCT', '04NOV', '11NOV', '18NOV', '25NOV', '02DEC', '09DEC', '16DEC'];
const weekly = (vals) => WEEKS.map((d, i) => { const v = vals[i % vals.length]; return `${d}2026 25.0 ${v} 26.0 ${v} 27.0 ${v} 28.0 ${v}`; }).join('\n');
const FEEDS = { roni: RONI, weekly: weekly(['3.6']), mjo: '2026 12 22 0 0.6 1.6 1.71', outlook: JSON.stringify({ ok: true, status: 'El Niño Advisory', issued: '10 December 2026', next: '14 January 2027', synopsis: 'x' }) };

async function open(ctx, lang, feeds = {}, before = () => {}){
  const vc = new VirtualConsole(), all = { ...FEEDS, ...feeds };
  const dom = new JSDOM(HTML, { runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc, url: 'https://example.test/enso/', beforeParse(w){
    w.localStorage.setItem('enso-lang', lang);
    w.Date.now = () => NOW; w.matchMedia ||= () => ({ matches: false, addEventListener(){} });
    w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (o, k) => k in o ? o[k] : k === 'measureText' ? () => ({ width: 1 }) : () => {}, set: (o, k, v) => (o[k] = v, true) });
    w.fetch = async (u) => { const f = /feed=(\w+)&/.exec(u);
      if (/data\/outlook\.json/.test(u) && all.file) return { ok: true, json: async () => JSON.parse(all.file) };
      if (/dmi\.json/.test(u)) return { ok: true, json: async () => ({ ok: true, value: 0.2, date: '2026-12-25', source: 'x' }) };
      if (f && all[f[1]]) return { ok: true, text: async () => all[f[1]] }; throw new TypeError('Failed to fetch'); };
    before(w);
  } });
  ctx.after(() => dom.window.close());
  await new Promise((r) => setTimeout(r, 80));
  return dom.window;
}
const DAY = { zh: ['2026年12月16日', '2026年12月9日', '2026年12月25日', '2026年12月22日', '2026年12月10日'],
  en: ['16 Dec 2026', '9 Dec 2026', '25 Dec 2026', '22 Dec 2026', '10 Dec 2026'], ms: ['16 Dis 2026', '9 Dis 2026', '25 Dis 2026', '22 Dis 2026', '10 Dis 2026'] };
const AXIS = { zh: '9月30日 10月21日 11月11日 12月2日', en: '30 Sep 21 Oct 11 Nov 2 Dec', ms: '30 Sep 21 Okt 11 Nov 2 Dis' };

for (const lang of ['zh', 'en', 'ms']) t(`cards share one structure and one date style: ${lang}`, async (ctx) => {
  const w = await open(ctx, lang), d = w.document, app = d.getElementById('app'), cards = [...app.querySelectorAll('.card')];
  assert.equal(cards.length, 9);
  for (const c of cards){
    assert.ok(c.firstElementChild.matches('.cardtitle') && c.firstElementChild.textContent.trim(), 'every card starts with a title');
    for (const el of c.children) assert.ok(!/margin|font-size|padding/.test(el.getAttribute('style') || ''), 'no card part sets its own spacing or size');
    for (const r of c.querySelectorAll('.row')) assert.deepEqual([...r.children].map((x) => x.classList[0]), ['k', 'v']);
  }
  const text = app.textContent;
  for (const day of DAY[lang]) assert.ok(text.includes(day), 'missing ' + day);
  assert.doesNotMatch(text, /\d{1,2}[A-Z]{3}\d{4}|December/, 'no date in the source\'s own style');
  assert.equal([...cards[2].querySelectorAll('.axis-row span')].map((x) => x.textContent).join(' '), AXIS[lang]);
  assert.ok(w.buildShareText().includes('+3.6 (' + DAY[lang][0] + ')'), 'the WhatsApp text has the same day');
});

t('the weekly bars stand on their dates unless they point both ways', async (ctx) => {
  for (const [vals, side] of [[['3.6'], 'up-only'], [['-0.9'], 'dn-only'], [['0.4', '-0.4'], null]]){
    const w = await open(ctx, 'en', { weekly: weekly(vals) }), s = w.document.querySelector('.spark-wk');
    assert.deepEqual([...s.classList].slice(2), side ? [side] : [])
  }
});

t('text sizes are set in one place', () => {
  const css = /<style>([\s\S]*?)<\/style>/.exec(HTML)[1], app = css.slice(0, css.indexOf('.boot{'));
  // The header's own buttons are the one exception: they keep their size so the title keeps its room.
  assert.doesNotMatch(app.replace(/\.langbtn\{[^}]*\}/, ''), /font-size:\s*[\d.]+px/); assert.match(css, /--fs-text:calc\(17px\*var\(--k\)\)/);
  assert.doesNotMatch(HTML.slice(HTML.indexOf('</style>')), /style="[^"]*font-size/);
});

const APP = 'https://stanleywoosweeleong.github.io/enso/';
t('the Woo Brothers link and the link preview are in the page itself', () => {
  const tags = [...HTML.matchAll(/<a\b[^>]*href="https:\/\/woobrothers\.my\/"[^>]*>([\s\S]*?)<\/a>/g)];
  assert.equal(tags.length, 1); assert.equal(tags[0][1], 'Woo Brothers · woobrothers.my'); assert.doesNotMatch(tags[0][0], /nofollow|ugc|sponsored/);
  assert.match(HTML, /<meta name="description"[^>]*Woo Brothers/);
  for (const [k, v] of [['og:url', APP], ['og:image', APP + 'enso-og-image.png'], ['og:image:width', '1200'], ['og:image:height', '630']]) assert.ok(HTML.includes(`<meta property="${k}" content="${v}">`), k);
  const png = fs.readFileSync(path.join(root, 'enso-og-image.png')); assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630]); assert.ok(png.length < 300e3);
});
for (const lang of ['zh', 'en', 'ms']) t(`the share box follows the Woo Brothers standard: ${lang}`, async (ctx) => {
  const W = { zh: ['分享', '分享这个软件', '更多软件：', '用 WhatsApp 分享', '复制链接'], en: ['Share', 'Share this app', 'More apps:', 'Share on WhatsApp', 'Copy link'], ms: ['Kongsi', 'Kongsi aplikasi ini', 'Aplikasi lain:', 'Kongsi di WhatsApp', 'Salin pautan'] }[lang];
  const w = await open(ctx, lang), d = w.document, $ = (q) => d.querySelector(q), box = $('#sharedlg'), press = () => $('#sharebtn').click(), sent = () => decodeURIComponent($('#shareWa').href.split('?text=')[1]);
  assert.equal($('#sharebtn').getAttribute('aria-label'), W[0]);
  assert.equal(d.querySelectorAll('#sharebtn').length, 1); assert.ok($('#herocard > .cardtitle > #sharebtn'), 'at the end of the title 当前状态');
  assert.equal(d.querySelectorAll('#app .wabtn, #app .imgbtn').length, 0, 'no second set at the foot of the page');
  assert.ok(!box.classList.contains('show')); press(); assert.ok(box.classList.contains('show'));
  assert.equal($('#sharedlg h2').textContent, W[1]); assert.equal($('#sharedlg .wb-row span').textContent, W[2]);
  assert.equal($('#shareWa').textContent.trim(), W[3]); assert.equal($('#shareCopy').textContent.trim(), W[4]);
  assert.equal($('#sharedlg svg.qr').getAttribute('aria-label'), 'QR code: ' + APP); assert.equal(d.querySelectorAll('svg.qr').length, 1);
  assert.ok($('.wb-link').compareDocumentPosition($('#shareWa')) & 4, 'Woo Brothers is above the buttons');
  // Today's readings and the address, and what is in the box is what is sent.
  const v = $('#sharetxt').value; assert.ok(v.includes('RONI') && v.endsWith('\n' + APP)); assert.equal(sent(), v);
  $('#sharetxt').value = 'hello & bye'; $('#sharetxt').dispatchEvent(new w.Event('input')); assert.equal(sent(), 'hello & bye');
  $('#sharetxt').value = ' '; w.shareSync(); assert.equal(sent(), APP);
  let copied; Object.defineProperty(w.navigator, 'clipboard', { configurable: true, value: { writeText: async (x) => { copied = x; } } });
  $('#shareCopy').click(); await new Promise((r) => setTimeout(r, 5)); assert.equal(copied, APP); assert.equal($('#shareStatus').textContent, w.tr('sbCopied'));
  assert.ok($('#shareMore').hidden, 'no share sheet in this browser, no button for it');
  let made = 0; w.shareImages = () => made++; $('#sharePic').click(); assert.equal(made, 1); assert.ok(!box.classList.contains('show'));
  press(); $('#sharedlg .help-x').click(); assert.ok(!box.classList.contains('show'));
  press(); assert.equal($('#sharetxt').value, v, 'opens afresh'); assert.equal($('#shareStatus').textContent, ''); box.click(); assert.ok(!box.classList.contains('show'));
  // Title and buttons stay put; only the part between them scrolls, so no text can show under the buttons.
  assert.deepEqual([...$('.sharebox').children].map((e) => e.className), ['help-panel-head', 'share-body', 'share-btns']); assert.ok($('.share-body #sharetxt') && $('.share-body .wb-link') && $('.share-body svg.qr'));
  if (lang === 'zh') assert.deepEqual($('#t-sbHint').textContent.split('\u200b'), ['用手机相机', '扫描这个二维码，', '就能打开软件。'], 'line breaks never fall inside a word');
  // With no readings the app itself can still be shared.
  const none = await open(ctx, lang, { roni: '', weekly: '' }), n = none.document;
  assert.equal(n.querySelectorAll('#sharebtn').length, 1); n.getElementById('sharebtn').click(); assert.ok(n.getElementById('sharedlg').classList.contains('show'));
  assert.equal(n.getElementById('sharetxt').value, none.tr('sbPlain') + '\n' + APP); assert.ok(n.getElementById('sharePic').hidden);
});

t('the NOAA box says whose words it holds', async (ctx) => {
  const say = (synopsis, status = 'El Niño Advisory') => ({ outlook: JSON.stringify({ ok: true, status, issued: '10 December 2026', next: '14 January 2027', synopsis, synopsisZh: 'AI中文', synopsisMs: 'AI Melayu' }) });
  const known = 'El Niño is likely to persist through January-March 2027 (81% chance).', odd = 'El Niño may surprise us in 2027.';
  for (const lang of ['zh', 'ms', 'en']) for (const s of [known, odd]) {
    const w = await open(ctx, lang, say(s)), text = w.document.getElementById('app').textContent, own = lang !== 'en' && s === known;
    assert.equal(text.includes(s), !own, lang + ' ' + s); assert.ok(!/AI中文|AI Melayu/.test(text));
    if (lang !== 'en') { assert.equal(text.includes(w.tr('outlookOwn')), own); assert.equal(text.includes(w.tr('outlookEn')), !own); }
  }
  const w = await open(ctx, 'zh', say(known, 'Final La Niña Advisory / El Niño Watch'));
  for (const id of ['herocard', 'ronicard'])
    assert.deepEqual([...w.document.querySelectorAll('#' + id + ' .v.status > span')].map((x) => x.textContent), ['拉尼娜最终警报（消退中）', '厄尔尼诺观察（酝酿中）'], 'two at once: one to a line');
  assert.deepEqual([...w.document.querySelectorAll('.row')].filter((x) => x.classList.contains('notice') !== !!x.querySelector('.v.status')).map((x) => x.textContent), [], 'only a row with a status is a notice');
});

// ---- NOAA's outlook: the site's file first, the Worker as the backup ----
const ONE = 'El Niño is likely to persist through January-March 2027 (81% chance).', TWO = ONE + ' ENSO-neutral is favored in May-July 2027 (60% chance).';
const issue = (o) => JSON.stringify({ ok: true, status: 'El Niño Advisory', issued: '10 December 2026', next: '14 January 2027', ...o });
const fromFile = (o) => issue({ synopsis: TWO, fetchedAt: '2026-12-27T01:20:00.000Z', ...o }), fromWorker = (o) => issue({ synopsis: ONE, ...o });
const said = (w) => w.document.getElementById('ronicard').querySelector('.box')?.textContent || '';
t('the whole summary is shown, from the file, and the Worker is not asked', async (ctx) => {
  for (const lang of ['zh', 'ms', 'en']){
    let asked = 0; const w = await open(ctx, lang, { file: fromFile(), outlook: fromWorker() }, (x) => { const f = x.fetch; x.fetch = (u, o) => { if (/feed=outlook/.test(u)) asked++; return f(u, o); }; });
    assert.ok(said(w).includes(lang === 'en' ? TWO : w.OutlookText.translate(TWO, lang)), said(w)); assert.equal(asked, 0);
    if (lang !== 'en') assert.ok(!said(w).includes(w.tr('outlookPart')));
    w.openHelp(); assert.ok(w.document.getElementById('helpnoaa').textContent.includes(TWO), 'the guide has the English, whole');
  }
});
t('one sentence it cannot translate keeps the whole summary in English', async (ctx) => {
  const odd = ONE + ' Rainfall may surprise us.', w = await open(ctx, 'zh', { file: fromFile({ synopsis: odd }) });
  assert.ok(said(w).includes(odd)); assert.ok(said(w).includes(w.tr('outlookEn')));
});
t('no file: the Worker\'s sentence is shown as part of the summary', async (ctx) => {
  for (const lang of ['zh', 'ms', 'en']){ const w = await open(ctx, lang, { outlook: fromWorker() }); assert.ok(said(w).includes(w.tr('outlookPart'))); assert.ok(w.tr('outlookPart').length > 10); }
});
t('the newer issue wins, whichever source has it', async (ctx) => {
  // A new issue was due on 24 December, and the file has not been checked for four days.
  const old = { issued: '26 November 2026', next: '24 December 2026', fetchedAt: '2026-12-23T01:20:00.000Z' };
  let w = await open(ctx, 'en', { file: fromFile(old), outlook: fromWorker({ issued: '24 December 2026', next: null }) });
  assert.ok(said(w).includes('24 Dec 2026') && said(w).includes(w.tr('outlookPart')));
  w = await open(ctx, 'en', { file: fromFile(old), outlook: fromWorker({ issued: '26 November 2026', next: '24 December 2026' }) });
  assert.ok(said(w).includes(TWO), 'the same issue: the whole text stays'); assert.ok(!said(w).includes(w.tr('outlookPart')));
  // The saved copy holds a newer issue than the file still does.
  const save = (x) => x.localStorage.setItem('enso-cache', JSON.stringify({ out: JSON.parse(fromFile({ issued: '24 December 2026', next: null })) }));
  w = await open(ctx, 'en', { file: fromFile({ ...old, fetchedAt: '2026-12-27T01:20:00.000Z' }) }, save); assert.ok(said(w).includes('24 Dec 2026'));
});
t('an issue past its limit is not shown, and offline keeps the last one', async (ctx) => {
  let w = await open(ctx, 'en', { file: fromFile({ issued: '1 October 2026' }), outlook: '' }); assert.equal(said(w), '');
  const saved = (out) => (x) => x.localStorage.setItem('enso-cache', JSON.stringify({ roni: RONI, weekly: weekly(['3.6']), out, at: NOW - 864e5 }));
  w = await open(ctx, 'en', { roni: '', weekly: '', outlook: '' }, saved(JSON.parse(fromFile()))); assert.ok(said(w).includes(TWO));
  w = await open(ctx, 'en', { roni: '', weekly: '', outlook: '' }, saved(fromWorker()));   // saved by a version before this one
  assert.ok(said(w).includes(ONE) && said(w).includes(w.tr('outlookPart')));
});
t('the page does not wait for the outlook', async (ctx) => {
  let land; const w = await open(ctx, 'en', {}, (x) => { const f = x.fetch; x.fetch = (u, o) => /data\/outlook/.test(u) ? new Promise((r) => { land = () => r({ ok: true, json: async () => JSON.parse(fromFile()) }); }) : f(u, o); });
  assert.equal(w.document.querySelectorAll('#app .card').length, 9); assert.equal(said(w), '');
  land(); await new Promise((r) => setTimeout(r, 20)); assert.ok(said(w).includes(TWO)); assert.ok(w.document.querySelector('#herocard .advisory'));
});

// ---- Aa: three text sizes ----
const NAME = { zh: ['字号：标准', '字号：大', '字号：特大'], en: ['Text size: standard', 'Text size: large', 'Text size: extra large'], ms: ['Saiz teks: biasa', 'Saiz teks: besar', 'Saiz teks: sangat besar'] };
for (const lang of ['zh', 'en', 'ms']) t(`Aa steps through three sizes, names itself and is remembered: ${lang}`, async (ctx) => {
  const w = await open(ctx, lang), d = w.document, b = d.getElementById('sizebtn'), html = d.documentElement;
  assert.equal(b.textContent, 'Aa'); assert.equal(d.getElementById('langbtn').textContent, { zh: '中文', en: 'EN', ms: 'BM' }[lang]);
  const row = [...d.querySelector('.htop').querySelectorAll('h1,button')].map((x) => x.id);
  assert.deepEqual(row, ['t-title', 'sizebtn', 'langbtn', 'infobtn'], 'all on the title\'s row');
  assert.equal(d.querySelector('header').children.length, 1, 'and no second row'); d.getElementById('infobtn').click(); assert.ok(d.getElementById('helpoverlay').classList.contains('show')); w.closeHelp();
  const seen = [[html.className, b.getAttribute('aria-label')]];
  for (const saved of ['l', 'xl', 'm']){ b.click(); assert.equal(w.localStorage.getItem('enso-textsize'), saved); seen.push([html.className, b.getAttribute('aria-label')]); }
  assert.deepEqual(seen, [['', NAME[lang][0]], ['fs-l', NAME[lang][1]], ['fs-xl', NAME[lang][2]], ['', NAME[lang][0]]]);
  const again = await open(ctx, lang, {}, (x) => x.localStorage.setItem('enso-textsize', 'xl'));
  assert.equal(again.document.documentElement.className, 'fs-xl');
  assert.equal(again.document.getElementById('sizebtn').getAttribute('aria-label'), NAME[lang][2]);
  const odd = await open(ctx, lang, {}, (x) => x.localStorage.setItem('enso-textsize', 'huge'));
  assert.equal(odd.document.documentElement.className, '', 'an unknown saved size is ignored');
});

t('no text size is smaller than the standard one, and drawings follow Aa', async (ctx) => {
  const css = /<style>([\s\S]*?)<\/style>/.exec(HTML)[1];
  assert.deepEqual([...css.matchAll(/--k:([\d.]+)/g)].map((m) => +m[1]), [1, 1.125, 1.25]);
  const w = await open(ctx, 'ms'); w.openHelp();
  const texts = [...w.document.querySelectorAll('.ninomap text')]; assert.ok(texts.length > 35);
  for (const x of texts){
    const [, s, m] = /--s:([\d.]+)px;--m:([\d.]+)/.exec(x.getAttribute('style')); assert.ok(+m >= 1, x.textContent);
    assert.equal(x.getAttribute('font-size'), s);
  }
});

// Every name on the map stays, whole and apart from the others, at each size.
t('map names all stay on the map at every size', async (ctx) => {
  for (const lang of ['zh', 'en', 'ms']){
    const drawn = [], em = (s) => [...s].reduce((n, c) => n + (c > '\u2e7f' ? 1 : 0.58), 0), px = (f) => +/(\d+(?:\.\d+)?)px/.exec(f)[1];
    let width = 0;
    const w = await open(ctx, lang, {}, (x) => {
      x.HTMLCanvasElement.prototype.getContext = () => { const o = {}; return new Proxy(o, { set: (_, k, v) => (o[k] = v, true),
        get: (_, k) => k in o ? o[k] : k === 'measureText' ? (s) => ({ width: em(s) * px(o.font) })
          : k === 'strokeText' ? (s, a, b) => drawn.push({ s, x: a, y: b, px: px(o.font), w: em(s) * px(o.font) }) : () => {} }); };
      Object.defineProperty(x.HTMLElement.prototype, 'clientWidth', { get: () => width });
      Object.defineProperty(x.HTMLElement.prototype, 'clientHeight', { get(){ return this.classList.contains('nmapfull-canvas') ? 420 : 0; } });
    });
    const full = () => new Promise((r) => { w.NinoMap.openFull('card'); setTimeout(r, 40); });
    for (width of [286, 318, 356, 396, 900]){
      let std = [];
      await full();   // the card's map and the full one are both open, and both redraw
      for (const s of ['l', 'xl', 'm', 'l', 'xl']){
        drawn.length = 0; w.setTextSize(s);
        assert.equal(drawn.length, 10, [lang, width, s] + ': five names on each map');
        for (const last of [drawn.slice(0, 5), drawn.slice(5)]){
          const at = [lang, width, s].join(' ');
          assert.deepEqual(last.map((l) => l.s).sort(), ['Niño 1+2', 'Niño 3', 'Niño 3.4', 'Niño 4', w.tr('mapSA')].sort(), at);
          last.forEach((a, i) => {
            assert.ok(a.x - a.w / 2 >= 0 && a.x + a.w / 2 <= width, at + ' cut off: ' + a.s);
            for (const b of last.slice(i + 1)) assert.ok(Math.abs(a.x - b.x) >= (a.w + b.w) / 2 || Math.abs(a.y - b.y) >= (a.px + b.px) / 2, at + ' overlap: ' + a.s + ', ' + b.s);
          });
        }
        const size = drawn.map((l) => l.px);
        if (s === 'm') std = size;
        else if (std.length) size.forEach((n, i) => assert.ok(n >= std[i] && (drawn[i].s !== 'Niño 3.4' || n > std[i]), [lang, width, s] + ' did not grow: ' + drawn[i].s));
      }
      w.setTextSize('m'); w.NinoMap.closeFull();
    }
  }
});

// The offline copy: only the app's own page may be stored as the app.
test('opening another page in this folder leaves the offline app alone', async () => {
  const on = {}, puts = [], base = 'https://example.test/enso/';
  const cache = { put: async (k) => puts.push(k), match: async () => undefined };
  new Function('self', 'caches', 'fetch', 'Request', fs.readFileSync(path.join(root, 'sw.js'), 'utf8'))(
    { addEventListener: (k, f) => (on[k] = f), location: base + 'sw.js' }, { open: async () => cache, match: async () => undefined },
    async () => ({ ok: true, status: 200, clone(){ return this; } }), Request);
  const go = async (p, mode = 'navigate') => { let handled = false; puts.length = 0;
    on.fetch({ request: { method: 'GET', url: base + p, mode }, respondWith: (x) => { handled = x; } }); await handled;
    await new Promise((r) => setTimeout(r, 5)); return [!!handled, puts.join()]; };
  assert.deepEqual(await go(''), [true, './index.html']);
  assert.deepEqual(await go('?x=1'), [true, './index.html']);
  assert.deepEqual(await go('index.html'), [true, './index.html']);
  assert.deepEqual(await go('test/phone-widths.html'), [false, '']);
  assert.deepEqual(await go('sw.js?probe=1', 'cors'), [false, '']);
});
