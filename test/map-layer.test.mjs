// Ocean map layer tests: does the map itself change when a layer button is tapped?
// Runs the real index.html in a simulated page with a real drawing surface.
// Needs two packages that the app itself does not use, so they are not in the repo:
//   npm i --no-save --prefix /tmp/enso-test jsdom @napi-rs/canvas
//   ENSO_TEST_MODULES=/tmp/enso-test node --test test/map-layer.test.mjs
// Without them every test here is skipped.
// This is not a browser: page layout is imitated, so check a real one before release.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
let JSDOM, VirtualConsole, createCanvas;
try {
  const req = createRequire(path.join(process.env.ENSO_TEST_MODULES || root, 'x.js'));
  ({ JSDOM, VirtualConsole } = req('jsdom')); ({ createCanvas } = req('@napi-rs/canvas'));
} catch { /* skipped below */ }
const t = (name, fn) => test(name, { skip: !JSDOM && 'jsdom / @napi-rs/canvas not installed', timeout: 60000 }, fn);

const HTML = fs.readFileSync(process.env.ENSO_HTML || path.join(root, 'index.html'), 'utf8');
const file = (f) => fs.readFileSync(path.join(root, 'data/sst', f), 'utf8');
const DATES = { anom: JSON.parse(file('index-anom.json')).dates, sst: JSON.parse(file('index-sst.json')).dates };
const NEW = DATES.anom[0], PREV = DATES.anom[1], OLD = DATES.anom[5];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const never = () => new Promise(() => {});
const OFF = () => { throw new TypeError('Failed to fetch'); };

// route(name) may return a promise, 'body', null for a 404, or throw for no network.
async function open({ route = () => undefined, lang = 'en', width = 390, height = 844 } = {}){
  const errors = [], live = { route, asked: [] };
  const vc = new VirtualConsole(); vc.on('jsdomError', (e) => errors.push(String(e.detail || e)));
  const dom = new JSDOM(HTML, { runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc,
    url: 'https://example.test/enso/', beforeParse(w){
      w.localStorage.setItem('enso-lang', lang);
      w.Date.now = () => Date.parse(NEW + 'T12:00:00Z') + 1.5 * 864e5;
      w.matchMedia ||= () => ({ matches: false, addEventListener(){} });
      w.addEventListener('unhandledrejection', (e) => errors.push(String(e.reason)));
      const st = w.setTimeout; w.setTimeout = (f, ms, ...a) => st(f, ms === 20000 ? 400 : ms, ...a);  // shorten the wait
      w.fetch = async (u) => {
        const m = /data\/sst\/([\w-]+)\.json/.exec(u), f = /feed=(sst&var=\w+&date=[\w-]+)/.exec(u);
        const name = m ? m[1] : f ? f[1] : null;
        if (!name) throw new TypeError('Failed to fetch');
        live.asked.push(name);
        let b = await live.route(name);
        if (b === undefined) b = m ? file(name + '.json') : null;
        return { ok: b !== null, status: b === null ? 404 : 200, text: async () => b, json: async () => JSON.parse(b) };
      };
      const P = w.HTMLCanvasElement.prototype, real = (c) => (c._c ||= createCanvas(300, 150));
      for (const k of ['width', 'height'])
        Object.defineProperty(P, k, { get(){ return real(this)[k]; }, set(v){ real(this)[k] = v; } });
      P.getContext = function(){
        const g = real(this).getContext('2d');
        if (!g._d){ g._d = g.drawImage; g.drawImage = function(src, ...a){
          const c = src._c || src; if (!c.width || !c.height) throw new Error('drawImage: empty canvas');  // as browsers do
          return g._d.call(this, c, ...a); }; }
        return g;
      };
      // Imitated layout: the panel under the map grows with its contents.
      const shown = (el) => el.closest('.show');
      Object.defineProperty(w.HTMLElement.prototype, 'clientWidth', { get(){ return this.closest('.nmapfull') && !shown(this) ? 0 : width; } });
      Object.defineProperty(w.HTMLElement.prototype, 'clientHeight', { get(){
        if (!this.classList.contains('nmapfull-canvas') || !shown(this)) return 0;
        const q = (s) => w.document.querySelector('.nmapfull-ctl ' + s), txt = (s) => (q(s)?.textContent || '').length;
        return height - 57 - 100 - (q('.sstmode') ? 34 : 0) - (q('.sstplayer') ? 60 : 0)
          - 18 * Math.ceil(txt('.sststatus') / 55) - 18 * Math.ceil(txt('.sstlong') / 55);
      } });
    } });
  const w = dom.window, d = w.document;
  await wait(60);
  // The cards need live NOAA feeds; the fullscreen map does not, so open it directly.
  const openMap = async () => { w.NinoMap.openFull('card');
    for (let i = 0; i < 100 && !d.querySelector('.nmapfull-ctl .sstmode'); i++) await wait(20); };
  await openMap();
  const cv = () => d.getElementById('nmap-full');
  const pix = () => Buffer.from(cv()._c.getContext('2d').getImageData(0, 0, cv().width, cv().height).data).toString('base64');
  const btn = (i) => d.querySelectorAll('.nmapfull-ctl .sstmode button')[i];
  return { w, d, live, errors, pix, openMap, SST: w.NinoMap.SST,
    tap: async (v, ms = 120) => { btn(v === 'sst' ? 1 : 0).click(); await wait(ms); },
    on: () => [0, 1].map((i) => btn(i).classList.contains('on')).join(),
    status: () => d.querySelector('.sststatus').textContent,
    date: () => d.getElementById('nsstdate-full')?.textContent,
    // What the map should look like now: the same state, drawn again from scratch.
    fresh(){ w.NinoMap.resizeAll(); return pix(); },
    done(){ assert.deepEqual(errors, []); w.close(); } };
}
// The heart of it: right colours, for the date on the label, with no drag or play.
function assertPainted(p, v, date, plain){
  const now = p.pix(), st = p.SST.state();
  assert.notEqual(now, plain, 'the map is still uncoloured');
  assert.equal(st.frameVar, v); assert.equal(st.date, date); assert.equal(p.date(), date);
  assert.equal(now, p.fresh(), 'the map does not show the current frame until redrawn');
  assert.equal(p.d.getElementById('nmap-full').parentElement.clientHeight, parseInt(p.d.getElementById('nmap-full').style.height),
    'the map covers the buttons');
}
const held = () => { const w = []; return { wait: () => new Promise((r) => w.push(r)), release: () => w.splice(0).forEach((r) => r()) }; };

for (const lang of ['zh', 'en', 'ms']) for (const width of [390, 500, 1200])
  t(`both buttons colour the map at once: ${lang}, ${width}px`, async () => {
    const p = await open({ lang, width });
    const size = p.d.getElementById('nmap-full').height;
    await p.tap('sst'); assertPainted(p, 'sst', NEW, null); assert.equal(p.on(), 'false,true'); const a = p.pix();
    await p.tap('anom'); assertPainted(p, 'anom', NEW, a); assert.equal(p.on(), 'true,false'); const b = p.pix();
    await p.tap('sst'); assertPainted(p, 'sst', NEW, b); assert.equal(p.pix(), a);
    await p.tap('sst'); assert.equal(p.on(), 'false,false');
    const off = p.pix(); assert.equal(off, p.fresh()); assert.notEqual(off, a);
    assert.equal(p.d.getElementById('nmap-full').height, size);
    await p.tap('sst'); assertPainted(p, 'sst', NEW, off);
    assert.equal(p.status(), ''); p.done();
  });

t('first open with the data still on its way', async () => {
  const h = held(), p = await open({ route: () => h.wait() });
  const plain = p.pix();
  await p.tap('anom'); assert.match(p.status(), /Loading/);
  const waiting = p.pix(); assert.equal(waiting, p.fresh());
  h.release(); await wait(30); h.release(); await wait(120);
  assertPainted(p, 'anom', NEW, waiting); assert.notEqual(p.pix(), plain); p.done();
});

t('slow connection: the newest map shows first, the rest follow', async () => {
  const h = held();
  const p = await open({ route: (n) => n.startsWith('sst-') && !n.endsWith(NEW) ? h.wait() : undefined });
  const plain = p.pix();
  await p.tap('sst'); assertPainted(p, 'sst', NEW, plain); assert.equal(p.SST.state().n, 1);
  assert.equal(p.status(), '');
  h.release(); await wait(120);
  assert.equal(p.SST.state().n, 12); assertPainted(p, 'sst', NEW, plain); p.done();
});

t('a file that never answers does not hold the map up, and is named', async () => {
  const p = await open({ route: (n) => n === 'sst-' + OLD ? never() : undefined });
  const plain = p.pix();
  await p.tap('sst'); assertPainted(p, 'sst', NEW, plain);
  await wait(500); assert.equal(p.SST.state().n, 11); assert.ok(p.status().includes(OLD)); p.done();
});

for (const [why, body] of [['missing', null], ['damaged', '{"ok":tr'], ['cut short', 'short'], ['wrong date', 'date']])
  for (const lang of ['zh', 'en', 'ms'])
    t(`newest file ${why}: says so and does not pass off the older map as the latest: ${lang}`, async () => {
      let bad = true;
      const p = await open({ lang, route: (n) => {
        if (!bad || n !== 'sst-' + NEW) return undefined;
        if (body === 'date') return file(`sst-${PREV}.json`);
        if (body !== 'short') return body;
        const o = JSON.parse(file(n + '.json')); o.data = o.data.slice(0, 400); return JSON.stringify(o);
      } });
      const plain = p.pix();
      await p.tap('sst'); assertPainted(p, 'sst', PREV, plain);
      const s = p.status(); assert.ok(s.includes(NEW) && s.includes(PREV), s); assert.doesNotMatch(s, /[{}]|undefined/);
      await p.tap('sst'); assert.ok(!p.status().includes(NEW));
      bad = false; await p.tap('sst'); assertPainted(p, 'sst', NEW, plain); assert.equal(p.status(), ''); p.done();
    });

t('nothing loads: an error, no colours, and a tap retries', async () => {
  let up = false;
  const p = await open({ route: () => up ? undefined : OFF() });
  const plain = p.pix();
  await p.tap('anom'); assert.match(p.status(), /Could not load/); assert.equal(p.date(), undefined);
  const failed = p.pix(); assert.equal(failed, p.fresh());
  up = true; await p.tap('anom'); assertPainted(p, 'anom', NEW, failed); assert.equal(p.status(), ''); p.done();
});

t('switching: old colours go at once, late replies and their failures are ignored', async () => {
  const h = held();
  const p = await open({ route: (n) => n.includes('anom') ? h.wait().then(() => null) : undefined });
  await p.tap('anom'); const plain = p.pix();
  await p.tap('sst'); assertPainted(p, 'sst', NEW, plain); const good = p.pix();
  h.release(); await wait(150);
  assert.equal(p.pix(), good); assert.equal(p.status(), ''); assert.equal(p.SST.state().err, null);
  p.live.route = () => never();
  await p.tap('anom', 60); assert.notEqual(p.pix(), good); assert.match(p.status(), /Loading/);
  assert.equal(p.date(), undefined); p.done();
});

t('quick double switch ends on the last button tapped', async () => {
  const p = await open({ route: () => wait(20).then(() => undefined) });
  const plain = p.pix();
  await p.tap('sst', 5); await p.tap('anom', 5); await p.tap('sst', 5); await p.tap('anom', 300);
  assertPainted(p, 'anom', NEW, plain); assert.equal(p.on(), 'true,false'); p.done();
});

t('backup source: colours arrive the same way, and gaps are named', async () => {
  const p = await open({ route: (n) => {
    const m = /^sst&var=(\w+)&date=([\w-]+)/.exec(n); if (!m) return null;
    const d = m[2] === 'last' ? NEW : m[2]; return d === OLD || !DATES.sst.includes(d) ? null : file(`${m[1]}-${d}.json`);
  } });
  const plain = p.pix();
  await p.tap('sst', 400); assertPainted(p, 'sst', NEW, plain);
  assert.equal(p.SST.state().n, 11); assert.ok(p.status().includes(OLD)); p.done();
});

t('data that lands while the map is opening does not break it', async () => {
  const h = held(), p = await open({ route: () => h.wait() });
  p.w.NinoMap.closeFull(); h.release(); await wait(20);
  p.w.NinoMap.openFull('card'); h.release(); await wait(120);
  const plain = p.pix(); await p.tap('anom'); assertPainted(p, 'anom', NEW, plain); p.done();
});

t('play, seek, move, zoom and every projection still work', async () => {
  const p = await open(); await p.tap('sst');
  const seen = new Set([p.pix()]);
  p.SST.seek(0); assertPainted(p, 'sst', DATES.sst[11], p.pix() + 'x'); seen.add(p.pix());
  p.SST.play(); await wait(950); assert.ok(p.SST.state().i >= 1); seen.add(p.pix()); p.SST.stop();
  assertPainted(p, 'sst', p.SST.state().date, null);
  for (const pr of ['equi', 'winkel', 'ortho']){
    p.w.NinoMap.setProj('full', pr); seen.add(p.pix());
    await p.tap('anom'); assertPainted(p, 'anom', NEW, null); seen.add(p.pix());
    await p.tap('sst'); assertPainted(p, 'sst', NEW, null); seen.add(p.pix());
  }
  p.w.NinoMap.setView('full', 'my'); seen.add(p.pix()); p.w.NinoMap.zoom('full', 1); seen.add(p.pix());
  assertPainted(p, 'sst', NEW, null); assert.ok(seen.size >= 11, String(seen.size)); p.done();
});

t('offline: saved maps colour at once; a layer never opened says it could not load', async () => {
  // The real sw.js, with a pretend cache and a network that can be switched off.
  let online = true; const stores = {}, on = {}, base = 'https://example.test/enso/';
  const key = (r, o) => { const u = new URL(r.url || r, base); if (o?.ignoreSearch) u.search = ''; return u.href; };
  const store = (n) => (stores[n] ||= new Map());
  const caches = { open: async (n) => ({ put: async (r, v) => { store(n).set(key(r), v); } }), keys: async () => Object.keys(stores),
    match: async (r, o) => { for (const m of Object.values(stores)) if (m.has(key(r, o))) return m.get(key(r, o)).clone(); } };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'sw.js'), 'utf8'), { caches, URL, Promise, Response,
    self: { addEventListener: (n, f) => { on[n] = f; }, registration: {} },
    fetch: async (r) => { if (!online) OFF(); return new Response(file(r.url.split('/').pop())); } });
  const viaWorker = async (n) => {
    if (n.startsWith('sst&')) OFF();                       // the backup source is never cached
    let out; on.fetch({ request: { method: 'GET', mode: 'cors', url: `${base}data/sst/${n}.json` }, respondWith: (x) => { out = x; } });
    const r = await out; if (!r) OFF(); return r.text();
  };
  const first = await open({ route: viaWorker }); await first.tap('sst'); assertPainted(first, 'sst', NEW, null); first.done();
  online = false;
  const p = await open({ route: viaWorker }), plain = p.pix();
  await p.tap('sst'); assertPainted(p, 'sst', NEW, plain); assert.equal(p.SST.state().n, 12); assert.equal(p.status(), '');
  for (const m of Object.values(stores)) for (const k of [...m.keys()]) if (k.includes('anom')) m.delete(k);
  const q = await open({ route: viaWorker }); await q.tap('anom');
  assert.match(q.status(), /Could not load/); assert.equal(q.date(), undefined); p.done(); q.done();
});
