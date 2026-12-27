// Data builder tests. Run with:  node --test test/build-data.test.mjs
// The two fixtures are real replies for 25 Dec 2026, one from each NOAA server.
// Map frames use a made-up field, written the way each server writes it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as B from '../tools/build-data.mjs';

const here = path.dirname(new URL(import.meta.url).pathname);
const fx = (n) => fs.readFileSync(path.join(here, 'fixtures', n), 'utf8');
const NCEI = fx('ncei-oisst-20261225.ascii.txt');
const ERDDAP = fx('erddap-oisst-20261225.csv');
const BLOCKED = 'Error {\n    code=403;\n    message="Forbidden: Access Forbidden -- Your IP address is on this ERDDAP\'s request blacklist.";\n}\n';
const NOW = Date.UTC(2026, 11, 27, 0, 45);
const DAY0 = Date.UTC(1978, 0, 1);
const dayNo = (d) => (Date.parse(d) - DAY0) / 864e5;

// A smooth made-up field on the real map grid, written the way each server
// writes it. Land is blanked in a block so the fill value is exercised too.
const LATS = Array.from({ length: 31 }, (_, i) => -29.875 + 2 * i);
const LONS = Array.from({ length: 96 }, (_, i) => 100.125 + 2 * i);
const cell = (v, y, x) => (y < 8 && x > 20 && x < 40) ? null : (v === 'sst' ? 2500 : 0) + y * 7 - x;
const nceiMap = (v, day) => `Dataset {\n        Int16 ${v}[time = 1][zlev = 1][lat = 31][lon = 96];\n}\n---\n${v}.${v}[1][1][31][96]\n`
  + LATS.map((_, y) => `[0][0][${y}], ` + LONS.map((_, x) => cell(v, y, x) ?? -999).join(', ')).join('\n')
  + `\n\n${v}.time[1]\n${dayNo(day)}.0\n\n${v}.zlev[1]\n0.0\n\n${v}.lat[31]\n${LATS.join(', ')}\n\n${v}.lon[96]\n${LONS.join(', ')}\n`;
const erddapMap = (v, day) => LATS.flatMap((la, y) => LONS.map((lo, x) => {
  const c = cell(v, y, x); return `${day}T12:00:00Z,0.0,${la},${lo},${c == null ? 'NaN' : c / 100}`; })).join('\n') + '\n';

let calls, slept;
function net(route){
  calls = []; slept = 0; B.down.clear(); B.noFile.clear();
  B.clock.sleep = async (ms) => { slept += ms; };
  globalThis.fetch = async (u) => {
    u = decodeURIComponent(String(u)); calls.push(u);
    const r = route(u);
    if (r instanceof Error) throw r;
    return new Response(r[1], { status: r[0] });
  };
}
const isNcei = (u) => u.includes('ncei.noaa.gov'), isErd = (u) => u.includes('pfeg.noaa.gov');
const isMap = (u) => u.includes('(-30)') || u.includes('[240:8:480]');
const varOf = (u) => /(?:\?)(anom|sst)\[/.exec(u)[1];

// Both servers, holding every day up to `newest`.
const nceiUp = (newest) => (u) => {
  const m = /\.(\d{4})(\d\d)(\d\d)(_preliminary)?\.nc/.exec(u), day = `${m[1]}-${m[2]}-${m[3]}`;
  if (day > newest) return [404, 'not found'];
  return [200, isMap(u) ? nceiMap(varOf(u), day) : NCEI.replace('17890.0', dayNo(day) + '.0')];
};
const erddapUp = (newest) => (u) => {
  const day = (/\((\d{4}-\d\d-\d\d)T/.exec(u) || [, newest])[1];
  return [200, isMap(u) ? erddapMap(varOf(u), day) : ERDDAP.replaceAll('2026-12-25T', day + 'T')];
};
const either = (n, e) => (u) => isNcei(u) ? n(u) : isErd(u) ? e(u) : new Error('unexpected host ' + u);

const quietly = async (fn) => {
  const real = Date.now, log = console.log; const out = [];
  Date.now = () => NOW; console.log = (s) => out.push(s);
  try { await fn(out); } finally { Date.now = real; console.log = log; }
};
// Runs the whole builder in a scratch copy of data/ and returns what it left.
const build = async (prepare) => {
  const cwd = process.cwd(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'enso-'));
  const summary = process.env.GITHUB_STEP_SUMMARY, output = process.env.GITHUB_OUTPUT;
  delete process.env.GITHUB_STEP_SUMMARY; delete process.env.GITHUB_OUTPUT;
  fs.cpSync(path.join(here, '..', 'data'), path.join(dir, 'data'), { recursive: true });
  const J = (f) => JSON.parse(fs.readFileSync(path.join(dir, 'data', f), 'utf8'));
  const put = (f, o) => fs.writeFileSync(path.join(dir, 'data', f), JSON.stringify(o));
  // Pin the committed state, so the test does not depend on today's data.
  put('dmi.json', { ok: true, value: 0.13, date: '2026-12-24', source: 'oisst-nrt-coastwatch', history: [{ date: '2026-12-24', value: 0.13 }] });
  for (const v of ['anom', 'sst']){
    for (const f of fs.readdirSync(path.join(dir, 'data/sst'))) if (f.startsWith(v + '-')) fs.unlinkSync(path.join(dir, 'data/sst', f));
    const dates = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2026, 11, 18 - 7 * i)).toISOString().slice(0, 10));
    dates.forEach(d => put(`sst/${v}-${d}.json`, { date: d, committed: true }));
    put(`sst/index-${v}.json`, { variable: v, dates, newest: '2026-12-24', source: 'oisst-nrt-coastwatch' });
  }
  if (prepare) prepare({ J, put, dir });
  process.chdir(dir);
  let text;
  try { await quietly(async (out) => { await B.main(); text = out.join('\n'); }); }
  finally {
    process.chdir(cwd);
    if (summary !== undefined) process.env.GITHUB_STEP_SUMMARY = summary;
    if (output !== undefined) process.env.GITHUB_OUTPUT = output;
  }
  return { J, text, files: fs.readdirSync(path.join(dir, 'data/sst')) };
};

test('both NOAA servers give the same Indian Ocean grid', () => {
  const a = B.parseNcei(NCEI, 'anom'), b = B.parseErddap(ERDDAP);
  assert.equal(a.date, '2026-12-25'); assert.equal(b.date, '2026-12-25');
  assert.deepEqual(a.rows, b.rows);
});

test('both servers pack to the same map frame, for both layers', () => {
  for (const v of ['anom', 'sst'])
    assert.deepEqual(B.packGrid(B.parseNcei(nceiMap(v, '2026-12-25'), v)), B.packGrid(B.parseErddap(erddapMap(v, '2026-12-25'))));
});

test('THE BUG: a runner on the ERDDAP blacklist still builds everything, dated right', async () => {
  net(either(nceiUp('2026-12-25'), () => [403, BLOCKED]));
  const r = await build();
  const d = r.J('dmi.json');
  assert.deepEqual([d.value, d.west, d.east, d.cells, d.date, d.source], [0.2, 1.25, 1.05, { west: 100, east: 47 }, '2026-12-25', 'oisst-nrt-ncei']);
  assert.deepEqual(d.history.map(h => h.date), ['2026-12-24', '2026-12-25']);
  for (const v of ['anom', 'sst']){
    const ix = r.J(`sst/index-${v}.json`), f = r.J(`sst/${v}-2026-12-25.json`);
    assert.equal(ix.newest, '2026-12-25'); assert.equal(ix.source, 'oisst-nrt-ncei');
    assert.equal(ix.dates[0], '2026-12-25'); assert.equal(ix.dates.length, 12);
    assert.equal(f.variable, v); assert.equal(f.ok, true); assert.equal(f.source, 'oisst-nrt-ncei');
    assert.equal(f.nlat * f.nlon * 2, Buffer.from(f.data, 'base64').length);
    assert.equal('tried' in f, false);
  }
  assert.equal(calls.filter(isErd).length, 0);
  assert.equal(calls.filter(u => u.includes('20261226')).length, 1, 'a missing day is asked for once per run');
});

test('NCEI down: ERDDAP takes over, and the log says why', async () => {
  net(either(() => new TypeError('fetch failed'), erddapUp('2026-12-25')));
  const r = await build();
  assert.equal(r.J('dmi.json').source, 'oisst-nrt-coastwatch');
  assert.equal(r.J('dmi.json').value, 0.2);
  assert.equal(r.J('sst/index-sst.json').source, 'oisst-nrt-coastwatch');
  assert.match(r.text, /ok   dmi: 0\.2 .*passed over: oisst-nrt-ncei not answering/);
  assert.equal(calls.filter(isNcei).length, 3, 'tried three times, then left alone for the run');
});

test('a one-off hiccup is retried, not passed over', async () => {
  let n = 0;
  net(u => n++ ? nceiUp('2026-12-25')(u) : new TypeError('fetch failed'));
  await quietly(async () => assert.equal((await B.buildDmi()).dmi.source, 'oisst-nrt-ncei'));
});

test('everything down: committed data and its dates stay exactly as they were', async () => {
  net(either(() => [503, ''], () => [403, BLOCKED]));
  let before;
  const r = await build(({ J }) => { before = [J('dmi.json'), J('sst/index-anom.json'), J('sst/index-sst.json')]; });
  assert.deepEqual([r.J('dmi.json'), r.J('sst/index-anom.json'), r.J('sst/index-sst.json')], before);
  assert.match(r.text, /warn dmi: oisst-nrt-ncei http 503 \| oisst-nrt-coastwatch address barred, skipped/);
  assert.match(r.text, /warn anom: .*blacklist/);
  assert.equal(calls.filter(isErd).length, 1, 'a barred address stops asking the servers that barred it');
});

test('a plain 403 is still treated as a quota: back off, then try again', async () => {
  let n = 0;
  net(either(() => [404, ''], u => n++ ? erddapUp('2026-12-25')(u) : [403, 'Forbidden']));
  await quietly(async () => assert.equal((await B.buildDmi()).dmi.source, 'oisst-nrt-coastwatch'));
  assert.ok(slept >= 20000);
});

test('a fallback that is a day behind never steps the app back', async () => {
  net(either(() => [503, ''], erddapUp('2026-12-24')));
  const r = await build(({ J, put }) => {
    put('dmi.json', { ...J('dmi.json'), value: 0.2, date: '2026-12-25', source: 'oisst-nrt-ncei' });
    for (const v of ['anom', 'sst']){
      const ix = J(`sst/index-${v}.json`);
      put(`sst/${v}-2026-12-25.json`, { date: '2026-12-25' });
      put(`sst/index-${v}.json`, { ...ix, newest: '2026-12-25', source: 'oisst-nrt-ncei', dates: ['2026-12-25', ...ix.dates.slice(0, 11)] });
    }
  });
  assert.equal(r.J('dmi.json').date, '2026-12-25'); assert.equal(r.J('dmi.json').value, 0.2);
  const ix = r.J('sst/index-anom.json');
  assert.deepEqual([ix.newest, ix.source, ix.dates[0], ix.dates.length], ['2026-12-25', 'oisst-nrt-ncei', '2026-12-25', 12]);
  assert.match(r.text, /only has 2026-12-24; keeping/);
});

test('a posted but blank day is skipped, and the day before keeps its own date', async () => {
  const blank = (t) => t.replace(/^(\[0\]\[0\]\[\d+\]), (.*)$/gm, (_, i, v) => i + ', ' + v.split(',').map(() => -999).join(', '));
  net(u => { const r = nceiUp('2026-12-26')(u); return u.includes('20261226') ? [200, blank(r[1])] : r; });
  const r = await build();
  assert.equal(r.J('dmi.json').date, '2026-12-25');
  assert.equal(r.J('sst/index-sst.json').newest, '2026-12-25');
});

test('an older missing week comes from the final file, and says so', async () => {
  net(either(u => /202611(20)_preliminary/.test(u) ? [404, ''] : nceiUp('2026-12-25')(u), () => [403, BLOCKED]));
  const r = await build(({ dir }) => fs.unlinkSync(path.join(dir, 'data/sst/anom-2026-11-20.json')));
  const f = r.J('sst/anom-2026-11-20.json');
  assert.equal(f.source, 'oisst-final-ncei'); assert.equal(f.date, '2026-11-20');
  assert.equal(r.J('sst/index-anom.json').source, 'oisst-nrt-ncei');
});

test('a changed layout or a wrong day is refused, never guessed at', async () => {
  assert.throws(() => B.parseNcei(NCEI.replace('Int16 anom', 'Float32 anom'), 'anom'), /unexpected layout/);
  assert.throws(() => B.parseNcei('<html>maintenance</html>', 'anom'), /unexpected layout/);
  assert.throws(() => B.parseNcei(NCEI, 'sst'), /unexpected layout/);
  assert.throws(() => B.parseNcei(NCEI.replace(/^\[0\]\[0\]\[4\].*\n/m, ''), 'anom'), /does not match/);
  net(either(() => [200, NCEI.replace('17890.0', '17850.0')], () => [403, BLOCKED]));
  await quietly(async () => assert.rejects(B.buildDmi(), /the file for 2026-12-26 says it is 2026-11-15/));
});
