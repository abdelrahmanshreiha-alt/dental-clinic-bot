// node tests/messages.js: exact patient messages, through the real "Check confirmation", "Build Gemini request" and "Validate Gemini JSON" nodes.
// No n8n, database or Gemini: the Gemini answer is given by the test, also a wrong one.
const wf = JSON.parse(require('fs').readFileSync(__dirname + '/../workflows/clinic-main.json')), code = (n) => wf.nodes.find((x) => x.name === n).parameters.jsCode;
const H = 'Dr. Demo Haddad', K = 'Dr. Demo Khoury', TODAY = '2026-12-29', WED = '2026-12-30', THU = '2026-12-31';
const hours = [1, 2, 3, 4, 5, 6].map((dow) => ({ dow, open: '09:00', close: '17:00', starts: Array.from({ length: 16 }, (_, i) => `${String(9 + (i >> 1)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`) }));
const node = (name, nodes, input) => new Function('$', '$input', '$runIndex', code(name))((n) => { const f = () => ({ json: nodes[n] }); return { first: f, last: f }; }, { first: () => ({ json: input }) }, 0)[0].json;
const check = (text, { pending = null, lang = null } = {}) => node('Check confirmation', { Normalize: { channel: 'chat', from: 'u', type: 'text', text } }, { pending, lang, hours, doctors: [H, K], today: TODAY, weekday: 'Tuesday', now_time: '19:10' });
const request = (text, o) => node('Build Gemini request', {}, check(text, o));
// g: what Gemini answers, [intent, date, time, doctor, day_text]. Without a day_text, it says it read the day from the whole message.
const gemini = (text, g, o) => node('Validate Gemini JSON', { 'Build Gemini request': request(text, o) }, { steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify({ intent: g[0], date: g[1] ?? null, time: g[2] ?? null, doctor: g[3] ?? null, day_text: g[4] !== undefined ? g[4] : g[1] ? text : null }) }] }] });
const confirm = { stage: 'confirm', action: 'book', doctor: K, wanted_date: WED, wanted_time: '11:00', lang: 'ar', offered: false, expired: false };
const collecting = { ...confirm, stage: 'collecting', wanted_date: null };
let bad = 0, n = 0; const ok = (name, pass, got) => { n++; if (!pass) { bad++; console.log('FAIL', name, '| got:', JSON.stringify(got)); } };
const same = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), got);
const safe = (f) => { try { return f(); } catch (e) { return { crash: e.message }; } };
const brief = (r) => ({ route: r.route, next: r.next, want: r.want, say: r.say, lang: r.lang, crash: r.crash });

// 1. Questions about an existing booking: the list, decided by code, whatever is open
for (const [m, time] of [['ana mn shiy hajzet 3ala 11 w nos nseet?', '11:30'], ['ana mn shiy hajzet 3ala 11 w nos \nnseet?', '11:30'], ['emta maw3ade?', null], ['shu hajzet?', null], ['امتى موعدي؟', null], ['شو حجزت؟', null], ['when is my appointment?', null], ['did I book 11:30?', '11:30']])
  for (const [state, pending] of [['nothing open', null], ['confirmation open', confirm], ['cancellation open', { ...confirm, action: 'cancel' }]]) { const r = safe(() => check(m, { pending, lang: 'ar' })); ok(`question, ${state}: ${m}`, r.route === 'mine' && r.asked?.time === time, { ...brief(r), asked: r.asked }); }
for (const m of ['bde hajez sa3a 3 w nos', 'bde mw3ed sa3a 11 m3 lkhoury', 'ee bde mw3ed', 'bade elghe l maw3ad', 'bade elghe maw3ade', 'cancel my appointment', 'بدي الغي موعدي', 'بدي احجز لو سمحت', 'دكتور خوري امتى بكون فاضي؟', 'emta fi maw3ad fade?', 'I want to change my appointment', 'bs so2al f7syye 3nd doctor khoury b2ada?']) { const r = check(m, { lang: 'ar' }); ok('not a question about a booking: ' + m, r.route === 'llm', brief(r)); }
{ const r = gemini('maw3ade ma3 min kenna 7atteno?', ['my_appointments'], { pending: confirm }); ok('Gemini can also tell that it is such a question; the open confirmation is kept', r.next === 'appointments' && r.want?.intent === 'my_appointments' && r.op === 'keep', brief(r)); }

// 2. Only what the patient gave
{ const sent = JSON.parse(request('bokra', { pending: collecting }).body.input); ok('Gemini never sees the values given before', !/11:00|Khoury|2026/.test(JSON.stringify(sent.context)), sent); }
const want = (r) => r.want && { date: r.want.date, time: r.want.time, doctor: r.want.doctor };
same('session 31f12: "bokra" completes the draft', want(gemini('bokra', ['book', WED, '11:00', 'khoury'], { pending: collecting })), { date: WED, time: '11:00', doctor: K });
same('time and doctor made up by Gemini are dropped', want(gemini('bde maw3ad bokra', ['book', WED, '11:00', 'khoury'])), { date: WED, time: null, doctor: null });
{ const r = gemini('bde maw3ad', ['book', WED, '11:00', 'khoury']); same('nothing given: asks for all three', r.say, [{ key: 'missing', missing: ['day', 'time', 'doctor'] }]); }
{ const r = gemini('hi', ['greeting', WED, '11:00', null]); same('a greeting with made-up values is a greeting', r.say, [{ key: 'greeting' }]); }
for (const g of [['book', null, '11:30'], ['cancel', null, '11:30'], ['unclear', null, '11:30'], ['book', null, '11:00'], ['unclear']]) same(`correction "la2, 11 w nos", Gemini says ${g}`, want(gemini('la2, 11 w nos', g, { pending: confirm })), { date: WED, time: '11:30', doctor: K });
same('correction of the doctor', want(gemini('la2, ma3 haddad', ['book', null, null, 'haddad'], { pending: confirm })), { date: WED, time: '11:00', doctor: H });
same('correction of an earlier answer while a day is missing', gemini('la2, 11 w nos', ['book', null, '11:30'], { pending: collecting }).save?.wanted_time, '11:30');
same('"not 11, 11:30"', want(gemini('mish 11, 11 w nos', ['book', null, '11:00'], { pending: confirm })), { date: WED, time: '11:30', doctor: K });
same('two times and an answer that is neither: the old time is not kept', want(gemini('la2, 10 w nos aw 11 w nos', ['book', null, '12:00'], { pending: confirm })), { date: WED, time: null, doctor: K });
{ const r = gemini('la2, elghe maw3ade', ['cancel'], { pending: confirm }); ok('"no, cancel" is still a cancellation', r.next === 'appointments' && r.want.intent === 'cancel', brief(r)); }
{ const r = gemini('no, I want to book tomorrow at 12', ['book', WED, '12:00'], { pending: { ...confirm, action: 'cancel' } }); ok('"no, I want to book" while a cancellation waits is a booking', r.want?.intent === 'book', brief(r)); }
for (const [m, d] of [['bokra', WED], ['boukra', WED], ['bukra', WED], ['بكرا', WED], ['بكرة', WED], ['tomorrow', WED], ['nhar l khamis', THU], ['5amis', THU], ['الخميس', THU], ['Thursday', THU], ['31/12', THU], ['31 december', THU], ['ba3d bokra', THU], ['lyom', TODAY], ['اليوم', TODAY], ['l arb3a', WED], ['nhar l orb3a', WED], ['الاربعا', WED], ['l jem3a', '2027-01-01'], ['nhar l tanen', '2027-01-04'], ['l sabet', '2027-01-02'], ['السبت', '2027-01-02'], ['tleta', '2027-01-05'], ['التلاتا', '2027-01-05']]) same('a day that was given is kept: ' + m, gemini(m, ['book', d]).want?.date, d);
for (const [m, d] of [['lkhoury', K], ['m3 lkhoury', K], ['5oury', K], ['dr Khouri', K], ['خوري', K], ['الخوري', K], ['7addad', H], ['l 7adad', H], ['Haddad', H], ['حداد', H], ['دكتور حدّاد', H]]) same('a doctor that was given is kept: ' + m, gemini('bokra ' + m, ['book', WED, null, d === K ? 'khoury' : 'haddad']).want?.doctor, d);

// The day counts only with day_text: words copied from this message that are not a time, a doctor or yes/no
{ const day = (m, d, words, o = { pending: { ...collecting, wanted_time: null } }) => { const r = gemini(m, ['book', d, null, null, words], o); return r.want?.date ?? r.save?.wanted_date ?? null; }, MON = '2027-01-04';
  for (const [m, words] of [['tnann sa3a 11 beje', 'tnann'], ['el ethnan', 'el ethnan'], ['el ethnan', 'ethnan'], ['Tnann, sa3a 11', 'tnann'], ['نهار الإثنين', 'الاثنين'], ['bokra\nba3d l dohor', 'bokra ba3d'], ['4/1', '4/1'], ['l arb3a sa3a 4', 'arb3a']]) same(`day accepted: ${m} (${words})`, day(m, MON, words), MON);
  same('"tnann sa3a 11 beje" keeps day and time', want(gemini('tnann sa3a 11 beje', ['book', MON, '11:00', null, 'tnann'], { pending: { ...collecting, wanted_time: null } })), { date: MON, time: '11:00', doctor: K });
  for (const [m, list] of [['11 w nos', ['11 w nos', '11', 'w nos', 'nos', 'bokra', '', ' ', null]], ['3a 11 ya habibi', ['3a 11 ya habibi', '3a 11', '11', 'ya habibi', 'habibi', 'bokra', 'tanen', '', null]], ['11 w rebe3', ['w rebe3', 'rebe3']], ['sa3a arb3a', ['arb3a', 'sa3a arb3a']], ['arb3a w nos', ['arb3a']], ['3al khamse', ['khamse']], ['m3 lkhoury', ['lkhoury', 'khoury']], ['7addad', ['7addad']], ['حداد', ['حداد']], ['eee sa7', ['eee', 'sa7']], ['la2, 11', ['la2']], ['أكيد', ['أكيد']], ['الساعة 3 ونص', ['ونص', 'الساعة 3']], ['tnann sa3a 11', ['tnan', 'nann', 'tnann 11', 'monday']]])
    for (const words of list) same(`made-up day refused: ${m} (${words})`, day(m, MON, words), null);
  same('refused day: the day given before stays only if it is the same', want(gemini('3a 11 ya habibi', ['book', WED, '11:00', null, '11'], { pending: confirm })), { date: WED, time: '11:00', doctor: K }); }
{ const f = (o) => safe(() => node('Validate Gemini JSON', { 'Build Gemini request': request('bokra') }, { steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify({ intent: 'book', date: WED, time: null, doctor: null, ...o }) }] }] })); ok('an answer without day_text is invalid', f({}).next === 'retry', brief(f({}))); ok('day_text must be text', f({ day_text: 5 }).next === 'retry', brief(f({ day_text: 5 }))); }

// 3. Yes, only while a confirmation is open and only as the whole message
const YES = ['sa7', 'صح', 'مظبوط', 'mazbout', 'eee', 'eeh', 'إييه', 'akid', 'أكيد', 'tamem', 'تمام', 'ok'];
for (const m of [...YES, 'Sa7!', 'OK.', 'eeee', 'ee akid', 'yes', 'نعم', 'eh', 'yes please']) { const r = check(m, { pending: confirm, lang: 'ar' }); ok('yes: ' + m, r.route === 'execute' && r.lang === 'ar', brief(r)); }
for (const m of YES) { const more = check(m + ' bas 12', { pending: confirm, lang: 'ar' }); ok(`not a yes: ${m} bas 12`, more.route === 'llm', brief(more));
  const q = check(m + '?', { pending: confirm, lang: 'ar' }); ok(`not a yes: ${m}?`, q.route === 'llm', brief(q)); const none = check(m, { lang: 'ar' }); ok('nothing open: ' + m, none.route === 'llm', brief(none));
  const old = check(m, { pending: { ...confirm, expired: true } }); ok('too late: ' + m, old.say?.[0].key === 'expired', brief(old)); const draft = check(m, { pending: collecting }); ok('not complete yet: ' + m, draft.route === 'llm', brief(draft)); }
for (const m of ['sa7', 'tamem', 'ok', 'mazbout']) { const r = check(m, { pending: { ...collecting, offered: true } }); ok('no confirmation, only an offer: ' + m, r.route === 'llm', brief(r)); }

// 4. Short messages keep the language, also when nothing is open
for (const m of ['eee', '11', 'eeh', 'ok', '11:30', '?', 'hmm', '30/12', '👍', 'dr khoury', '3 pm']) for (const lang of ['ar', 'en']) { const r = check(m, { lang }); ok(`language ${lang} kept: ${m}`, r.lang === lang, brief(r)); const p = check(m, { pending: { ...confirm, lang }, lang }); ok(`language ${lang} kept, confirmation open: ${m}`, p.lang === lang, brief(p)); }
for (const [m, lang] of [['11 w nos', 'ar'], ['la2, 11 w nos', 'ar'], ['emta maw3ade?', 'ar'], ['shu hajzet?', 'ar'], ['bokra', 'ar'], ['صح', 'ar']]) ok(`${m} is ${lang}`, check(m, { lang: 'en' }).lang === lang, check(m, { lang: 'en' }).lang);
for (const m of ['nhar l tanen', 'tanen', 'l khamis', 'ma3 haddad', 'yalla', 'bass hek', 'tayeb']) ok('Arabizi without digits keeps Arabic: ' + m, check(m, { lang: 'ar' }).lang === 'ar', check(m, { lang: 'ar' }).lang);
ok('Arabizi day as the first message', check('nhar l tanen').lang === 'ar'); for (const m of ['hello', 'tomorrow', 'Monday at 10', 'cancel my appointment', 'any free times?', 'thank you so much']) ok('English word switches to English: ' + m, check(m, { lang: 'ar' }).lang === 'en', check(m, { lang: 'ar' }).lang);
ok('a real English message switches to English', check('I want to book', { lang: 'ar' }).lang === 'en');

// 5. Exact times: half, quarter past, quarter to. Gemini rounds or leaves it out: the patient's own words win
for (const [m, t] of [['11 w nos', '11:30'], ['11 ونص', '11:30'], ['١١ ونص', '11:30'], ['11 و نص', '11:30'], ['11ونص', '11:30'], ['حدعش ونص', '11:30'], ['bde hajez sa3a 3 w nos', '15:30'], ['الساعة تلاتة ونص', '15:30'], ['11 w rebe3', '11:15'], ['11 وربع', '11:15'], ['11 w rob3', '11:15'], ['11 ella rebe3', '10:45'], ['11 إلا ربع', '10:45'], ['11 الا ربع', '10:45'], ['1 ella rebe3', '12:45'], ['9 ella rebe3', '08:45'], ['12 w nos', '12:30'], ['half past 11', '11:30'], ['quarter to 3', '14:45'], ['quarter past 3', '15:15'], ['11:10', '11:10'], ['3:20', '15:20'], ['3:30 pm', '15:30'], ['tomorrow 30/12 at 11:15', '11:15']]) {
  const [hh] = t.split(':'); for (const g of [t, null, `${hh}:00`, '10:00']) same(`exact time: ${m}, Gemini says ${g}`, (gemini(m, ['book', null, g], { pending: { ...collecting, wanted_date: WED, wanted_time: null } }).want ?? {}).time, t); }
for (const [m, g] of [['11', '11:00'], ['sa3a 11', '11:00'], ['bokra 11', '11:00'], ['الساعة 3', '15:00'], ['3 pm', '15:00'], ['8 pm', '20:00'], ['tlete', '15:00'], ['الساعة تلاتة', '15:00'], ['at noon', '12:00'], ['1630', '16:30'], ['3al 11', '11:00'], ['عال11', '11:00'], ['بكرا عالعشرة', '10:00']]) same(`plain time: ${m}`, gemini(m, ['book', null, g], { pending: { ...collecting, wanted_date: WED, wanted_time: null } }).want?.time, g);
same('"11" is never made into another time', gemini('11', ['book', null, '11:30'], { pending: { ...collecting, wanted_date: WED, wanted_time: '09:00' } }).want?.time, null);
{ const r = gemini('11 w rebe3', ['book', THU, '11:15'], { pending: confirm }); ok('"w rebe3" is a quarter past, not a day: the made-up day is not used; 11:15 is not a slot', r.say?.[0].key === 'time_between' && r.say[0].time === '11:15' && r.say[0].missing.join() === 'day,time' && r.save?.wanted_date === null && r.save.wanted_time === null, brief(r)); }
console.log(`${n} message checks, ${bad} problems`); process.exitCode = bad ? 1 : 0;
