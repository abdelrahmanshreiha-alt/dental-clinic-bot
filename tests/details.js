// node tests/details.js: every detail is checked as soon as it is given, "now" means today, one question per reply, no repeated variation.
// The real nodes, chained: Check confirmation -> Build Gemini request -> Validate Gemini JSON -> Offer slots -> Write reply. No n8n, database or Gemini: the test gives their answers.
const FILE = __dirname + '/../workflows/clinic-main.json', wf = JSON.parse(require('fs').readFileSync(FILE)), code = (n) => wf.nodes.find((x) => x.name === n).parameters.jsCode, { is, TEXTS } = require('./match.js')(FILE);
const H = 'Dr. Demo Haddad', K = 'Dr. Demo Khoury', HA = 'د. حداد', KA = 'د. خوري', TUE = '2026-12-29', WED = '2026-12-30', SUN = '2027-01-03', MON = '2027-01-04', PAST = '2026-12-01', any = /[^]+?/;
const starts = Array.from({ length: 16 }, (_, i) => `${String(9 + (i >> 1)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`), hours = [1, 2, 3, 4, 5, 6].map((dow) => ({ dow, open: '09:00', close: '17:00', starts }));
const node = (name, nodes, input) => new Function('$', '$input', '$runIndex', code(name))((n) => { const f = () => ({ json: nodes[n] }); return { first: f, last: f }; }, { first: () => ({ json: input }) }, 0)[0].json;
const slot = (doctor, date, time) => ({ doctor, date, time, start: `${date}T${time}:00+02:00` });
// g: Gemini's answer [intent, date, time, doctor, day_text]. o: { pending, lang, now, full, last_texts }. full: every appointment of the asked day is taken.
const turn = (text, g, o = {}) => {
  const now = o.now ?? '19:49', nodes = { Normalize: { channel: 'chat', from: 'u', type: 'text', text } };
  const db = { pending: o.pending ? { stage: 'collecting', action: 'book', doctor: null, wanted_date: null, wanted_time: null, next_date: null, offered: false, expired: false, lang: 'ar', ...o.pending } : null, lang: o.lang ?? null, last_texts: o.last_texts, hours, doctors: [H, K], today: TUE, weekday: 'Tuesday', now_time: now };
  let r = nodes['Check confirmation'] = node('Check confirmation', nodes, db); const llm = r.route === 'llm';
  if (llm) { r = nodes['Build Gemini request'] = node('Build Gemini request', nodes, r);
    r = nodes['Validate Gemini JSON'] = node('Validate Gemini JSON', nodes, { steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify({ intent: g[0], date: g[1] ?? null, time: g[2] ?? null, doctor: g[3] ?? null, day_text: g[4] ?? null }) }] }] }); }
  if (r.next === 'slots' || r.route === 'slots') { const d = r.from_date, open = d !== SUN, left = open && (d !== TUE || now < '16:30');
    const list = left && !o.full ? starts.filter((t) => d !== TUE || t > now).flatMap((t) => [H, K].filter((x) => !r.want.doctor || x === r.want.doctor).map((x) => slot(x, d, t))) : [];
    r = node('Offer slots', nodes, { slots: list, day_open: open, day_left: left, next_day: list.length ? null : d === TUE ? WED : MON }); }
  const w = node('Write reply', nodes, r); return { r: w.reply, save: w.save ?? null, op: w.op, lang: w.lang, llm, keys: w.say.map((s) => s.key), variants: w.variants };
};
let n = 0, bad = 0; const ok = (name, pass, got) => { n++; if (!pass) { bad++; console.log('FAIL', name, '| got:', JSON.stringify(got)); } };
const test = (name, f) => { try { f(); } catch (e) { ok(name, false, e.message); } };
const questions = (s) => (s.match(/[?؟]/g) ?? []).length;
const three = `أي يوم، أي ساعة، ومع مين: ${HA} أو ${KA}`, NEXT = 'الأربعاء 30/12', F = { first: '09:00', last: '16:30' };

// 1. The owner's test chat, session f7c16, in order, with the answers Gemini gave
test('f7c16', () => { let t, p = { doctor: null };
  t = turn('bde ehjouz hl2', ['book'], { lang: 'ar' }); ok('f7c16 "hl2": today is over, offers Wednesday', is(t.r, 'ar', 'today_over', { next: NEXT }) && t.save.next_date === WED && !t.save.wanted_date, t);
  t = turn('b3ed shoy m3 khoury', ['book', null, null, 'khoury'], { lang: 'ar', pending: p }); ok('f7c16 "b3ed shoy": the same, keeps the doctor', is(t.r, 'ar', 'today_over', { next: NEXT }) && t.save.doctor === K, t);
  p = { doctor: K };
  t = turn('aya sa3a btskru?', ['hours'], { lang: 'ar', pending: p }); ok('f7c16 hours: one paragraph, one question', is(t.r, 'ar', 'hours_open', {}, ' ', 'back_to_booking', { for: ` مع ${KA}`, missing: 'أي يوم وأي ساعة' }) && questions(t.r) === 1 && !t.r.includes('\n'), t);
  t = turn('bde sa3a 18 fyye?', ['book', null, '18:00'], { lang: 'ar', pending: p }); ok('f7c16 18:00 is refused at once and not saved', is(t.r, 'ar', 'time_outside', { time: '18:00', ...F, missing: 'أي يوم وأي ساعة' }) && t.save.wanted_time === null && t.save.doctor === K, t);
  t = turn('bde lahad', ['book', SUN, null, null, 'lahad'], { lang: 'ar', pending: p }); ok('f7c16 Sunday: closed, offers Monday', is(t.r, 'ar', 'closed_day', { iso: SUN, next: 'الاثنين 04/01' }) && t.save.next_date === MON && t.save.wanted_date === null, t);
  t = turn('eh', null, { lang: 'ar', pending: { doctor: K, next_date: MON } }); ok('yes to Monday: shows its free times, without Gemini', !t.llm && is(t.r, 'ar', 'free_times', { iso: MON, times: any }) && t.save.wanted_date === MON && t.save.stage === 'collecting', t);
  t = turn('tnann sa3a 11 beje', ['book', MON, '11:00', null, 'tnann'], { lang: 'ar', pending: p }); ok('f7c16 "tnann sa3a 11": confirmation', is(t.r, 'ar', 'confirm_book', { doctor: KA, iso: MON, time: '11:00' }) && t.save.stage === 'confirm', t); });

// 2. "now" means today: every spelling, before, during and after opening hours
for (const m of ['hl2', 'hala2', 'halla2', 'Halla2!', 'hal2', 'هلق', 'هلّق', 'هلأ', 'هلقيت', 'b3ed shoy', 'b3d shway', 'ba3ed shwe', 'ba3d shwayy', 'b3ed chwy', 'بعد شوي', 'بعد شوية'])
  for (const [text, g] of [['bde ehjouz ' + m, ['book']], ['bde ehjouz ' + m, ['book', TUE, null, null, m]], ['bde ehjouz ' + m, ['book', WED, null, null, m]]]) test(m, () => {
    let t = turn(text, g, { now: '19:49' }); ok(`${text}, evening, Gemini ${g[1]}`, is(t.r, 'ar', 'today_over', { next: NEXT }), t);
    t = turn(text, g, { now: '08:10' }); ok(`${text}, before opening`, is(t.r, 'ar', 'free_times', { iso: TUE, times: any }, ' ', 'and_doctor') && t.r.includes('09:00'), t);
    t = turn(text, g, { now: '14:10' }); ok(`${text}, afternoon: only what is left`, is(t.r, 'ar', 'free_times', { iso: TUE, times: any }, ' ', 'and_doctor') && t.r.includes('14:30') && !t.r.includes('14:00'), t); });
test('now, more', () => { let t;
  t = turn('book me right now', ['book'], { now: '14:10' }); ok('English "right now"', is(t.r, 'en', 'free_times', { iso: TUE, times: any }, ' ', 'and_doctor'), t);
  t = turn('hl2', ['unclear'], { lang: 'ar', pending: { doctor: K }, now: '14:10' }); ok('"hl2" alone completes an open booking', is(t.r, 'ar', 'free_times', { iso: TUE, times: any }), t);
  t = turn('hl2 bde ehjouz la bokra', ['book', WED, null, null, 'bokra'], {}); ok('a named day wins over "hl2"', is(t.r, 'ar', 'free_times', { iso: WED, times: any }, ' ', 'and_doctor'), t);
  t = turn('hl2 bde ehjouz la bokra', ['book', WED, null, null, 'nothing'], {}); ok('a day without proof is asked for, not replaced by today', is(t.r, 'ar', 'missing', { missing: three }), t);
  for (const m of ['mish hl2', 'مش هلق']) { t = turn('bde maw3ad bas ' + m, ['book'], {}); ok(`"${m}" is not today`, is(t.r, 'ar', 'missing', { missing: three }), t); }
  for (const m of ['ya hala', 'يا هلا', 'ahla w sahla']) { t = turn(m, ['greeting'], { lang: 'ar' }); ok(`"${m}" is a greeting`, is(t.r, 'ar', 'greeting'), t); }
  t = turn('thanks for now', ['thanks', TUE, null, null, 'now'], {}); ok('"thanks for now" is thanks', is(t.r, 'en', 'thanks'), t);
  t = turn('b3ed shi', ['unclear'], { lang: 'ar' }); ok('"b3ed shi" is not "b3ed shoy"', is(t.r, 'ar', 'unclear'), t); });

// 3. Times: refused as soon as they are given, never saved
for (const [m, time] of [['bde sa3a 18', '18:00'], ['sa3a 17:00', '17:00'], ['الساعة 20', '20:00'], ['bde sa3a 8 am', '08:00']]) test(m, () => {
  const t = turn(m, ['book', null, time], { lang: 'ar' }); ok(`${m}: outside hours`, is(t.r, 'ar', 'time_outside', { time, ...F, missing: three }) && t.save.wanted_time === null, t);
  const d = turn('bokra ' + m, ['book', WED, time, null, 'bokra'], { lang: 'ar' }); ok(`${m}, with a good day: the day is kept`, is(d.r, 'ar', 'time_outside', { time, ...F, missing: `أي ساعة ومع مين: ${HA} أو ${KA}` }) && d.save.wanted_date === WED && d.save.wanted_time === null, d); });
for (const time of ['09:00', '11:00', '16:30']) test(time, () => { const t = turn(`sa3a ${time}`, ['book', null, time], { lang: 'ar' }); ok(`${time} is accepted and repeated`, is(t.r, 'ar', 'got_it', { known: `الساعة ${time}`, missing: `أي يوم ومع مين: ${HA} أو ${KA}` }) && t.save.wanted_time === time, t); });
test('between', () => { let t;
  for (const [time, near] of [['10:15', '10:00 or 10:30'], ['16:45', '16:30']]) { t = turn(`at ${time} please`, ['book', null, time]); ok(`${time}: the closest times`, is(t.r, 'en', 'time_between', { time, near, missing: `which day, what time, and which doctor: ${H} or ${K}` }) && t.save.wanted_time === null, t); }
  t = turn('bokra 10:15', ['book', WED, '10:15', null, 'bokra'], { pending: { doctor: K } }); ok('10:15 with a day: the free times of that day', is(t.r, 'ar', 'not_available', { iso: WED, time: '10:15', times: any }), t);
  t = turn('free at 18?', ['availability', null, '18:00'], {}); ok('also when only asking', is(t.r, 'en', 'time_outside', { time: '18:00', ...F, missing: `which day, what time, and which doctor: ${H} or ${K}` }), t);
  t = turn('lyom sa3a 10', ['book', TUE, '10:00', null, 'lyom'], { now: '14:10', pending: { doctor: K } }); ok('a time that has passed today', is(t.r, 'ar', 'time_passed', { time: '10:00', times: any }) && t.save.wanted_date === TUE && t.save.wanted_time === null, t); });
test('cancel', () => { const nodes = { Normalize: { channel: 'chat', from: 'u', type: 'text', text: 'cancel the one at 18' } }; nodes['Build Gemini request'] = node('Build Gemini request', nodes, node('Check confirmation', nodes, { hours, doctors: [H, K], today: TUE, weekday: 'Tuesday', now_time: '10:00' }));
  const r = node('Validate Gemini JSON', nodes, { steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify({ intent: 'cancel', date: null, time: '18:00', doctor: null, day_text: null }) }] }] }); ok('cancelling is not checked against the opening hours', r.next === 'appointments' && r.want.time === '18:00', r); });
// 4. Days
test('days', () => { let t;
  t = turn('bokra ma3 khoury', ['book', WED, null, 'khoury', 'bokra'], { full: true }); ok('full day, with the doctor', is(t.r, 'ar', 'full_day', { iso: WED, with: ` مع ${KA}`, next: 'الاثنين 04/01' }) && t.save.next_date === MON, t);
  t = turn('tomorrow', ['book', WED, null, null, 'tomorrow'], { full: true }); ok('full day, any doctor', is(t.r, 'en', 'full_day', { iso: WED, with: '', next: 'Monday 04/01' }), t);
  t = turn('bde ehjouz hl2', ['book'], { full: true, now: '10:00' }); ok('today is full but not over: never "too late"', is(t.r, 'ar', 'full_day', { iso: TUE, with: '', next: NEXT }), t);
  t = turn('lahad sa3a 18', ['book', SUN, '18:00', null, 'lahad'], {}); ok('two bad values: both are named', is(t.r, 'ar', 'also_outside', { time: '18:00', ...F }, ' ', 'closed_day', { iso: SUN, next: 'الاثنين 04/01' }) && t.save.wanted_time === null, t);
  t = turn('lahad sa3a 11', ['book', SUN, '11:00', null, 'lahad'], { pending: { doctor: K } }); ok('a good time stays when the day is bad', t.save.wanted_time === '11:00', t);
  t = turn('1/12 at 18:00', ['book', PAST, '18:00', null, '1/12'], {}); ok('past date and bad time', is(t.r, 'en', 'also_outside', { time: '18:00', ...F }, ' ', 'past_date') && t.save.wanted_time === null, t);
  t = turn('1/12', ['book', PAST, null, null, '1/12'], {}); ok('past date alone', is(t.r, 'en', 'past_date'), t); });
// 5. The answer to "does that day suit you?"
test('next day', () => { const p = { doctor: K, wanted_time: '11:00', next_date: MON }; let t;
  for (const m of ['eh', 'نعم', 'yes', 'ok', 'tamem']) { t = turn(m, null, { lang: 'ar', pending: p }); ok(`"${m}": asks for the confirmation, books nothing`, !t.llm && is(t.r, 'ar', 'confirm_book', { doctor: KA, iso: MON, time: '11:00' }) && t.save.stage === 'confirm', t); }
  t = turn('eh', null, { lang: 'ar', pending: { ...p, doctor: null } }); ok('yes without a doctor: asks which', is(t.r, 'ar', 'both_free', { iso: MON, time: '11:00', doctors: `${HA} أو ${KA}` }), t);
  t = turn('la2', null, { lang: 'ar', pending: p }); ok('no: asks for another day, keeps the rest', is(t.r, 'ar', 'got_it', { known: `مع ${KA}، الساعة 11:00`, missing: 'أي يوم' }) && t.save.doctor === K && !t.save.next_date, t);
  t = turn('eh', ['unclear'], { lang: 'ar', pending: { ...p, next_date: null } }); ok('a yes later on picks no day', t.llm && t.save === null, t);
  t = turn('eh', ['unclear'], { lang: 'ar', pending: { ...p, expired: true } }); ok('nor after 10 minutes', t.llm && is(t.r, 'ar', 'unclear'), t); });
// 6. A question while a booking is open: the answer, then exactly one question
for (const lang of ['ar', 'en']) for (const k of ['greeting', 'how_are_you', 'thanks', 'identity', 'medical', 'price', 'clinic_info', 'hours', 'off_topic']) test(k, () => { const KN = lang === 'ar' ? KA : K, key = k === 'clinic_info' ? k : k + '_open';
  let t = turn('...', [k], { lang, pending: { doctor: K } }); ok(`${lang} ${k}, booking open`, is(t.r, lang, key, {}, ' ', 'back_to_booking', { for: lang === 'ar' ? ` مع ${KN}` : ` with ${KN}`, missing: lang === 'ar' ? 'أي يوم وأي ساعة' : 'which day and what time' }) && questions(t.r) === 1, t);
  t = turn('...', [k], { lang, pending: { stage: 'confirm', doctor: K, wanted_date: MON, wanted_time: '11:00' } }); ok(`${lang} ${k}, confirmation open`, is(t.r, lang, key, {}, ' ', 'waiting_book', { doctor: KN, iso: MON, time: '11:00' }) && questions(t.r) <= 1 && t.op === 'keep', t);
  t = turn('...', [k], { lang }); ok(`${lang} ${k}, nothing open: as before`, is(t.r, lang, k), t); });
// 7. Never the same variation twice in a row
for (const [k, t] of Object.entries(TEXTS)) for (const lang of ['ar', 'en']) if (t[lang].length > 1) t[lang].forEach((_, last) => test(k, () => { const seen = new Set();
  for (let i = 0; i < 40; i++) { const w = node('Write reply', {}, { lang, doctors: [H, K], hours_text: { ar: 'x', en: 'x' }, op: 'keep', last_texts: { [k]: last }, say: [{ key: k, ...(k === 'missing' ? {} : { doctor: K, date: MON, time: '11:00' }), doctors: [H, K], slots: [], appointments: [], missing: ['day'], first: '09:00', last: '16:30', near: ['10:00'], next: MON }] }); seen.add(w.variants[k]); }
  ok(`${lang} ${k}: variation ${last} is not repeated, all others are used`, !seen.has(last) && seen.size === t[lang].length - 1, [...seen]); }));
console.log(`${n} detail checks, ${bad} problems`); process.exitCode = bad ? 1 : 0;
