#!/usr/bin/env node
/**
 * NOAA outlook builder: runs on the GitHub runner, see outlook-data.yml
 * =====================================================================
 * Saves NOAA's monthly ENSO discussion to data/outlook.json: the alert status,
 * the WHOLE synopsis in NOAA's own English, the issue date and the next one.
 * (The Worker's ?feed=outlook stops at the first full stop, so it loses the
 * second sentence that some months have.) The translation lives only in the
 * app, see OutlookText in index.html.
 *
 * If a fetch fails, or the page does not look as expected, nothing is written:
 * the last good file stays, with its real dates, and the run fails loudly. An
 * older issue never replaces a newer one.
 */
import { writeFile, readFile, rename } from 'node:fs/promises';

const UA = 'Mozilla/5.0 (compatible; ENSO-Monitor-builder/1.0; +https://github.com/stanleywoosweeleong)';
export const URL_ = 'https://www.cpc.ncep.noaa.gov/products/analysis_monitoring/enso_advisory/ensodisc.shtml';
const FILE = 'data/outlook.json';
const PAUSES = [15000, 60000, 120000];
const HOUR = 36e5, DAY = 864e5;
export const clock = { sleep: (ms) => new Promise(r => setTimeout(r, ms)), now: () => Date.now() };

const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DATE = `(\\d{1,2})\\s+(${MON.join('|')})\\s+(\\d{4})`;
export function dateTs(s){
  const m = new RegExp('^' + DATE + '$').exec(s || '');
  return m ? Date.UTC(+m[3], MON.indexOf(m[2]), +m[1]) : NaN;
}

const NAMED = { nbsp: ' ', amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', ntilde: 'ñ', Ntilde: 'Ñ', deg: '°', minus: '-', ndash: '-', mdash: '-', rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', percnt: '%' };
// Tags out, entities in. An entity it does not know is an error, not a gap in the text.
export function plain(html){
  return html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, '')
    .replace(/&(?:#(\d+)|#x([\da-f]+)|([a-z]+));/gi, (m, d, x, name) => {
      if (d || x) return String.fromCodePoint(d ? +d : parseInt(x, 16));
      if (!(name in NAMED)) throw new Error('unknown character ' + m);
      return NAMED[name];
    })
    .replace(/[\s\u00a0]+/g, ' ').replace(/ ([.,;)])/g, '$1').trim();
}

// Reads the page. Throws on anything the app should not be given.
export function read(html, now){
  const top = html.search(/issued\s+by/i), st = html.search(/ENSO\s+Alert\s+System\s+Status:/i), syn = html.search(/Synopsis\s*:/i);
  if (top < 0 || st < top || syn < st) throw new Error('not the page expected');
  const d = new RegExp(DATE).exec(plain(html.slice(top, st)));
  if (!d) throw new Error('no issue date');
  const issued = d.slice(1).join(' '), at = dateTs(issued);
  if (at > now + DAY) throw new Error('issue date in the future: ' + issued);

  const status = plain(html.slice(st, syn).replace(/^[^:]*:/, ''));
  if (status.length > 80 || !/\b(Not Active|Watch|Advisory)\b/i.test(status)) throw new Error(`unexpected status "${status.slice(0, 90)}"`);

  // The synopsis is one paragraph: everything up to where the paragraph closes,
  // or the next one opens. Never cut at a full stop.
  const rest = html.slice(syn).replace(/^[^:]*:/, ''), end = rest.search(/<\/p\s*>|<p[\s>]/i);
  if (end < 0) throw new Error('the synopsis has no end');
  const synopsis = plain(rest.slice(0, end));
  if (synopsis.length < 40 || synopsis.length > 900 || !/^[A-Z]/.test(synopsis) || !/[.!]$/.test(synopsis)
      || !/El Niño|La Niña|ENSO/i.test(synopsis) || /[<>{}\ufffd]|\[Fig/i.test(synopsis))
    throw new Error(`the synopsis looks wrong: "${synopsis.slice(0, 120)}"`);

  const n = new RegExp('scheduled\\s+for\\s+' + DATE).exec(plain(html.slice(syn).replace(/&(?!nbsp;)[a-z]+;/gi, ' ')));
  let next = n ? n.slice(1).join(' ') : null;
  if (next && !(dateTs(next) > at)) next = null;
  return { ok: true, source: 'NOAA CPC', url: URL_, fetchedAt: new Date(now).toISOString(), issued, next, status, synopsis };
}

// NOAA publishes at 9 a.m. in Washington: 13:00 UTC in summer, 14:00 in winter.
export function due(had, now){
  if (!had || !(Date.parse(had.fetchedAt) > 0)) return 'no file yet';
  if (now - Date.parse(had.fetchedAt) >= 20 * HOUR) return 'daily check';
  return now >= dateTs(had.next) + 13 * HOUR ? 'a new issue is due' : null;
}

async function ask(){
  const r = await fetch(URL_, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(45000) });
  if (!r.ok) throw new Error('http ' + r.status);
  return r.text();
}

export async function main(force = false){
  const had = await readFile(FILE, 'utf8').then(JSON.parse).catch(() => null);
  const why = force ? 'asked to' : due(had, clock.now());
  if (!why) return console.log(`nothing due: issue of ${had.issued} is saved, next on ${had.next}`);
  for (let i = 0; ; i++){
    try {
      const at = clock.now(), out = read(await ask(), at);
      if (had && dateTs(out.issued) < dateTs(had.issued)) throw new Error(`NOAA answered with the older issue of ${out.issued}`);
      const same = had && ['issued', 'next', 'status', 'synopsis'].every(k => had[k] === out[k]);
      // While a new issue is awaited it is asked for hourly; no need to save the same text each time.
      if (same && at - Date.parse(had.fetchedAt) < 20 * HOUR) return console.log(`${why}: still the issue of ${out.issued}`);
      await writeFile(FILE + '.tmp', JSON.stringify(out, null, 1) + '\n');
      await rename(FILE + '.tmp', FILE);       // never leave half a file
      return console.log(`${why}: saved the issue of ${out.issued}, next ${out.next}: ${out.synopsis}`);
    } catch (e){
      console.log(`try ${i + 1}: ${e.message}`);
      if (i >= PAUSES.length) throw new Error('outlook not updated; the last good file is kept. ' + e.message);
      await clock.sleep(PAUSES[i]);
    }
  }
}

if (import.meta.url === `file://${process.argv[1]}`)
  await main(process.argv.includes('--now')).catch(e => { console.log('::error::build-outlook: ' + e.message); process.exitCode = 1; });
