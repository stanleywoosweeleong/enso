// NOAA's monthly synopsis, said again in Chinese and Malay by rule.
// Every synopsis below was issued by NOAA (climate prediction center, ENSO discussion).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const from = html.indexOf('var OutlookText = '), to = html.indexOf('\n})();', from) + 6;
const { translate } = new Function(html.slice(from, to) + '\nreturn OutlookText;')();

const ISSUED = {
  "2026-12": "A strong-to-very strong El Niño is likely through January-March 2027 (remaining greater than an 81% chance), before weakening through the Northern Hemisphere spring.",
  "2026-11": "El Niño continues to strengthen, with a strong-to-very strong El Niño likely through January-March 2027 (remaining greater than a 79% chance).",
  "2026-10": "El Niño continues to strengthen, with a strong-to-very strong El Niño likely through January-March 2027 (remaining greater than an 83% chance).",
  "2026-09": "El Niño is strengthening, with a greater than 90% chance of a very strong event during the Northern Hemisphere fall and winter 2026-27.",
  "2026-07": "El Niño continues and will strengthen through the end of the year, with a 97% chance it will persist through early spring 2027.",
  "2026-06": "El Niño conditions are present and expected to strengthen into the Northern Hemisphere winter 2026-27.",
  "2026-05": "El Niño is likely to emerge soon (82% chance in May-July 2026) and continue through Northern Hemisphere winter 2026-27 (96% chance in December 2026-February 2027).",
  "2026-04": "ENSO-neutral conditions are present and are favored through April-June 2026 (80% chance). In May-July 2026, El Niño is likely to emerge (61% chance) and persist through at least the end of 2026.",
  "2026-03": "A transition from La Niña to ENSO-neutral is expected in the next month, with ENSO-neutral favored through May-July 2026 (55% chance). In June-August 2026, El Niño is likely to emerge (62% chance) and persist through at least the end of 2026.",
  "2026-02": "A transition from La Niña to ENSO-neutral is expected in February-April 2026 (60% chance), with ENSO-neutral likely persisting through the Northern Hemisphere summer (56% chance in June-August 2026).",
  "2026-01": "La Niña persists, followed by a 75% chance of a transition to ENSO-neutral during January-March 2026. ENSO-neutral is likely through at least Northern Hemisphere late spring 2026.",
  "2025-10": "La Niña conditions are present and favored to persist through December 2025 - February 2026, with a transition to ENSO-neutral likely in January-March 2026 (55% chance).",
  "2025-09": "A transition from ENSO-neutral to La Niña is likely in the next couple of months, with a 71% chance of La Niña during October - December 2025. Thereafter, La Niña is favored but chances decrease to 54% in December 2025 - February 2026.",
  "2025-08": "ENSO-neutral is most likely through the late Northern Hemisphere summer 2025 (56% chance in August-October). Thereafter, a brief period of La Niña conditions is favored in the fall and early winter 2025-26 before reverting to ENSO-neutral.",
  "2025-06": "ENSO-Neutral is likely in the Northern Hemisphere summer 2025 (82% chance in June-August) and may continue into winter 2025-26, though confidence is lower (48% chance of Neutral and 41% chance of La Niña in November-January).",
  "2025-05": "ENSO-neutral is favored through the Northern Hemisphere summer 2025 (74% chance during June-August), with chances exceeding 50% through August-October 2025.",
  "2025-01": "La Niña conditions are present and are expected to persist through February-April 2025 (59% chance), with a transition to ENSO-neutral likely during March-May 2025 (60% chance).",
  "2024-12": "La Niña conditions are most likely to emerge in November 2024 - January 2025 (59% chance), with a transition to ENSO-neutral most likely by March-May 2025 (61% chance).",
  "2024-07": "ENSO-neutral is expected to continue for the next several months, with La Niña favored to emerge during August-October (70% chance) and persist into the Northern Hemisphere winter 2024-25 (79% chance during November-January).",
  "2024-06": "ENSO-neutral conditions are present. La Niña is favored to develop during July-September (65% chance) and persist into the Northern Hemisphere winter 2024-25 (85% chance during November-January).",
  "2024-05": "A transition from El Niño to ENSO-neutral is likely in the next month. La Niña may develop in June-August (49% chance) or July-September (69% chance).",
  "2024-01": "El Niño is expected to continue for the next several seasons, with ENSO-neutral favored during April-June 2024 (73% chance).",
  "2023-11": "El Niño is anticipated to continue through the Northern Hemisphere spring (with a 62% chance during April-June 2024).",
  "2023-02": "ENSO-neutral conditions are expected to begin within the next couple of months, and persist through the Northern Hemisphere spring and early summer.",
  "2022-12": "La Niña is expected to continue into the winter, with equal chances of La Niña and ENSO-neutral during January-March 2023. In February-April 2023, there is a 71% chance of ENSO-neutral.",
  "2022-11": "There is a 76% chance of La Niña during the Northern Hemisphere winter (December-February) 2022-23, with a transition to ENSO-neutral favored in February-April 2023 (57% chance).",
  "2022-09": "La Niña is favored to continue through Northern Hemisphere winter 2022-23, with a 91% chance in September-November, decreasing to a 54% chance in January-March 2023.",
  "2011-08": "ENSO-neutral is expected to continue into the Northern Hemisphere fall 2011, with ENSO-neutral or La Niña equally likely thereafter."
};
// Phrases it has not been taught: these two stay in English.
const ENGLISH = ['2025-08', '2025-06'];
const now = ISSUED['2026-12'];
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
    const pct = (s) => sorted(s.match(/\d+%/g) || []), yrs = (s) => sorted(new Set(s.match(/\b\d{4}|\d{4}(?=年)/g) || []));
    for (const out of [zh, ms]) { assert.equal(pct(out), pct(en), when); assert.equal(yrs(out), yrs(en), when); }
  }
});

test('a winter across two years is one winter', () => {
  for (const [when, en] of Object.entries(ISSUED)) {
    if (!/winter 20\d\d-\d\d/.test(en) || ENGLISH.includes(when)) continue;
    const zh = translate(en, 'zh');
    assert.match(zh, /20\d\d年北半球(秋季和)?冬季/, when); assert.doesNotMatch(zh, /年至\d\d年/);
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
