// NOAA's monthly synopsis, said again in Chinese and Malay by rule.
// Every synopsis below was issued by NOAA (climate prediction center, ENSO discussion).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const from = html.indexOf('var OutlookText = '), to = html.indexOf('\n})();', from) + 6;
const { translate } = new Function(html.slice(from, to) + '\nreturn OutlookText;')();

// All 72 issues of 2021 to 2026, read from NOAA's own archive by tools/build-outlook.mjs.
const ISSUED = Object.fromEntries(JSON.parse(readFileSync(new URL('./fixtures/noaa-synopses.json', import.meta.url), 'utf8')).map((x) => [x.id, x.synopsis]));
// Phrases it has not been taught: these stay in English, whole.
const ENGLISH = ['may2022', 'jun2022', 'jul2022', 'aug2022'];
const now = ISSUED['dec2026'];
const both = (s) => [translate(s, 'zh'), translate(s, 'ms')];
const refuse = (s) => assert.deepEqual(both(s), [null, null], s);

test('this month, word for word', () => {
  assert.equal(translate(now, 'zh'), '强至极强的厄尔尼诺较可能持续到2027年1月至3月（几率一直高于81%），之后在北半球春季期间减弱。');
  assert.equal(translate(now, 'ms'), 'El Niño kuat hingga sangat kuat berkemungkinan berterusan hingga Januari–Mac 2027 (kebarangkalian kekal melebihi 81%), sebelum melemah sepanjang musim bunga Hemisfera Utara.');
});

test('past issues: translated whole, or left whole in English', () => {
  for (const [when, en] of Object.entries(ISSUED)) {
    if (ENGLISH.includes(when)) { refuse(en); continue; }
    const [zh, ms] = both(en); assert.ok(zh && ms, when);
    assert.ok(!/[a-z]/.test(zh), when + ' has leftover English: ' + zh);
    assert.ok(!/\b(the|of|and|chance|likely|winter|spring|summer|fall|through|favored)\b/i.test(ms), when + ': ' + ms);
  }
});

test('no percentage, month or year that NOAA did not give, and none lost', () => {
  const EN = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  const MS = ['Januari','Februari','Mac','April','Mei','Jun','Julai','Ogos','September','Oktober','November','Disember'];
  const sorted = (a) => [...a].map(String).sort().join();
  for (const [when, en] of Object.entries(ISSUED)) {
    if (ENGLISH.includes(when)) continue;
    const [zh, ms] = both(en);
    const months = [...en.matchAll(new RegExp('\\b(' + EN.join('|') + ')\\b', 'g'))].map((m) => EN.indexOf(m[1]) + 1);
    assert.equal(sorted([...zh.matchAll(/(\d+)月/g)].map((m) => +m[1])), sorted(months), when);
    assert.equal(sorted([...ms.matchAll(new RegExp('(?<!\\p{L})(' + MS.join('|') + ')(?!\\p{L})', 'gu'))].map((m) => MS.indexOf(m[1]) + 1)), sorted(months), when);
    const pct = (s) => sorted(s.match(/(?:\d+-)?\d+%/g) || []), yrs = (s) => sorted(new Set(s.match(/\b\d{4}|\d{4}(?=年)/g) || [])), signs = (s) => [(s.match(/~|约|kira-kira \d/g) || []).length, (s.match(/greater than|exceeding|高于|melebihi/g) || []).length];
    for (const out of [zh, ms]) { assert.equal(pct(out), pct(en), when); assert.equal(yrs(out), yrs(en), when); assert.deepEqual(signs(out), signs(en), when + ' about or above'); }
  }
});

test('two sentences: both, in order, or neither', () => {
  assert.equal(translate(ISSUED.apr2026, 'zh'), '目前处于 ENSO 中性状态，并较可能持续到2026年4月至6月（几率为80%）。2026年5月至7月，厄尔尼诺较可能出现（几率为61%），并至少持续到2026年底。');
  const two = Object.entries(ISSUED).filter(([, en]) => /\. [A-Z]/.test(en)); assert.equal(two.length, 10);
  for (const [when, en] of two) for (const lang of ['zh', 'ms']){
    const parts = en.split(/(?<=\.) (?=[A-Z])/), whole = translate(en, lang);
    assert.equal(whole, parts.map((s) => translate(s, lang)).join(lang === 'zh' ? '' : ' '), when);
    refuse(parts[0] + ' Rainfall may surprise us.');
  }
});

test('a winter across two years is one winter', () => {
  for (const [when, en] of Object.entries(ISSUED)) {
    if (!/20\d\d-\d\d/.test(en) || ENGLISH.includes(when)) continue;
    const zh = translate(en, 'zh');
    assert.match(zh, /20\d\d年(北半球)?(秋季和)?[冬初]/, when); assert.doesNotMatch(zh, /年至\d\d年/);
  }
});

test('anything it does not fully know stays in English', () => {
  for (const [a, b] of [
    ['is likely', 'is not likely'], ['is likely', 'is unlikely'], ['is likely', 'is no longer likely'],
    ['greater than an', 'less than an'], ['greater than an', 'near an'], ['81% chance', '81% probability'], ['81%', '181%'],
    ['very strong', 'historically strong'], ['January-March 2027', 'November-January 2027'], ['January-March 2027', 'December 2026-February 2026'],
    ['before weakening', 'before possibly weakening'], ['spring.', 'spring, though confidence is low.'], ['El Niño', 'El Niño Modoki'],
    ['Northern Hemisphere', 'Southern Hemisphere'], ['spring.', 'spring. Impacts vary.'],
  ]) { assert.ok(now.includes(a), a); refuse(now.replace(a, b)); }
  refuse(''); refuse(null); assert.equal(translate(now, 'en'), null);
});

test('the same words in another dress read the same', () => {
  const [zh, ms] = both(now);
  for (const s of [now.replace(/ñ/g, 'n'), now.replace(/ñ/g, 'n\u0303'), now.replace(/-/g, '\u2013'), now.replace(/ /g, '\u00a0 '), now.replace(/\.$/, '')])
    assert.deepEqual(both(s), [zh, ms]);
});

test('other numbers in this month\'s sentence come through', () => {
  const s = now.replace('81%', '64%').replace('January-March 2027', 'March-May 2027').replace('strong-to-very strong', 'moderate-to-strong');
  assert.equal(translate(s, 'zh'), '中等至强的厄尔尼诺较可能持续到2027年3月至5月（几率一直高于64%），之后在北半球春季期间减弱。');
});
