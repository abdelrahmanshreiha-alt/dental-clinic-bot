const { TEXTS, OFFERS, code, is } = require('./match.js')(__dirname + '/../workflows/clinic-main.json'); const { SAT, MON } = require('./dates.js'); let bad = 0, n = 0; const ASK_CLINIC = 'هالمعلومة مش عنا هون، فيك تسأل العيادة عنها.'; // the owner's exact wording, allowed as is
 const err = (...a) => { bad++; console.log('FAIL', ...a); };
const need = ['confirm_book', 'booked', 'waiting_book', 'confirm_cancel', 'cancelled', 'waiting_cancel'];
const two = { slot_taken: 2, and_doctor: 1, name_or_time: 1, also_outside: 1, back_to_booking: 2, time_between: 2, time_passed: 2, closed_day: 2, full_day: 2, today_over: 2 }; for (const k in TEXTS) if (k.endsWith('_open')) two[k] = 2;
const masc = /(?<!\p{L})(?:بتحب|بتفضل|تفض[لّ]|اكتبل|جر[ّ]?ب |روح|ارجع|خبر|تحجز|تلغي|تكتب|تعيد|تسأل|تجرب|إنت|سامحنا)/u;
for (const [k, t] of Object.entries(TEXTS)) for (const l of ['ar', 'en']) { if (t[l].length !== (two[k] ?? 3)) err(k, l, 'count', t[l].length);
  t[l].forEach((s, i) => { n++; const e = (s.match(/\p{Extended_Pictographic}/gu) ?? []).length; if (e > 1) err(k, l, 'emoji'); if (e && ['medical', 'medical_open', 'emergency'].includes(k)) err(k, 'emoji in urgent text');
    if (/<br|—/.test(s)) err(k, l, 'br/dash'); if (l === 'ar' && masc.test(s) && s !== ASK_CLINIC) err(k, 'masculine', s); if (l === 'ar' && /[a-z]/i.test(s.replace(/\{\w+\}/g, ''))) err(k, 'latin in ar');
    if (l === 'en' && /[\u0600-\u06FF]/.test(s)) err(k, 'arabic in en'); if (need.includes(k)) for (const p of ['{doctor}', '{day}', '{date}', '{time}']) if (!s.includes(p)) err(k, l, i, 'lacks', p); }); }
// run the real node for every key, language and variation
const H = 'Dr. Demo Haddad', K = 'Dr. Demo Khoury', slots = [{ doctor: H, time: '09:00' }, { doctor: K, time: '09:00' }, { doctor: H, time: '09:30' }], real = Math.random, HOURS = { ar: 'من الاثنين للسبت، 09:00 لـ 17:00', en: 'Monday to Saturday, 09:00 to 17:00' };
const run = (lang, say) => new Function('$input', code)({ first: () => ({ json: { lang, doctors: [H, K], hours_text: HOURS, op: 'keep', say } }) })[0].json.reply; const show = [];
for (const k of Object.keys(TEXTS)) for (const lang of ['ar', 'en']) TEXTS[k][lang].forEach((_, i) => { Math.random = () => (i + 0.5) / TEXTS[k][lang].length;
  const r = run(lang, [{ key: k, ...(k === 'missing' ? {} : { doctor: K, date: SAT, time: '10:00' }), first: '09:00', last: '16:30', near: ['10:00', '10:30'], next: MON, doctors: [H, K], slots, appointments: [{ doctor: H, date: SAT, time: '10:00' }, { doctor: K, date: MON, time: '11:30' }], missing: ['day', 'time', 'doctor'] }]);
  if (/[{}]|undefined/.test(r)) err(k, r); if (['free_times', 'several', 'confirm_cancel', 'missing', 'got_it', 'back_to_booking', 'time_outside', 'time_between', 'time_passed', 'closed_day', 'full_day', 'today_over'].includes(k) && i === 0) show.push(r); });
Math.random = real; for (const m of [['time'], ['day', 'doctor']]) show.push(run('ar', [{ key: 'missing', missing: m }]), run('en', [{ key: 'missing', missing: m }]));
console.log(show.join('\n---\n'));
// a text used while a booking is open asks nothing itself: the open question follows. Every other new text asks exactly once.
for (const [k, t] of Object.entries(TEXTS)) for (const l of ['ar', 'en']) t[l].forEach((s) => { const q = (s.match(/[?؟]/g) ?? []).length; if (/_open$|^also_outside$/.test(k) ? q : /^(?:got_it|back_to_booking|time_outside|time_between|time_passed|closed_day|full_day|today_over)$/.test(k) && q !== 1) err(k, l, 'questions', q, s); });
// every text that asks "would you like an appointment?" is marked, so that a "yes" to it starts a booking; nothing else is
const asks = /(?<!(?:أي|which) \p{L}+ )(?<!\p{L})(?:بدك موعد(?: عند الدكتور| جديد)?|(?:منحجزلك|نحجزلك)(?: موعد| واحد| غيره| موعد جديد)?|نساعدك بحجز جديد)؟(?: 😊)?$|(?:like an appointment|shall we book you in|need an appointment|like to see a doctor|like to book one|shall we book you another|like a new appointment|with a new booking)\?(?: 😊)?$/iu;
for (const [k, t] of Object.entries(TEXTS)) for (const l of ['ar', 'en']) t[l].forEach((s, i) => { if (asks.test(s) !== OFFERS[k][l][i]) err(k, l, i, 'offer marker', OFFERS[k][l][i], s); });
for (const k of ['medical', 'price', 'hours', 'no_appointments']) if (!OFFERS[k]?.ar.every(Boolean) || !OFFERS[k].en.every(Boolean)) err(k, 'every variation must offer an appointment');
if (!TEXTS.clinic_info.ar.includes(ASK_CLINIC)) err('clinic_info', 'agreed wording missing'); if (code.includes('العيادة بتعطيك هالمعلومة')) err('clinic_info', 'old wording still there');
// the crash text cannot use Write reply (that node may be the one that crashed): both languages, no internals, no claim about the booking
const wf = JSON.parse(require('fs').readFileSync(__dirname + '/../workflows/clinic-main.json')), crash = wf.nodes.find((x) => x.name === 'Crash reply')?.parameters.assignments.assignments[0].value ?? '';
if (!/[\u0600-\u06FF]{3}/.test(crash) || !/[a-z]{3}/i.test(crash) || crash.length > 330) err('crash text must be short, Arabic and English:', crash);
if (/error|workflow|booked|cancelled|nothing was changed|تم الحجز|حجزنا|ما تغي|ما انحجز/i.test(crash) || masc.test(crash)) err('crash text claims too much or is masculine:', crash);
if (/\p{Extended_Pictographic}|[?؟]/u.test(crash)) err('crash text: no emoji and no question', crash);
if (!crash.includes('«مواعيدي»') || !crash.includes('"my appointments"')) err('crash text must say how to check', crash);
// opening hours are written nowhere in the workflow: they come from clinic_slots()
for (const x of wf.nodes) for (const s of [x.parameters.jsCode, x.parameters.query]) if (/09:00|17:00|Monday to|من الاثنين/.test(s ?? '')) err(`opening hours are written out in "${x.name}"`);
const safe = ['When chat message received', 'Has a sender?', 'Reject message', 'Is it new?', 'Ignore duplicate', 'Confirmed?', 'Next step', 'Ask Gemini', 'About', 'Read crash', 'Log crash', 'Crash reply'];
for (const x of wf.nodes) if (!safe.includes(x.name) && !(x.onError === 'continueErrorOutput' && wf.connections[x.name]?.main[1]?.[0]?.node === 'Read crash')) err(`a crash in "${x.name}" would show "Error in workflow"`);
// the matcher itself must reject wrong facts
const good = run('en', [{ key: 'confirm_book', doctor: K, date: SAT, time: '10:00' }]), v = { doctor: K, iso: SAT, time: '10:00' };
const m5 = [is(good, 'en', 'confirm_book', v), !is(good, 'en', 'confirm_book', { ...v, doctor: H }), !is(good, 'en', 'confirm_book', { ...v, time: '10:30' }), !is(good + '!', 'en', 'confirm_book', v), !is(good, 'en', 'confirm_cancel', v)];
console.log(`\n${n} texts checked, ${bad} problems`); console.log('matcher:', ...m5); process.exitCode = bad || m5.includes(false) ? 1 : 0;
