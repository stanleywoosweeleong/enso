const UA = 'Mozilla/5.0 (compatible; ENSO-Monitor-builder/1.0; +https://github.com/stanleywoosweeleong)';
for (let i = 0; i < 2; i++){
  try {
    const r = await fetch('https://www.cpc.ncep.noaa.gov/products/analysis_monitoring/enso_advisory/ensodisc.shtml', { headers: { 'User-Agent': UA, 'Accept': 'text/html' }, signal: AbortSignal.timeout(45000) });
    const buf = await r.arrayBuffer(), t = new TextDecoder('utf-8').decode(buf), a = t.search(/issued/i), s = t.search(/Synopsis/i), n = t.search(/is\s+scheduled\s+for/i);
    console.log('::notice::' + JSON.stringify({ status: r.status, type: r.headers.get('content-type'), modified: r.headers.get('last-modified'), len: t.length, bad: (t.match(/\ufffd/g) || []).length }));
    if (process.argv[2] !== 'x' && i === 0) { console.log('::notice::TOP ' + JSON.stringify(t.slice(Math.max(0, a - 900), s + 1500))); console.log('::notice::END ' + JSON.stringify(t.slice(n - 400, n + 500))); }
  } catch (e){ console.log('::error::' + e.message + ' ' + (e.cause?.code || '')); process.exitCode = 1; }
}
