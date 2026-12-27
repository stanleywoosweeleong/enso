import { read } from './tools/build-outlook.mjs';
const UA = 'Mozilla/5.0 (compatible; ENSO-Monitor-builder/1.0; +https://github.com/stanleywoosweeleong)';
const M = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const out = [];
for (const y of [2026, 2025, 2024, 2023, 2022, 2021]) for (const m of M){
  const id = m + y, base = 'https://www.cpc.ncep.noaa.gov/products/analysis_monitoring/enso_disc_' + id + '/';
  try {
    let r = await fetch(base, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(45000) }), t = await r.text();
    if (r.ok && !/Synopsis/.test(t)) { r = await fetch(base + 'ensodisc.shtml', { headers: { 'User-Agent': UA } }); t = await r.text(); }
    if (!r.ok) throw new Error('http ' + r.status);
    try { const o = read(t, Date.now()); out.push([id, o.issued, o.next, o.status, o.synopsis].join('|')); }
    catch (e){ const s = t.search(/Synopsis/i); out.push(id + '|ERR ' + e.message + '|' + t.slice(s - 200, s + 700).replace(/\s+/g, ' ')); }
  } catch (e){ out.push(id + '|FETCH ' + e.message); }
  await new Promise((r) => setTimeout(r, 300));
}
for (let i = 0; i < out.length; i += 9) console.log('::notice::' + out.slice(i, i + 9).join('%0A'));
