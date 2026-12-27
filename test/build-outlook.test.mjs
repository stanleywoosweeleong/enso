// NOAA outlook builder tests. Run with:  node --test test/build-outlook.test.mjs
// The page below has the markup of NOAA's own, as a GitHub runner received it on 27 December 2026.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as B from '../tools/build-outlook.mjs';
import { buildChecks, runChecks } from '../tools/feed-health.mjs';

const NOW = Date.parse('2026-12-27T01:20:00Z');
const PAST = JSON.parse(fs.readFileSync(new URL('./fixtures/noaa-synopses.json', import.meta.url), 'utf8')), last = PAST.at(-1);
const coded = (s) => s.replace(/ñ/g, '&ntilde;').replace(/%/g, '&#37;');
const page = (x = last) => `<title>ENSO</title><font size="3">\n issued by<br>\n CLIMATE PREDICTION CENTER/NCEP/NWS<br>\n </font></td></tr><tr><td><font size="4">\n ${x.issued}\t\t</font></td></tr>
<tr><td><p align="center">\n<font size="3">\n<strong>ENSO Alert System Status: </font>\n<a href="./enso-alert-readme.shtml">\n<font size="2">\n<span style="color:red">${coded(x.status)}</span>\n</strong></font></a></p></td></tr>
<tr><td align="justify"><p align="justify"><font face="verdana,arial" size="2">\n<u>Synopsis:</u>&nbsp;<strong>\n${coded(x.synopsis)}\n</strong></font></p>
<font size="2">\n<p>During November, El Ni&ntilde;o strengthened <a href="./figure01.gif">[Fig. 1]</a>, 180&deg;-100&deg;W.</p><p>The next ENSO Diagnostics Discussion is scheduled for ${x.next}.  <br></p>`;

async function run(route, before, now = NOW, force = false){
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'out-')), cwd = process.cwd(), log = console.log, was = globalThis.fetch;
  fs.mkdirSync(path.join(dir, 'data')); const file = path.join(dir, 'data/outlook.json');
  if (before) fs.writeFileSync(file, before);
  let n = 0, error = null;
  B.clock.now = () => now; B.clock.sleep = async () => {};
  globalThis.fetch = async () => { const r = route(++n); if (r instanceof Error) throw r; return typeof r === 'number' ? new Response('no', { status: r }) : new Response(r); };
  process.chdir(dir); console.log = () => {};
  try { await B.main(force); } catch (e){ error = e; } finally { process.chdir(cwd); console.log = log; globalThis.fetch = was; }
  const out = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null, files = fs.readdirSync(path.join(dir, 'data'));
  fs.rmSync(dir, { recursive: true });
  return { n, error, out, files };
}
const saved = (x, at) => JSON.stringify(B.read(page(x), Date.parse(at)));

test('reads the whole synopsis of every past issue, one sentence or two', () => {
  for (const x of PAST){
    const o = B.read(page(x), NOW);
    for (const k of ['issued', 'next', 'status', 'synopsis']) assert.equal(o[k], x[k], x.id);
    assert.equal(o.fetchedAt, '2026-12-27T01:20:00.000Z');
  }
});
test('each issue came out on the day the one before announced', () => { for (let i = 1; i < PAST.length; i++) assert.equal(PAST[i].issued, PAST[i - 1].next); });
test('a page the app should not be given is refused', () => {
  const bad = (a, b, why) => { const p = page(), q = p.replace(a, b); assert.notEqual(p, q); assert.throws(() => B.read(q, NOW), why); };
  assert.throws(() => B.read('<h1>Site under maintenance</h1>', NOW), /not the page/);
  bad('10 December 2026', '', /no issue date/); bad('10 December 2026', '10 December 2027', /future/);
  bad(coded(last.status), 'See notice', /unexpected status/); bad(coded(last.synopsis), '', /looks wrong/);
  bad('spring.', 'spring', /looks wrong/); bad('spring.', 'spr\ufffdng.', /looks wrong/); bad('spring.', 'spring &weird; x.', /unknown character/);
  bad(/<\/p>\s*<font size="2">\s*<p>/, ' ', /looks wrong/);                       // the next paragraph run into it
});
test('a failure keeps the last good file exactly as it was, and is reported', async () => {
  const good = saved(last, '2026-12-25T01:20:00Z');
  for (const r of [403, 503, new TypeError('fetch failed'), '<p>notice</p>', page(PAST.at(-2))]){
    const x = await run(() => r, good); assert.match(x.error.message, /last good file is kept/); assert.equal(x.out, good); assert.equal(x.n, 4); assert.deepEqual(x.files, ['outlook.json']);
  }
  const x = await run((n) => n < 3 ? 503 : page(), good); assert.equal(x.error, null); assert.equal(JSON.parse(x.out).fetchedAt, '2026-12-27T01:20:00.000Z');
});
test('NOAA is asked once a day, and at every run once a new issue is due', async () => {
  const had = saved(last, '2027-01-14T01:20:00Z'), jan = { ...last, issued: '14 January 2027', next: '11 February 2027' };
  const at = (now, reply = page()) => run(() => reply, had, Date.parse(now));
  let r = await at('2027-01-14T12:00:00Z'); assert.equal(r.n, 0);                    // nothing due
  r = await at('2027-01-14T13:20:00Z'); assert.equal(r.n, 1); assert.equal(r.out, had);      // due, not out yet: no new file
  r = await at('2027-01-14T14:20:00Z', page(jan)); assert.equal(JSON.parse(r.out).issued, '14 January 2027');
  r = await at('2027-01-15T01:20:00Z'); assert.equal(r.n, 1); assert.equal(JSON.parse(r.out).fetchedAt, '2027-01-15T01:20:00.000Z');  // daily check
  r = await run(() => page(), saved(last, '2026-12-27T01:00:00Z'), NOW, true); assert.equal(r.n, 1);        // started by hand
  r = await run(() => page()); assert.ok(r.out);                                       // first run ever
});
test('it runs on its own', () => {
  const y = fs.readFileSync(new URL('../.github/workflows/outlook-data.yml', import.meta.url), 'utf8');
  assert.match(y, /group: outlook-data/); assert.match(y, /git add data\/outlook\.json/);
});
test('the daily feed check covers the file', async (tc) => {
  const c = buildChecks('https://p', 'https://s').filter((x) => /built: NOAA outlook/.test(x.name)); assert.equal(c.length, 1);
  assert.match(c[0].url, /^https:\/\/s\/data\/outlook\.json/); let now = NOW + 20 * 36e5; tc.mock.method(Date, 'now', () => now);
  const check = async (body, status = 200) => (await runChecks(c, async () => new Response(body, { status })))[0].status, good = saved(last, '2026-12-27T01:20:00Z');
  assert.equal(await check(good), 'OK'); assert.equal(await check('', 404), 'FAIL'); assert.equal(await check(saved(last, '2026-12-24T01:20:00Z')), 'FAIL');
  assert.equal(await check(good.replace(/"synopsis":".*?"/, '"synopsis":""')), 'FAIL');
  now = Date.parse('2027-01-17T12:00:00Z'); assert.equal(await check(saved(last, '2027-01-17T01:20:00Z')), 'WARN');   // NOAA is late
  now = Date.parse('2027-01-30T12:00:00Z'); assert.equal(await check(saved(last, '2027-01-30T01:20:00Z')), 'FAIL');   // too old to show
});
