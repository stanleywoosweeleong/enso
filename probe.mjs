const UA = 'Mozilla/5.0 (compatible; ENSO-Monitor-builder/1.0; +https://github.com/stanleywoosweeleong)';
const get = (u) => fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(45000) });
const base = 'https://www.cpc.ncep.noaa.gov/products/expert_assessment/ENSO_DD_archive.php';
const r = await get(base), t = await r.text();
const links = [...new Set([...t.matchAll(/href=["']([^"']+)["']/gi)].map((m) => m[1]))].filter((x) => /enso.?disc|ensodisc/i.test(x));
console.log('::notice::' + r.status + ' ' + links.length + ' ' + JSON.stringify(links.slice(0, 80)));
