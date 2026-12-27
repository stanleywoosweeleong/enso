// Monsoon wind builder tests. Run with:  node --test test/build-wind.test.mjs
// Made-up winds in Open-Meteo's own shape.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as B from '../tools/build-wind.mjs';
import { buildChecks, runChecks } from '../tools/feed-health.mjs';

const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const NOW = Date.UTC(2026, 11, 27, 0, 40);
const reply = (now = NOW) => { const start = Date.parse(new Date(now).toISOString().slice(0, 10)) - 7 * 864e5;
  const time = Array.from({ length: 192 }, (_, i) => new Date(start + i * 36e5).toISOString().slice(0, 16));
  return B.POINTS.map((_, k) => ({ latitude: 1, longitude: 1, hourly_units: { wind_speed_925hPa: 'm/s' },
    hourly: { time, wind_speed_925hPa: time.map((_, i) => 9 + k + i / 100), wind_direction_925hPa: time.map((_, i) => (350 + i % 20) % 360) } })); };

// Run main() in an empty folder. route(n) answers the nth request.
async function run(route, before, now = NOW){
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wind-')), cwd = process.cwd(), log = console.log, was = globalThis.fetch;
  fs.mkdirSync(path.join(dir, 'data')); const file = path.join(dir, 'data/wind.json');
  if (before) fs.writeFileSync(file, before);
  let n = 0, slept = 0, error = null;
  B.clock.now = () => now; B.clock.sleep = async (ms) => { slept += ms; };
  globalThis.fetch = async () => { const r = route(++n); if (r instanceof Error) throw r;
    return typeof r === 'number' ? new Response('limit', { status: r }) : new Response(typeof r === 'string' ? r : JSON.stringify(r)); };
  process.chdir(dir); console.log = () => {};
  try { await B.main(); } catch (e){ error = e; } finally { process.chdir(cwd); console.log = log; globalThis.fetch = was; }
  const out = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null, files = fs.readdirSync(path.join(dir, 'data'));
  fs.rmSync(dir, { recursive: true });
  return { n, slept, error, out, files };
}

test('saves the winds with the time they were fetched', async () => {
  const r = await run(() => reply()); assert.equal(r.error, null); assert.deepEqual(r.files, ['wind.json']);
  const o = JSON.parse(r.out); assert.equal(o.fetchedAt, '2026-12-27T00:40:00.000Z'); assert.equal(o.time.at(-1), '2026-12-27T23:00');
  assert.deepEqual(o.points[2].speed, reply()[2].hourly.wind_speed_925hPa); assert.ok(r.out.length < 20000, `${r.out.length} bytes`);
});
test('a failure keeps the last good file exactly as it was, and is reported', async () => {
  const good = JSON.stringify({ fetchedAt: '2026-12-26T18:30:00.000Z', time: [], points: [] });
  for (const bad of [429, 500, new TypeError('fetch failed'), 'not json', [], {}]){
    const r = await run(() => bad, good); assert.match(r.error.message, /last good file is kept/); assert.equal(r.out, good);
    assert.equal(r.n, 4); assert.ok(r.slept > 60000 && r.slept < 300000); assert.deepEqual(r.files, ['wind.json']);
  }
});
test('a short outage is ridden out', async () => {
  const r = await run((n) => n < 3 ? 503 : reply()); assert.equal(r.error, null); assert.equal(r.n, 3); assert.ok(r.out);
});
test('a reply the app should not use is refused', () => {
  const change = (f) => { const r = reply(); f(r); return () => B.pack(r, NOW); };
  assert.throws(() => B.pack(reply(NOW - 864e5), NOW), /newest day/);                 // old winds under a new time
  assert.throws(change((r) => r.pop()), /expected 5 points/);
  assert.throws(change((r) => { r[1].hourly_units.wind_speed_925hPa = 'km/h'; }), /km\/h/);
  assert.throws(change((r) => { r[3].hourly.wind_speed_925hPa.fill(null, 150); }), /only .* hours/);
  assert.throws(change((r) => { r[0].hourly.wind_speed_925hPa[5] = -3; }), /impossible/);
  assert.throws(change((r) => { r[0].hourly.wind_direction_925hPa.pop(); }), /short/);
  assert.doesNotThrow(change((r) => { r[0].hourly.wind_speed_925hPa[190] = null; }));  // one gap is fine
});
test('the job and the app ask for the same winds, and only the app holds the method', () => {
  const src = html.slice(html.indexOf('var MSI_LON'), html.indexOf('// Determine monsoon phase from the calendar.'));
  const app = new Function('fetch', src + '\n; return { p: windPoints(), run: fetchMonsoon, compute: computeMonsoon };');
  let url; const a = app(async (u) => { url = u; throw 0; }); a.run().catch(() => {});
  assert.deepEqual(a.p, B.POINTS); assert.equal(url, B.URL_);
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'tools/build-wind.mjs'), 'utf8'), /Math\.cos|SURGE_/);
});
test('the app reads the same index from the file as from the service', async () => {
  const src = html.slice(html.indexOf('var MSI_LON'), html.indexOf('function load(){')).replace(/\nwindow\.addEventListener[\s\S]*$/, '');
  const app = (body) => new Function('fetch', src + '\n; return { file: fetchWindFile, live: fetchMonsoon };')(async () => ({ ok: true, json: async () => JSON.parse(JSON.stringify(body)) }));
  const { at: a, ...file } = await app(B.pack(reply(), NOW)).file(), { at: b, ...live } = await app(reply()).live();
  assert.equal(a, NOW); assert.ok(b > 0); assert.deepEqual(file, live); assert.equal(file.surge, true);
});
test('the daily feed check covers the file', async (tc) => {
  const c = buildChecks('https://p', 'https://s').filter((x) => /wind/.test(x.name)); assert.equal(c.length, 1);
  assert.match(c[0].url, /^https:\/\/s\/data\/wind\.json/); tc.mock.method(Date, 'now', () => NOW + 2 * 36e5);
  const check = async (body, status = 200) => (await runChecks(c, async () => new Response(body, { status })))[0].status;
  const good = B.pack(reply(), NOW);
  assert.equal(await check(JSON.stringify(good)), 'OK'); assert.equal(await check('', 404), 'FAIL');
  assert.equal(await check(JSON.stringify({ ...good, fetchedAt: new Date(NOW - 30 * 36e5).toISOString() })), 'FAIL');
  assert.equal(await check(JSON.stringify({ ...good, points: [] })), 'FAIL');
});
