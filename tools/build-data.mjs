#!/usr/bin/env node
/**
 * Data builder — runs on the GitHub runner, not in a user's request
 * =================================================================
 * Two feeds could never be made reliable from inside a Cloudflare Worker:
 *
 *   OISST grids  — ERDDAP takes seconds per query and answered coastwatch 403
 *                  and 522 from Cloudflare IPs. On 16 Aug 2026 the same Worker
 *                  got NRT at 12:12 and the two-week-old final product at
 *                  12:24. Nothing had changed. It is latency and load, not a
 *                  block, and no amount of header tuning converges on it.
 *   BoM IOD      — 403 to Cloudflare IPs AND to GitHub runners. Retired
 *                  entirely; the DMI is computed from OISST instead.
 *
 * The GitHub runner has minutes rather than milliseconds, so the fetching moves
 * here (from NCEI first, then ERDDAP -- see WHERE THE GRID COMES FROM below),
 * the result is committed, and the app reads
 * static JSON from its own origin — no CORS, no proxy, no timeout, cached by
 * the service worker, and it works offline.
 *
 * Feeds that already answer in milliseconds (roni, weekly, mjo, outlook,
 * dmimon) stay on the Worker. They were green in every run; do not move them.
 *
 * Layout, chosen so the repo does not balloon:
 *   data/sst/index.json           small manifest: grid geometry + dates held
 *   data/sst/anom-YYYY-MM-DD.json one frame, written ONCE and never rewritten
 *   data/dmi.json                 tiny, rewritten daily (computed DMI)
 * One new ~8 KB file per variable per day, older ones pruned from the tree.
 */

import { writeFile, readFile, mkdir, readdir, unlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const UA = 'Mozilla/5.0 (compatible; ENSO-Monitor-builder/1.0; +https://github.com/stanleywoosweeleong)';

// WHERE THE GRID COMES FROM, and why the producer's own server goes first.
//
// Until Dec 2026 the only hosts here were coastwatch and upwell. Those are two
// names for ERDDAP servers that share one IP BLACKLIST, so they were never
// independent of each other. GitHub lends each run a random shared address, and
// some of those addresses are on the list because of other people's traffic.
// Between 20 Nov and 26 Dec 2026, 15 of 73 runs got nothing from either host: 10
// on http 403 and 5 because neither host answered at all. Every one was still
// green, because the run holds the committed frames when it cannot fetch.
//
// NCEI makes OISST and publishes it as one file per day. ERDDAP serves copies of
// those files: same grid cells, same values. So: NCEI first, ERDDAP as a real
// second route. The two-week-old FINAL product stays last.
const NCEI = 'https://www.ncei.noaa.gov/thredds/dodsC/OisstBase/NetCDF/V2.1/AVHRR/';
const NCEI_BACK_DAYS = 10;     // how far back to look for the newest daily file
const ERDDAP = [
  { name: 'coastwatch', base: 'https://coastwatch.pfeg.noaa.gov/erddap/griddap/' },
  { name: 'upwell',     base: 'https://upwell.pfeg.noaa.gov/erddap/griddap/' },
];
const DATASETS = [
  { name: 'nrt',   id: 'ncdcOisst21NrtAgg' },   // ~1 day behind
  { name: 'final', id: 'ncdcOisst21Agg' },      // ~2 weeks behind BY DESIGN
];

// 2 deg cells. The Niño boxes are 50-60 deg wide and the source is a smoothed
// analysis, so 1.5 -> 2 deg costs nothing visible and takes a frame from
// ~13.7 KB to ~7.8 KB, which matters when one is committed every day.
const LAT0 = -30, LAT1 = 30, LON0 = 100, LON1 = 290, STRIDE = 8;
const STEP = 0.25 * STRIDE;
const FILL = -32768;

const WEEKS = 12;          // frames kept, matching the weekly Niño 3.4 card
const KEEP_DAYS = 120;     // prune frames older than this from the working tree
const OUT = 'data';

// ERDDAP rate-limits. On 16 Aug 2026 a cold start fetched 12 `anom` frames
// happily and then got 403 from ALL FOUR sources on the very first `sst`
// request. A plain 403 is still treated as a quota and backed off; one that
// names the blacklist is final, and no amount of waiting lifts it. The Worker
// was also seen flipping between NRT and the final product minutes apart.
//
// So: pace the requests, and cap how many NEW frames one run may fetch. Frames
// are permanent once written, so a cold start simply finishes over a few runs
// and steady state is one new frame per variable per day -- two requests.
const PACE_MS = 2500;          // between requests, whichever server
const MAX_NEW_PER_RUN = 6;     // across all variables
const RATE_LIMIT_BACKOFF_MS = 20000;

const MIN_FRAME_CELLS = 2000;   // a full frame holds ~2580 ocean cells

// Swapped out by the tests so they do not really wait.
const clock = { sleep: (ms) => new Promise(r => setTimeout(r, ms)) };
const sleep = (ms) => clock.sleep(ms);

/* ---------------------------------------------------------------- helpers */

const fail = (msg, props) => Object.assign(new Error(msg), props);

async function get(url, { tries = 3, timeout = 60000, headers = {} } = {}){
  let last, rateLimited = false;
  for (let i = 1; i <= tries; i++){
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeout);
    try {
      const r = await fetch(url, { signal: ac.signal, headers: { 'User-Agent': UA, ...headers } });
      if (r.ok) return await r.text();
      const body = await r.text().catch(() => '');
      last = fail('http ' + r.status, { status: r.status });
      // "Not there" and "this address is barred" are answers. Asking again
      // will not change them, and a barred address asking more looks worse.
      if (r.status === 404) throw fail(last.message, { status: 404, final: true });
      if (r.status === 403 && /blacklist/i.test(body))
        throw fail('http 403 (runner address is on the ERDDAP blacklist)', { status: 403, final: true, barred: true });
      // Any other 403/429 may be quota -- the same URL worked a moment ago.
      // Retrying in four seconds just spends more of it.
      rateLimited = (r.status === 403 || r.status === 429);
    } catch (e){
      if (e.final) throw e;
      last = fail(e.name === 'AbortError' ? 'timeout' : (e.message || String(e)), { unreachable: true });
      rateLimited = false;
    } finally { clearTimeout(timer); }
    if (i < tries) await sleep(rateLimited ? RATE_LIMIT_BACKOFF_MS : 4000 * i);
  }
  throw last || new Error('failed');
}

/* Both parsers return { date, rows:[{lat,lon,v}] } with land and gaps dropped.
 * The date always comes from inside the reply, never from the URL. */

// ERDDAP .csv0: time, depth, lat, lon, value
function parseErddap(csv){
  const rows = [];
  let date = null;
  for (const line of csv.split('\n')){
    const c = line.split(',');
    if (c.length < 5) continue;
    if (!date) date = c[0].slice(0, 10);
    const lat = +c[2], lon = +c[3], v = parseFloat(c[4]);
    if (!isFinite(lat) || !isFinite(lon) || !isFinite(v) || v <= -9.98) continue;  // land or gap
    rows.push({ lat, lon, v });
  }
  return { date, rows };
}

// NCEI THREDDS .ascii of one daily file. Values are packed Int16 in hundredths
// of a degree (199 = 1.99), fill -999; time is days since 1978-01-01.
function parseNcei(txt, variable){
  if (!new RegExp('Int16\\s+' + variable + '\\[').test(txt))
    throw new Error(`unexpected layout (${variable} is not packed Int16)`);
  const axis = (name) => {
    const m = new RegExp('^' + variable + '\\.' + name + '\\[\\d+\\]\\s*\\r?\\n([^\\r\\n]+)', 'm').exec(txt);
    if (!m) throw new Error('no ' + name + ' axis in the reply');
    return m[1].split(',').map(Number);
  };
  const lats = axis('lat'), lons = axis('lon'), day = axis('time')[0];
  const rows = [];
  let lines = 0;
  for (const m of txt.matchAll(/^\[0\]\[0\]\[(\d+)\],\s*(.+)$/gm)){
    const vals = m[2].split(',').map(Number);
    if (vals.length !== lons.length || +m[1] !== lines) throw new Error('grid does not match its axes');
    lines++;
    vals.forEach((raw, i) => {
      if (isFinite(raw) && raw > -998) rows.push({ lat: lats[+m[1]], lon: lons[i], v: raw / 100 });
    });
  }
  if (lines !== lats.length) throw new Error('grid does not match its axes');
  if (!isFinite(day)) throw new Error('no date in the reply');
  return { rows, date: iso(new Date(Date.UTC(1978, 0, 1) + Math.floor(day) * 864e5)) };
}

function packGrid({ date, rows }){
  const nlat = Math.round((LAT1 - LAT0) / STEP) + 1;
  const nlon = Math.round((LON1 - LON0) / STEP) + 1;
  const g = new Int16Array(nlat * nlon).fill(FILL);
  let n = 0;
  for (const { lat, lon, v } of rows){
    const iy = Math.round((lat - LAT0) / STEP), ix = Math.round((lon - LON0) / STEP);
    if (iy < 0 || iy >= nlat || ix < 0 || ix >= nlon) continue;
    g[iy * nlon + ix] = Math.max(-32000, Math.min(32000, Math.round(v * 100)));
    n++;
  }
  // A frame is permanent once written, so a half-blank day must not become one.
  if (n < MIN_FRAME_CELLS) throw new Error(`only ${n} ocean cells (an error page or a blank day)`);
  return { date, nlat, nlon, points: n,
           data: Buffer.from(g.buffer).toString('base64') };
}

// Split across variables. A single shared pool meant `anom` spent all six and
// `sst` got none -- for as many runs as it took, which is how sst ended up with
// an empty index while anom looked healthy.
let budget = MAX_NEW_PER_RUN, lastCall = 0;
async function paced(fn){
  const wait = PACE_MS - (Date.now() - lastCall);
  if (wait > 0) await sleep(wait);
  lastCall = Date.now();
  return fn();
}

// Servers given up on for the rest of this run: barred, or not answering after
// every retry. Later requests skip them instead of waiting it all out again.
const down = new Map();
const noFile = new Set();              // NCEI daily files already found missing

async function ask(server, url){
  if (down.has(server)) throw new Error(down.get(server) + ', skipped');
  try { return await paced(() => get(url)); }
  catch (e){
    // The two ERDDAP names share one blacklist, so one barred means both are.
    if (e.barred) for (const h of ERDDAP) down.set(h.name, 'address barred');
    else if (e.unreachable) down.set(server, 'not answering');
    throw e;
  }
}

async function nceiDay(variable, day, box, suffix){
  // Cell centres sit at -89.875 + 0.25*row and 0.125 + 0.25*col. Rounding up on
  // the half is what ERDDAP does with these bounds, so both return the same cells.
  const row = (lat) => Math.round((lat + 89.875) / 0.25), col = (lon) => Math.round((lon - 0.125) / 0.25);
  const q = `${variable}[0:1:0][0:1:0]`
    + `[${row(box.lat0)}:${STRIDE}:${row(box.lat1)}][${col(box.lon0)}:${STRIDE}:${col(box.lon1)}]`;
  const ymd = day.replace(/-/g, ''), file = `${ymd.slice(0, 6)}/oisst-avhrr-v02r01.${ymd}${suffix}.nc`;
  if (noFile.has(file)) throw fail('http 404', { status: 404 });
  let g;
  try { g = parseNcei(await ask('ncei', `${NCEI}${file}.ascii?${encodeURIComponent(q)}`), variable); }
  catch (e){ if (e.status === 404) noFile.add(file); throw e; }
  if (g.date !== day) throw new Error(`the file for ${day} says it is ${g.date}`);
  return g;
}

// Newest daily file. Yesterday's appears during the afternoon (UTC), so a 404
// only means "step back a day"; so does a day that is posted but still blank.
async function nceiNewest(variable, box, use){
  let why = 'no file';
  for (let back = 1; back <= NCEI_BACK_DAYS; back++){
    const day = iso(new Date(Date.now() - back * 864e5));
    let g;
    try { g = await nceiDay(variable, day, box, '_preliminary'); }
    catch (e){ if (e.status === 404) continue; throw e; }
    try { return use(g); } catch (e){ why = day + ': ' + e.message; }
  }
  throw new Error(`nothing usable in the last ${NCEI_BACK_DAYS} days (${why})`);
}

/* One grid, from the first source that gives a usable one. `date` is 'last' or
 * YYYY-MM-DD. `use` turns { date, rows } into the result and throws if the grid
 * is not good enough, which sends us on to the next source. */
async function readGrid(variable, date, box, use){
  const sel = date === 'last' ? '(last)' : `(${date}T12:00:00Z)`;
  const q = `${variable}[${sel}][(0.0)]`
    + `[(${box.lat0}):${STRIDE}:(${box.lat1})][(${box.lon0}):${STRIDE}:(${box.lon1})]`;
  const erddap = (ds) => ERDDAP.map(host => [`oisst-${ds.name}-${host.name}`, async () =>
    use(parseErddap(await ask(host.name, host.base + ds.id + '.csv0?' + encodeURIComponent(q))))]);
  const [nrt, final] = DATASETS;
  const sources = [
    ['oisst-nrt-ncei', date === 'last' ? () => nceiNewest(variable, box, use)
                                       : async () => use(await nceiDay(variable, date, box, '_preliminary'))],
    ...erddap(nrt),
    // Every near-real-time route first; only then consider the final product.
    ...(date === 'last' ? [] : [['oisst-final-ncei', async () => use(await nceiDay(variable, date, box, ''))]]),
    ...erddap(final),
  ];
  const tried = [];
  for (const [tag, read] of sources){
    try { return { ...await read(), source: tag, tried }; }
    catch (e){ tried.push(tag + ' ' + (e.message || e)); }
  }
  throw new Error(tried.join(' | '));
}

const passedOver = (tried) => tried.length ? ` (passed over: ${tried.join(' | ')})` : '';

async function fetchFrame(variable, date){
  const { tried, ...p } = await readGrid(variable, date,
    { lat0: LAT0, lat1: LAT1, lon0: LON0, lon1: LON1 }, packGrid);
  return { frame: { ...p, variable, scale: 100, fill: FILL,
                    lat0: LAT0, lon0: LON0, step: STEP, ok: true }, tried };
}

/* ------------------------------------------------------- IOD, computed ---
 * BoM answers 403 to Cloudflare Workers AND to GitHub runners -- it blocks
 * datacentre ranges broadly, so relocating the scrape does not help and no
 * header makes a difference. Scraping it from CI is a dead end.
 *
 * So compute the Dipole Mode Index instead, from the same OISST analysis the
 * SST layer already uses (Saji & Yamagata 1999):
 *
 *   DMI = mean SST anomaly over the WEST box  (50-70E, 10S-10N)
 *       - mean SST anomaly over the EAST box  (90-110E, 10S-0)
 *
 * One extra request covers both boxes. This is NOT BoM's published
 * number: BoM uses its own analysis and baseline, so expect small differences
 * in magnitude. The sign and the crossings of +/-0.4 are what matter, and the
 * app labels it as computed so nobody reads it as BoM's figure.
 */
const DMI_W = { latS: -10, latN: 10, lonW: 50, lonE: 70 };
const DMI_E = { latS: -10, latN:  0, lonW: 90, lonE: 110 };

function boxMean(rows, box){
  let sum = 0, n = 0;
  for (const r of rows){
    if (r.lat < box.latS || r.lat > box.latN) continue;
    if (r.lon < box.lonW || r.lon > box.lonE) continue;
    sum += r.v; n++;
  }
  if (!n) throw new Error('no ocean cells in box');
  return { mean: sum / n, cells: n };
}

// The boxes are spanned by one query: 10S-10N, 50-110E.
async function buildDmi(){
  const { tried, ...dmi } = await readGrid('anom', 'last',
    { lat0: -10, lat1: 10, lon0: 50, lon1: 110 }, ({ date, rows }) => {
      if (rows.length < 50) throw new Error('too few cells');
      const w = boxMean(rows, DMI_W), e = boxMean(rows, DMI_E);
      if (w.cells < 20 || e.cells < 20) throw new Error(`too few cells (W ${w.cells}, E ${e.cells})`);
      return {
        ok: true, value: Math.round((w.mean - e.mean) * 100) / 100,
        west: Math.round(w.mean * 100) / 100,
        east: Math.round(e.mean * 100) / 100,
        cells: { west: w.cells, east: e.cells },
        date, computed: true,
        method: 'DMI = mean OISST anomaly 50-70E,10S-10N minus 90-110E,10S-0 (Saji & Yamagata). Computed here, not BoM\u2019s published value.',
      };
    });
  return { dmi, tried };
}

/* --- BoM: removed ---------------------------------------------------------
 * The BoM IOD scrape used to live here. It is gone, not disabled: BoM answers
 * 403 to Cloudflare Workers and to GitHub runners alike, with every User-Agent
 * and navigation-header combination tried on 16 Aug 2026. There is no request
 * from CI they will answer, so keeping a tripwire only produced a permanent
 * amber row that trains you to skim the report. The DMI is computed above.
 * ------------------------------------------------------------------------ */

/* ------------------------------------------------------------------ main */

const iso = (d) => d.toISOString().slice(0, 10);

// Snap a date back to the most recent FRIDAY (UTC).
//
// The weekly grid used to be anchored on whatever `(last)` returned, which
// moves every day as NRT advances. On 16 Aug 2026 newest went from 08-14 to
// 08-15 and the whole 12-date grid shifted by one day: every frame already on
// disk was orphaned, nothing matched, and the index was written with
// "dates":[] -- the app then had a variable it could never load.
//
// A fixed weekday makes the grid stable, so a frame fetched once stays valid
// for the twelve weeks it is wanted. Friday because every frame committed so
// far already falls on one; changing the phase would orphan them all again.
const WEEKDAY = 5;                       // 0=Sun … 5=Fri
function snapWeekly(dateStr){
  const t = Date.parse(dateStr + 'T12:00:00Z');
  const back = (new Date(t).getUTCDay() - WEEKDAY + 7) % 7;
  return iso(new Date(t - back * 864e5));
}

async function writeIfChanged(file, obj){
  const next = JSON.stringify(obj);
  if (existsSync(file)){
    try { if ((await readFile(file, 'utf8')) === next) return false; } catch {}
  }
  await writeFile(file, next);
  return true;
}

const readJson = async (file) => { try { return JSON.parse(await readFile(file, 'utf8')); } catch { return null; } };

async function main(){
  const variables = (process.env.SST_VARS || 'anom,sst').split(',').map(s => s.trim()).filter(Boolean);
  const perVar = Math.max(2, Math.floor(MAX_NEW_PER_RUN / Math.max(1, variables.length)));
  await mkdir(path.join(OUT, 'sst'), { recursive: true });
  const log = [];
  let hardFail = null;

  for (const v of variables){
    // Anchor on the date the SERVER gives us, never on today's date -- the
    // feed runs a day or two behind and guessing asks for frames that do not
    // exist yet.
    budget = perVar;                    // fresh allowance for each variable
    let newest, tried;
    try { ({ frame: newest, tried } = await fetchFrame(v, 'last')); }
    catch (e){
      // Only fatal when there is nothing at all for this variable. Once frames
      // exist, a rate-limited run is a pause, not a breakage -- the app keeps
      // serving what is committed and feed-health watches the age.
      const held = (await readdir(path.join(OUT, 'sst')).catch(() => []))
        .filter(f => f.startsWith(v + '-')).length;
      const msg = `${v}: newest frame failed — ${e.message}`;
      if (held){ log.push(`warn ${msg} (holding ${held} committed frames)`); }
      else { hardFail = msg; log.push('FAIL ' + msg); }
      continue;
    }

    // The servers do not all post a day at the same hour, so a fallback can be
    // behind what is already committed. Never step the app back to an older day.
    const indexFile = path.join(OUT, 'sst', `index-${v}.json`);
    const prev = await readJson(indexFile);
    let top = { date: newest.date, source: newest.source };
    if (prev && prev.newest > newest.date){
      log.push(`note ${v}: ${newest.source} only has ${newest.date}; keeping ${prev.newest} from ${prev.source}`);
      top = { date: prev.newest, source: prev.source };
    }

    // Build the grid off the snapped anchor, not off `newest` itself.
    const anchor = snapWeekly(top.date);
    const base = Date.parse(anchor + 'T12:00:00Z');
    const dates = [];
    for (let i = 0; i < WEEKS; i++) dates.push(iso(new Date(base - i * 7 * 864e5)));
    if (anchor !== top.date){
      log.push(`note ${v}: newest is ${top.date}, grid anchored on ${anchor} (weekly phase)`);
    }

    let wrote = 0, have = 0, deferred = 0;
    for (const d of dates){
      const file = path.join(OUT, 'sst', `${v}-${d}.json`);
      if (existsSync(file)){ have++; continue; }         // never refetch a frame
      if (budget <= 0){ deferred++; continue; }          // finish on the next run
      try {
        // Reuse the `(last)` payload only when it happens to land on the grid.
        const f = d === newest.date ? newest : (await fetchFrame(v, d)).frame;
        await writeFile(file, JSON.stringify(f));
        wrote++; budget--;
      } catch (e){ log.push(`warn ${v} ${d}: ${e.message}`); budget--; }
    }

    const kept = dates.filter(d => existsSync(path.join(OUT, 'sst', `${v}-${d}.json`)));
    // An index with no dates is unusable: the app fetches it, finds nothing and
    // sits on "loading" forever. That is a failure, not a quiet success — and
    // it is checked BEFORE writing, because the workflow commits whatever is on
    // disk even when this run fails, so the previous good index must survive.
    if (!kept.length){
      hardFail = hardFail || `${v}: index would be EMPTY (anchor ${anchor}, budget ${perVar})`;
      log.push(`FAIL ${v}: no frames on the grid — index left as-is`);
      continue;
    }
    await writeIfChanged(indexFile, {
      variable: v, dates: kept, newest: top.date, source: top.source,
      lat0: LAT0, lon0: LON0, step: STEP, nlat: newest.nlat, nlon: newest.nlon,
      scale: 100, fill: FILL, builtAt: new Date().toISOString(),
    });
    log.push(`ok   ${v}: newest ${top.date} via ${top.source}, ${wrote} new, ${have} cached, `
           + `${kept.length} in index${deferred ? `, ${deferred} deferred to the next run` : ''}` + passedOver(tried));
  }

  // Prune frames nobody will ask for again.
  const cutoff = Date.now() - KEEP_DAYS * 864e5;
  for (const f of await readdir(path.join(OUT, 'sst'))){
    const m = f.match(/-(\d{4}-\d{2}-\d{2})\.json$/);
    if (m && Date.parse(m[1]) < cutoff) await unlink(path.join(OUT, 'sst', f));
  }

  try {
    const { dmi, tried } = await buildDmi();
    const file = path.join(OUT, 'dmi.json');
    const prev = await readJson(file);
    if (prev && prev.ok === true && prev.date > dmi.date){
      log.push(`note dmi: ${dmi.source} only has ${dmi.date}; keeping ${prev.value} for ${prev.date}` + passedOver(tried));
    } else {
      const hist = ((prev && prev.history) || []).filter(h => h.date !== dmi.date)
        .concat([{ date: dmi.date, value: dmi.value }])
        .sort((a, b) => a.date < b.date ? -1 : 1).slice(-26);
      await writeIfChanged(file, { ...dmi, history: hist, builtAt: new Date().toISOString() });
      log.push(`ok   dmi: ${dmi.value} (W ${dmi.west} / E ${dmi.east}) ${dmi.date} via ${dmi.source}, ${hist.length} in history` + passedOver(tried));
    }
  } catch (e){
    log.push('warn dmi: ' + (e.message || e));
  }

  console.log(log.join('\n'));
  const { appendFileSync } = await import('node:fs');
  if (process.env.GITHUB_STEP_SUMMARY){
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, '```\n' + log.join('\n') + '\n```\n');
  }
  // Hand the reason to the workflow so the failing step can NAME it. "See the
  // job summary" makes you go and look; the point of an alert is to arrive
  // already knowing.
  if (process.env.GITHUB_OUTPUT){
    appendFileSync(process.env.GITHUB_OUTPUT, 'reason=' + (hardFail || '').replace(/\n/g, ' ') + '\n');
  }
  if (hardFail){ console.error('\nbuild incomplete: ' + hardFail); process.exit(1); }
}

if (import.meta.url === `file://${process.argv[1]}`) await main();

export { main, clock, down, noFile, parseErddap, parseNcei, packGrid, fetchFrame, buildDmi, boxMean, DMI_W, DMI_E };
