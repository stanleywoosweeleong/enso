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

async function open(ctx, lang, feeds = {}){
  const vc = new VirtualConsole(), all = { ...FEEDS, ...feeds };
  const dom = new JSDOM(HTML, { runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc, url: 'https://example.test/enso/', beforeParse(w){
    w.localStorage.setItem('enso-lang', lang);
    w.Date.now = () => NOW; w.matchMedia ||= () => ({ matches: false, addEventListener(){} });
    w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (o, k) => k in o ? o[k] : k === 'measureText' ? () => ({ width: 1 }) : () => {}, set: (o, k, v) => (o[k] = v, true) });
    w.fetch = async (u) => { const f = /feed=(\w+)&/.exec(u);
      if (/dmi\.json/.test(u)) return { ok: true, json: async () => ({ ok: true, value: 0.2, date: '2026-12-25', source: 'x' }) };
      if (f && all[f[1]]) return { ok: true, text: async () => all[f[1]] }; throw new TypeError('Failed to fetch'); };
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
  assert.doesNotMatch(app, /font-size:\s*[\d.]+px/); assert.match(css, /--fs-text:17px/);
  assert.doesNotMatch(HTML.slice(HTML.indexOf('</style>')), /style="[^"]*font-size/);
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
