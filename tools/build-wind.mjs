#!/usr/bin/env node
/**
 * Monsoon wind builder: runs on the GitHub runner every six hours
 * ===============================================================
 * Saves the hourly 925-hPa winds that the app needs to data/wind.json, so a
 * phone reads one small file from the app's own site instead of asking
 * Open-Meteo each time.
 *
 * The file holds the WINDS, not the surge index. The index, its threshold and
 * its three-day rule live only in index.html (computeMonsoon), so there is no
 * second copy of the method here to drift apart from it.
 *
 * If a fetch fails, or the reply is incomplete or old, nothing is written: the
 * last good file stays, with the time it was really fetched. The run then fails
 * loudly. This job is separate from build-data, so it cannot hold up the ocean
 * map or the IOD.
 *
 * Open-Meteo's free service is for non-commercial use, under 10,000 calls a day
 * (https://open-meteo.com/en/terms). This makes 4 runs a day. CC BY 4.0.
 */
import { writeFile, readFile, rename } from 'node:fs/promises';

const UA = 'Mozilla/5.0 (compatible; ENSO-Monitor-builder/1.0; +https://github.com/stanleywoosweeleong)';
// The same points as windPoints() in index.html, in the same order. The app
// refuses a file with other points, and test/build-wind.test.mjs compares them.
export const POINTS = [[15, 110], [15, 112.5], [15, 115], [15, 117.5], [3.8, 102.4]];
export const URL_ = 'https://api.open-meteo.com/v1/forecast'
  + '?latitude=' + POINTS.map(p => p[0]).join(',')
  + '&longitude=' + POINTS.map(p => p[1]).join(',')
  + '&hourly=wind_speed_925hPa,wind_direction_925hPa'
  + '&wind_speed_unit=ms&timezone=UTC&past_days=7&forecast_days=1';
const FILE = 'data/wind.json';
const DAYS = 8, MIN_HOURS = 20;      // a day counts as complete with this many of its 24 hours
const PAUSES = [15000, 60000, 120000];
export const clock = { sleep: (ms) => new Promise(r => setTimeout(r, ms)), now: () => Date.now() };

// Checks the reply and packs it. Throws on anything the app should not be given.
export function pack(reply, now){
  if (!Array.isArray(reply) || reply.length !== POINTS.length) throw new Error(`expected ${POINTS.length} points, got ${reply?.length ?? typeof reply}`);
  const time = reply[0].hourly?.time;
  if (!Array.isArray(time) || time.length !== DAYS * 24) throw new Error(`expected ${DAYS * 24} hours, got ${time?.length}`);
  if (!time.every(x => /^\d{4}-\d\d-\d\dT\d\d:00$/.test(x))) throw new Error('unexpected time format');
  const today = new Date(now).toISOString().slice(0, 10), last = time[time.length - 1].slice(0, 10);
  if (last !== today) throw new Error(`newest day is ${last}, expected ${today}`);
  const points = reply.map((p, i) => {
    const h = p.hourly || {}, speed = h.wind_speed_925hPa, dir = h.wind_direction_925hPa;
    const u = p.hourly_units?.wind_speed_925hPa;
    if (u !== 'm/s') throw new Error(`wind speed in "${u}", expected m/s`);
    if (String(h.time) !== String(time)) throw new Error(`point ${i + 1} covers other hours`);
    if (speed?.length !== time.length || dir?.length !== time.length) throw new Error(`point ${i + 1} is short`);
    const ok = (v, max) => v === null || (typeof v === 'number' && v >= 0 && v <= max);
    if (!speed.every(v => ok(v, 120)) || !dir.every(v => ok(v, 360))) throw new Error(`point ${i + 1} has an impossible value`);
    // A surge is judged on three days in a row, so the newest three must be complete.
    for (let d = DAYS - 3; d < DAYS; d++){
      const n = speed.slice(d * 24, d * 24 + 24).filter((v, k) => v !== null && dir[d * 24 + k] !== null).length;
      if (n < MIN_HOURS) throw new Error(`point ${i + 1} has only ${n} hours on ${time[d * 24].slice(0, 10)}`);
    }
    return { lat: POINTS[i][0], lon: POINTS[i][1], speed, dir };
  });
  return { source: 'Open-Meteo.com, 925 hPa winds (CC BY 4.0)', fetchedAt: new Date(now).toISOString(), time, points };
}

async function ask(){
  const r = await fetch(URL_, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(60000) });
  if (!r.ok) throw new Error('http ' + r.status + ' ' + (await r.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 160));
  return r.json();
}

export async function main(){
  for (let i = 0; ; i++){
    try {
      const at = clock.now(), out = pack(await ask(), at);
      const had = await readFile(FILE, 'utf8').then(JSON.parse).catch(() => null);
      if (had && Date.parse(had.fetchedAt) > at) throw new Error('the saved file is newer');
      await writeFile(FILE + '.tmp', JSON.stringify(out));
      await rename(FILE + '.tmp', FILE);       // never leave half a file
      console.log(`saved ${out.time[0]} to ${out.time[out.time.length - 1]}, fetched ${out.fetchedAt}`);
      return;
    } catch (e){
      console.log(`try ${i + 1}: ${e.message}`);
      if (i >= PAUSES.length) throw new Error('wind data not updated; the last good file is kept. ' + e.message);
      await clock.sleep(PAUSES[i]);
    }
  }
}

if (import.meta.url === `file://${process.argv[1]}`)
  await main().catch(e => { console.log('::error::build-wind: ' + e.message); process.exitCode = 1; });
