// Monsoon wind and MJO tests: what the app says when either is late, missing, old or back.
// Runs the real index.html in a simulated page. Needs jsdom, which the app itself does
// not use, so it is not in the repo:
//   npm i --no-save --prefix /tmp/enso-test jsdom
//   ENSO_TEST_MODULES=/tmp/enso-test node --test test/monsoon.test.mjs
// Without it every test here is skipped.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
let JSDOM, VirtualConsole;
try { ({ JSDOM, VirtualConsole } = createRequire(path.join(process.env.ENSO_TEST_MODULES || root, 'x.js'))('jsdom')); } catch { /* skipped below */ }
const t = (name, fn) => test(name, { skip: !JSDOM && 'jsdom not installed', timeout: 60000 }, fn);
const HTML = fs.readFileSync(process.env.ENSO_HTML || path.join(root, 'index.html'), 'utf8');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const DAY = 864e5, NOW = Date.parse('2026-12-27T02:00:00Z');
const iso = (ts) => new Date(ts).toISOString().slice(0, 10);
const langs = ['zh', 'en', 'ms'];

// ---- made-up feeds, in each source's real format
const SEAS = ['DJF','JFM','FMA','MAM','AMJ','MJJ','JJA','JAS','ASO','SON','OND','NDJ'];
const roni = (now, v) => { const m = new Date(now).getUTCMonth(), y = new Date(now).getUTCFullYear();  // ends two months back
  return ' SEAS YR ANOM\n' + Array.from({ length: 26 }, (_, i) => { const k = y * 12 + m - 2 - (25 - i);
    return ` ${SEAS[k % 12]} ${Math.floor(k / 12)} ${v.toFixed(2)}`; }).join('\n'); };
const weekly = (now, v) => Array.from({ length: 14 }, (_, i) => { const d = new Date(now - (13 - i) * 7 * DAY - 3 * DAY).toUTCString().split(' ');
  return ` ${d[1]}${d[2].toUpperCase()}${d[3]} 25.0 ${v} 26.0 ${v} 27.0 ${v} 28.0 ${v}`; }).join('\n');
const MJO = { dry: '-0.6 -1.6 1.71', wet: '0.6 1.6 1.71', weak: '0.1 0.1 0.14' };   // phases 8, 4 and none
const mjo = (now, k, ago = 2) => `${iso(now - ago * DAY).replace(/-/g, ' ')} 0 ${MJO[k]}`;
const dmimon = (now, v) => iso(now - 40 * DAY).slice(0, 8) + `01, ${v}`;
// Eight days of hourly wind; from the north at `speed` m/s, so the index is -speed.
const wind = (now, speed) => { const time = [], n = 8 * 24, start = Date.parse(iso(now)) - 7 * DAY;
  for (let i = 0; i < n; i++) time.push(new Date(start + i * 36e5).toISOString().slice(0, 16));
  return Array.from({ length: 5 }, () => ({ hourly: { time, wind_speed_925hPa: time.map(() => speed), wind_direction_925hPa: time.map(() => 0) } })); };
// The committed file, as tools/build-wind.mjs writes it, fetched `h` hours ago.
const windFile = (now, speed, h = 1, winds = wind(now, speed)) => ({ source: 'x', fetchedAt: new Date(now - h * 36e5).toISOString(), time: winds[0].hourly.time,
  points: [[15, 110], [15, 112.5], [15, 115], [15, 117.5], [3.8, 102.4]].map(([lat, lon], i) => ({ lat, lon,
    speed: winds[i].hourly.wind_speed_925hPa, dir: winds[i].hourly.wind_direction_925hPa })) });
const SURGE = 11.1, CALM = 5;
const FAIL = () => { throw new TypeError('Failed to fetch'); };
const NEVER = () => new Promise(() => {});
const reading = (daysAgo, surge, now = NOW) => ({ msi: surge ? -11.1 : -5, surge, surgeRun: surge ? 4 : 0, status: 'NE',
  windDir: 0, windSpeed: 9, date: iso(now - daysAgo * DAY), asOf: iso(now - daysAgo * DAY) });

// wind(n) answers the nth request: a wind object, 'http 429', a promise, or throw for no network.
async function open({ lang = 'en', now = NOW, enso = 2, phase = 'weak', iod = 0, net = true, saved, file = () => 'http 404', askMjo = () => mjo(now, phase), savedMjo, ask = () => wind(now, CALM), ms = 60 } = {}){
  const errors = [], live = { ask, file, askMjo, net, asked: 0, askedMjo: 0, now }, t0 = Date.now(), vc = new VirtualConsole();
  vc.on('jsdomError', (e) => { if (!/Not implemented/.test(e.message)) errors.push(String(e.detail || e)); });
  const core = { roni: roni(now, enso), weekly: weekly(now, enso.toFixed(1)), mjo: mjo(now, phase), dmimon: dmimon(now, iod) };
  const dom = new JSDOM(HTML, { runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc, url: 'https://example.test/enso/', beforeParse(w){
    w.localStorage.setItem('enso-lang', lang);
    if (saved !== undefined) w.localStorage.setItem('enso-cache', JSON.stringify({ ...core, mjo: savedMjo ?? core.mjo, iod: '', mon: saved, out: '', dmi: null, at: now - DAY }));
    w.Date.now = () => live.now + Date.now() - t0;
    w.matchMedia ||= () => ({ matches: false, addEventListener(){} });
    Object.defineProperty(w.navigator, 'onLine', { get: () => live.net });
    w.addEventListener('unhandledrejection', (e) => errors.push(String(e.reason)));
    // Shorten the app's waits; 12000 is the other sources' limit and stays long.
    const st = w.setTimeout; w.setTimeout = (f, d, ...a) => st(f, { 5000: 60, 20000: 80, 60000: 100, 30000: 250, 8000: 120 }[d] ?? d, ...a);
    w.fetch = async (u) => {
      if (!live.net) FAIL();
      const f = /feed=(\w+)&t=/.exec(u);
      if (f && f[1] === 'mjo'){ const b = await live.askMjo(++live.askedMjo); return /^http/.test(b) ? { ok: false, status: 502 } : { ok: true, status: 200, text: async () => b }; }
      if (f && core[f[1]]) return { ok: true, status: 200, text: async () => core[f[1]] };
      if (/open-meteo/.test(u)){
        const b = await live.ask(++live.asked);
        return /^http/.test(b) ? { ok: false, status: 429 } : { ok: true, status: 200, json: async () => b };
      }
      if (/data\/wind\.json/.test(u)){ const b = await live.file();
        return /^http/.test(b) ? { ok: false, status: 404 } : { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(b)) }; }
      FAIL();
    };
    // Drawing is not under test; keep only the words that reach a picture.
    live.drawn = [];
    const g = new Proxy({}, { get: (o, k) => k === 'measureText' ? (s) => ({ width: s.length * 8 }) : k === 'fillText' ? (s) => live.drawn.push(s)
      : k in o ? o[k] : /Gradient|ImageData/.test(String(k)) ? () => ({ addColorStop(){}, data: [] }) : () => {}, set: (o, k, v) => (o[k] = v, true) });
    w.HTMLCanvasElement.prototype.getContext = () => g;
  } });
  const w = dom.window, d = w.document;
  await wait(ms);
  const txt = (q) => d.querySelector(q)?.textContent || '';
  return { w, d, live, errors, txt,
    head: () => txt('.status-hero .verdict'), farm: () => txt('.farm'), share: () => w.buildShareText(),
    mjoCard: () => txt('#mjocard'), card: () => [...d.querySelectorAll('#app .card')].map((c) => c.textContent).find((x) => x.includes(TITLE[w.document.documentElement.lang.slice(0, 2)] || TITLE.en)) || '',
    guide: () => { w.openHelp(); return [...d.querySelectorAll('#helpoverlaybody .nowline')].map((x) => x.textContent).join('\n'); },
    picture: () => { live.drawn.length = 0; w.shotSummary(); return live.drawn.join(' '); },
    stored: () => JSON.parse(w.localStorage.getItem('enso-cache')).mon,
    done(){ assert.deepEqual(errors, []); w.close(); } };
}
const TITLE = { zh: '季风状态 + 季风涌', en: 'Monsoon status + surge', ms: 'Status monsun + luruan' };
const IRR = { zh: /灌溉/, en: /irrigat/i, ms: /pengairan/i };
const HOLD = { zh: /暂不提供灌溉建议/, en: /irrigation advice (is )?on hold/i, ms: /nasihat pengairan ditangguhkan/i };
const LOADING = { zh: /还在下载/, en: /still loading/i, ms: /masih dimuatkan/i };
const FAILED = { zh: /下载不成功/, en: /couldn’t load/i, ms: /gagal dimuatkan/i };
const OLD = { zh: /季风数据过期/, en: /Monsoon data out of date/, ms: /Data monsun sudah lama/ };
const PREPARE = { zh: /准备灌溉/, en: /prepare irrigation/, ms: /sediakan pengairan/ };
const NONEED = { zh: /不必灌溉/, en: /no irrigation needed/, ms: /tidak perlu pengairan/ };

// Every place that can tell a farmer to irrigate, with the "on hold" sentence itself taken out.
function assertHeld(p, L, why, card = 'card'){
  const g = p.guide(); p.w.closeHelp();
  const places = { headline: p.head(), 'farm card': p.farm(), 'share text': p.share(), 'share picture': p.picture(), guide: g };
  assert.match(places.headline, why[L]);
  assert.match(p[card](), HOLD[L], 'the card must say the advice is on hold');
  for (const [where, s] of Object.entries(places)){
    assert.match(s, HOLD[L], where + ' must say the advice is on hold');
    assert.doesNotMatch(s.replace(new RegExp(HOLD[L].source, 'gi'), ''), IRR[L], where + ' still gives irrigation advice');
    assert.doesNotMatch(s, /\[\[|\]\]|undefined|null|NaN/, where);
  }
}

for (const L of langs){
  t(`wind data fails: said plainly, advice held everywhere, then filled in when it returns: ${L}`, async () => {
    const p = await open({ lang: L, iod: 1, phase: 'dry', ask: FAIL, ms: 60 });
    assertHeld(p, L, LOADING);                                   // still trying
    await wait(500); assert.equal(p.live.asked, 4);              // spaced, and limited
    assertHeld(p, L, FAILED);
    await wait(400); assert.equal(p.live.asked, 4, 'keeps asking after giving up');
    p.live.ask = () => wind(NOW, SURGE);
    p.w.dispatchEvent(new p.w.Event('online')); await wait(60);
    assert.match(p.head(), NONEED[L]); assert.match(p.card(), /-11\.1/); assert.doesNotMatch(p.card(), HOLD[L]);
    assert.match(p.share(), NONEED[L]); assert.equal(p.stored().msi.toFixed(1), '-11.1');
    p.done();
  });
  t(`slow wind data does not hold the page back: ${L}`, async () => {
    let send; const p = await open({ lang: L, ask: () => new Promise((r) => { send = r; }), ms: 60 });
    assertHeld(p, L, LOADING);
    const map = p.d.getElementById('nmap-card'); p.w.openHelp(); const guideMap = p.d.querySelector('#helpoverlaybody canvas');
    send(wind(NOW, CALM)); await wait(30);
    assert.match(p.head(), PREPARE[L]); assert.doesNotMatch(p.farm(), HOLD[L]); assert.match(p.farm(), IRR[L]);
    assert.equal(p.d.getElementById('nmap-card'), map, 'the map was rebuilt');
    assert.equal(p.d.querySelector('#helpoverlaybody canvas'), guideMap, 'the open guide was rebuilt');
    assert.match(p.txt('#helpoverlaybody'), /MSI -5\.0/); assert.doesNotMatch(p.txt('#helpoverlaybody'), HOLD[L]);
    p.done();
  });
  t(`wind data too old counts as missing: ${L}`, async () => {
    const p = await open({ lang: L, ask: () => wind(NOW - 9 * DAY, SURGE) });
    assertHeld(p, L, OLD); assert.doesNotMatch(p.card(), /-11\.1/); p.done();
  });
  t(`offline: a saved reading works while fresh, and is dated: ${L}`, async () => {
    const day = L === 'zh' ? '2026年12月25日' : L === 'en' ? '25 Dec 2026' : '25 Dis 2026';
    let p = await open({ lang: L, net: false, saved: reading(2, true) });
    assert.match(p.head(), NONEED[L]); assert.match(p.card(), FAILED[L]);
    for (const s of [p.card(), p.share()]) assert.ok(s.includes(day), s);
    p.done();
    for (const saved of [reading(5, true), null]){
      p = await open({ lang: L, net: false, saved });
      assertHeld(p, L, FAILED); assert.equal(p.live.asked, 0); p.done();
    }
  });
}
t('a reading older than the limit by hours is not used, one inside it is', async () => {
  for (const [ago, ok] of [[3, true], [4, false]]){
    const p = await open({ net: false, saved: reading(ago, true) });
    assert.equal(NONEED.en.test(p.head()), ok, `${ago} days`); p.done();
  }
});
t('a failed load keeps the last good reading, also in the saved copy', async () => {
  const p = await open({ saved: reading(1, true), ask: () => 'http 429', ms: 600 });
  assert.match(p.head(), NONEED.en); assert.match(p.card(), FAILED.en); assert.deepEqual(p.stored().date, '2026-12-26');
  p.done();
});
t('an older answer never replaces a newer reading', async () => {
  const p = await open({ saved: reading(0, true), ask: () => wind(NOW - 2 * DAY, CALM) });
  assert.match(p.head(), NONEED.en); assert.equal(p.stored().date, '2026-12-27'); assert.match(p.card(), /-11\.1/);
  p.done();
});
t('an early request that answers late does not undo a later one', async () => {
  const send = []; const p = await open({ ask: () => new Promise((r) => send.push(r)), ms: 450 });
  assert.equal(send.length, 2);
  send[1](wind(NOW, SURGE)); await wait(30); assert.match(p.head(), NONEED.en);
  send[0](wind(NOW, CALM)); await wait(30); assert.match(p.head(), NONEED.en);
  await wait(500); assert.equal(send.length, 2, 'asked again after an answer'); p.done();
});
t('an answer after the wait is up still counts', async () => {
  const send = []; const p = await open({ ask: () => new Promise((r) => send.push(r)), ms: 270 });
  send[0](wind(NOW, SURGE)); await wait(30); assert.match(p.head(), NONEED.en); assert.doesNotMatch(p.card(), LOADING.en);
  await wait(300); assert.equal(send.length, 1); p.done();
});
t('changing the language while waiting asks once, and Refresh starts again after giving up', async () => {
  const p = await open({ ask: NEVER });
  for (let i = 0; i < 3; i++){ p.d.getElementById('langbtn').click(); await wait(20); }
  assert.equal(p.live.asked, 1); assert.match(p.card(), LOADING.en); p.done();
  const q = await open({ ask: FAIL, ms: 600 }); assert.match(q.head(), FAILED.en);
  q.live.ask = () => wind(NOW, CALM); q.w.load(); await wait(60); assert.match(q.head(), PREPARE.en); q.done();
});
t('reopening the app after giving up tries again', async () => {
  const p = await open({ ask: FAIL, ms: 600 }); p.live.ask = () => wind(NOW, SURGE);
  const show = () => p.d.dispatchEvent(new p.w.Event('visibilitychange'));
  show(); await wait(40); assert.equal(p.live.asked, 4, 'no rush when switching back and forth');
  p.live.now += 2 * 60000; show(); await wait(60); assert.match(p.head(), NONEED.en); p.done();
});
t('advice that does not hang on the wind data stays', async () => {
  let p = await open({ ask: FAIL, phase: 'wet' });                       // wet MJO: rain either way
  assert.match(p.head(), NONEED.en); assert.match(p.card(), LOADING.en); assert.doesNotMatch(p.txt('#app'), HOLD.en); p.done();
  p = await open({ ask: FAIL, enso: -2 }); assert.match(p.head(), /drainage/); assert.match(p.card(), LOADING.en); p.done();
  p = await open({ ask: FAIL, enso: 0 }); assert.match(p.head(), /near normal/); assert.match(p.share(), /wind data not available/); p.done();
  p = await open({ ask: FAIL, enso: 0, phase: 'dry' }); assertHeld(p, 'en', LOADING); p.done();
});
t('outside the surge season missing wind data is stated but holds nothing back', async () => {
  for (const [day, hold] of [['2026-07-10', false], ['2026-04-10', false], ['2026-10-20', false], ['2026-11-02', true], ['2027-03-30', true]]){
    const now = Date.parse(day + 'T02:00:00Z'), p = await open({ now, ask: FAIL });
    assert.match(p.card(), LOADING.en, day); assert.equal(HOLD.en.test(p.card()), hold, day);
    assert.equal(PREPARE.en.test(p.head()), !hold, day); p.done();
  }
});
t('with wind data present the page reads as before', async () => {
  let p = await open({ ask: () => wind(NOW, SURGE), iod: 1, phase: 'dry' });
  assert.match(p.head(), /no irrigation needed/); assert.match(p.farm(), /irrigation can wait/); assert.match(p.farm(), /Surge active/); p.done();
  p = await open({ iod: 1, phase: 'dry' });
  assert.match(p.head(), /irrigation first/); assert.match(p.farm(), /Watch irrigation, fire risk/); assert.match(p.farm(), /mind irrigation and fire risk/);
  assert.match(p.farm(), /watch irrigation and fire risk/); assert.match(p.guide(), /fire risk, irrigation, and flowering/);
  assert.doesNotMatch(p.txt('#app') + p.txt('#helpoverlaybody'), /\[\[|\]\]/); p.done();
});

// ---- the site's own wind file, saved by the scheduled job
for (const L of langs) t(`the site's own file is used first, without asking the service: ${L}`, async () => {
  const p = await open({ lang: L, file: () => windFile(NOW, SURGE, 7), ask: FAIL });
  assert.match(p.head(), NONEED[L]); assert.match(p.card(), /-11\.1/); assert.equal(p.live.asked, 0);
  assert.ok(p.card().includes({ zh: '2026年12月27日', en: '27 Dec 2026', ms: '27 Dis 2026' }[L]));
  await wait(400); assert.equal(p.live.asked, 0); assert.doesNotMatch(p.card(), FAILED[L]); p.done();
});
t('a missing, broken or mismatched file: the service is asked instead', async () => {
  const other = windFile(NOW, CALM); other.points[2].lon = 116;
  const short = windFile(NOW, CALM); short.points.pop();
  for (const file of [() => 'http 404', FAIL, () => ({}), () => other, () => short, () => ({ ...windFile(NOW, CALM), fetchedAt: 'soon' })]){
    const p = await open({ file, ask: () => wind(NOW, SURGE) });
    assert.match(p.head(), NONEED.en); assert.equal(p.live.asked, 1); p.done();
  }
});
t('a file older than a day is not taken as current', async () => {
  let p = await open({ file: () => windFile(NOW, CALM, 23.9), ask: FAIL }); assert.equal(p.live.asked, 0); p.done();
  p = await open({ file: () => windFile(NOW - 1.2 * DAY, CALM, 0), ask: () => wind(NOW, SURGE) });   // the service has newer
  assert.equal(p.live.asked, 1); assert.match(p.head(), NONEED.en); p.done();
  p = await open({ file: () => windFile(NOW - 1.2 * DAY, SURGE, 0), ask: FAIL });                    // it does not: use the file, dated
  assert.match(p.head(), NONEED.en); assert.match(p.card(), /still loading\. Using the reading from 25 Dec 2026/);
  await wait(900); assert.match(p.card(), /couldn’t load\. Using the reading from 25 Dec 2026/); p.done();
  p = await open({ file: () => windFile(NOW - 6 * DAY, SURGE, 0), ask: FAIL }); assertHeld(p, 'en', LOADING); p.done();
});
t('a file that hangs does not stop the service being asked; a late file never undoes it', async () => {
  let send; const p = await open({ file: () => new Promise((r) => { send = r; }), ask: () => wind(NOW, SURGE), ms: 220 });
  assert.equal(p.live.asked, 1); assert.match(p.head(), NONEED.en);
  send(windFile(NOW, CALM, 5)); await wait(40); assert.match(p.head(), NONEED.en); p.done();
});
t('a file older than the reading on the phone does not replace it', async () => {
  const p = await open({ saved: { ...reading(0, true), at: NOW - 36e5 }, file: () => windFile(NOW, CALM, 6) });
  assert.match(p.head(), NONEED.en); assert.equal(p.stored().surge, true); p.done();
});

// ---- MJO data: the same rules
const WIND = () => wind(NOW, CALM);
for (const L of langs){
  t(`MJO data fails: said plainly, advice held everywhere, then filled in when it returns: ${L}`, async () => {
    const p = await open({ lang: L, iod: 1, askMjo: FAIL });
    assertHeld(p, L, LOADING, 'mjoCard'); assert.match(p.head(), /MJO/); assert.doesNotMatch(p.card(), HOLD[L]);
    await wait(500); assert.equal(p.live.askedMjo, 4); assertHeld(p, L, FAILED, 'mjoCard');
    await wait(300); assert.equal(p.live.askedMjo, 4);
    p.live.askMjo = () => mjo(NOW, 'wet'); p.w.dispatchEvent(new p.w.Event('online')); await wait(60);
    assert.match(p.head(), NONEED[L]); assert.match(p.mjoCard(), /4 · 1\.71/); assert.doesNotMatch(p.txt('#app'), HOLD[L]); p.done();
  });
  t(`slow MJO data does not hold the page back: ${L}`, async () => {
    let send; const p = await open({ lang: L, askMjo: () => new Promise((r) => { send = r; }) });
    assertHeld(p, L, LOADING, 'mjoCard'); assert.ok(p.d.querySelector('#mjocard .wheel svg'), 'the wheel keeps its place');
    p.w.openHelp(); const map = p.d.querySelector('#helpoverlaybody canvas');
    send(mjo(NOW, 'weak')); await wait(30);
    assert.match(p.head(), PREPARE[L]); assert.match(p.farm(), IRR[L]); assert.match(p.txt('#helpmjonow'), /0\.14/);
    assert.equal(p.d.querySelector('#helpoverlaybody canvas'), map); assert.doesNotMatch(p.txt('#helpoverlaybody'), HOLD[L]); p.done();
  });
  t(`MJO data too old counts as missing; both missing: ${L}`, async () => {
    let p = await open({ lang: L, askMjo: () => mjo(NOW, 'wet', 12) });
    assertHeld(p, L, { zh: /MJO 数据过期/, en: /MJO data out of date/, ms: /Data MJO sudah lama/ }, 'mjoCard');
    assert.match(p.mjoCard(), /12/); assert.doesNotMatch(p.mjoCard(), /1\.71/); p.done();
    const both = { zh: /季风和 MJO 数据还在下载/, en: /Monsoon and MJO data still loading/, ms: /Data monsun dan MJO masih dimuatkan/ };
    p = await open({ lang: L, iod: 1, ask: FAIL, askMjo: FAIL }); assertHeld(p, L, both, 'mjoCard'); assertHeld(p, L, both); p.done();
    p = await open({ lang: L, ask: FAIL, askMjo: () => mjo(NOW, 'dry', 12) });              // one loading, one old
    assertHeld(p, L, { zh: /缺少季风和 MJO 数据/, en: /Monsoon and MJO data not available/, ms: /Data monsun dan MJO tiada/ }, 'mjoCard'); p.done();
  });
  t(`offline: a saved MJO reading works while fresh, and is dated: ${L}`, async () => {
    const day = { zh: '2026年12月19日', en: '19 Dec 2026', ms: '19 Dis 2026' }[L];
    let p = await open({ lang: L, net: false, saved: reading(1, false), savedMjo: mjo(NOW, 'wet', 8) });
    assert.match(p.head(), NONEED[L]); assert.match(p.mjoCard(), FAILED[L]); assert.ok(p.mjoCard().includes(day)); assert.ok(p.share().includes(day)); p.done();
    p = await open({ lang: L, net: false, saved: reading(1, false), savedMjo: mjo(NOW, 'wet', 11) });
    assertHeld(p, L, FAILED, 'mjoCard'); p.done();
  });
}
t('MJO data is needed all year; rain already confirmed still stands without it', async () => {
  for (const day of ['2026-07-10', '2026-04-10', '2026-10-20', '2026-12-27', '2027-02-10']){
    const now = Date.parse(day + 'T02:00:00Z'), p = await open({ now, askMjo: FAIL });
    assert.match(p.head(), HOLD.en, day); assert.match(p.head(), /^\W*MJO data/, day); assert.doesNotMatch(p.card(), HOLD.en, day); p.done();
  }
  let p = await open({ now: Date.parse('2026-07-10T02:00:00Z'), ask: FAIL, askMjo: FAIL });         // wind plays no part in July
  assert.match(p.head(), /^\W*MJO data/); p.done();
  p = await open({ askMjo: FAIL, ask: () => wind(NOW, SURGE) });                                     // a surge is rain already
  assert.match(p.head(), NONEED.en); assert.match(p.mjoCard(), LOADING.en); assert.doesNotMatch(p.txt('#app'), HOLD.en); p.done();
  p = await open({ askMjo: FAIL, enso: -2 }); assert.match(p.head(), /drainage/); p.done();
  p = await open({ askMjo: FAIL, enso: 0 }); assert.match(p.head(), /near normal/); assert.match(p.share(), /MJO: data not available/); p.done();
});
t('a failed MJO load keeps the last good reading, and a late or older one never undoes it', async () => {
  const get = (p) => JSON.parse(p.w.localStorage.getItem('enso-cache')).mjo;
  let p = await open({ saved: null, savedMjo: mjo(NOW, 'wet', 3), askMjo: () => 'http 502', ms: 600 });
  assert.match(p.head(), NONEED.en); assert.match(p.mjoCard(), /couldn’t load\. Using the reading from 24 Dec 2026/); assert.equal(get(p), mjo(NOW, 'wet', 3)); p.done();
  p = await open({ saved: null, savedMjo: mjo(NOW, 'wet', 3), askMjo: () => mjo(NOW, 'weak', 5) });
  assert.match(p.head(), NONEED.en); assert.equal(get(p), mjo(NOW, 'wet', 3)); p.done();
  const send = []; p = await open({ askMjo: () => new Promise((r) => send.push(r)), ms: 450 }); assert.equal(send.length, 2);
  send[1](mjo(NOW, 'wet')); await wait(30); send[0](mjo(NOW, 'weak')); await wait(30); assert.match(p.head(), NONEED.en); p.done();
  p = await open({ askMjo: () => '<html>moved</html>', ms: 600 }); assert.match(p.head(), /MJO data couldn’t load/); p.done();
});
t('only the last days of the MJO file are saved, and the wheel still gets its trail', async () => {
  const long = Array.from({ length: 5000 }, (_, i) => mjo(NOW, 'wet', 5001 - i)).join('\n'), p = await open({ askMjo: () => long });
  const c = JSON.parse(p.w.localStorage.getItem('enso-cache')).mjo; assert.equal(c.split('\n').length, 120); assert.ok(long.endsWith(c));
  assert.equal(p.w.eval('MJO.data.track.length'), 40); p.done();
});
t('changing the language while waiting asks for the MJO once', async () => {
  const p = await open({ askMjo: NEVER }); for (let i = 0; i < 3; i++){ p.d.getElementById('langbtn').click(); await wait(20); }
  assert.equal(p.live.askedMjo, 1); assert.match(p.mjoCard(), LOADING.en); p.done();
});
