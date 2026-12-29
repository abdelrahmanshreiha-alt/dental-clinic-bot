const { TEXTS, code, is } = require('./match.js')(__dirname + '/../workflows/clinic-main.json'); const { SAT, MON } = require('./dates.js'); let bad = 0, n = 0; const err = (...a) => { bad++; console.log('FAIL', ...a); };
const need = ['confirm_book', 'booked', 'waiting_book', 'confirm_cancel', 'cancelled', 'waiting_cancel'];
const two = { slot_taken: 2, and_doctor: 1, name_or_time: 1 };
const masc = /(?<!\p{L})(?:بتحب|بتفضل|تفض[لّ]|اكتبل|جر[ّ]?ب |روح|ارجع|خبر|تحجز|تلغي|تكتب|تعيد|تسأل|تجرب|إنت|سامحنا)/u;
for (const [k, t] of Object.entries(TEXTS)) for (const l of ['ar', 'en']) { if (t[l].length !== (two[k] ?? 3)) err(k, l, 'count', t[l].length);
  t[l].forEach((s, i) => { n++; const e = (s.match(/\p{Extended_Pictographic}/gu) ?? []).length; if (e > 1) err(k, l, 'emoji'); if (e && ['medical', 'emergency'].includes(k)) err(k, 'emoji in urgent text');
    if (/<br|—/.test(s)) err(k, l, 'br/dash'); if (l === 'ar' && masc.test(s) && !(k === 'clinic_info' && i === 0)) err(k, 'masculine', s); if (l === 'ar' && /[a-z]/i.test(s.replace(/\{\w+\}/g, ''))) err(k, 'latin in ar');
    if (l === 'en' && /[\u0600-\u06FF]/.test(s)) err(k, 'arabic in en'); if (need.includes(k)) for (const p of ['{doctor}', '{day}', '{date}', '{time}']) if (!s.includes(p)) err(k, l, i, 'lacks', p); }); }
// run the real node for every key, language and variation
const H = 'Dr. Demo Haddad', K = 'Dr. Demo Khoury', slots = [{ doctor: H, time: '09:00' }, { doctor: K, time: '09:00' }, { doctor: H, time: '09:30' }], real = Math.random;
const run = (lang, say) => new Function('$input', code)({ first: () => ({ json: { lang, doctors: [H, K], say } }) })[0].json.reply; const show = [];
for (const k of Object.keys(TEXTS)) for (const lang of ['ar', 'en']) TEXTS[k][lang].forEach((_, i) => { Math.random = () => (i + 0.5) / TEXTS[k][lang].length;
  const r = run(lang, [{ key: k, doctor: K, doctors: [H, K], date: SAT, time: '10:00', slots, appointments: [{ doctor: H, date: SAT, time: '10:00' }, { doctor: K, date: MON, time: '11:30' }], missing: ['day', 'time', 'doctor'] }]);
  if (/[{}]|undefined/.test(r)) err(k, r); if (['free_times', 'several', 'confirm_cancel', 'missing'].includes(k) && i === 0) show.push(r); });
Math.random = real; for (const m of [['time'], ['day', 'doctor']]) show.push(run('ar', [{ key: 'missing', missing: m }]), run('en', [{ key: 'missing', missing: m }]));
console.log(show.join('\n---\n')); console.log(`\n${n} texts checked, ${bad} problems`);
// the matcher itself must reject wrong facts
const good = run('en', [{ key: 'confirm_book', doctor: K, date: SAT, time: '10:00' }]), v = { doctor: K, iso: SAT, time: '10:00' };
const m5 = [is(good, 'en', 'confirm_book', v), !is(good, 'en', 'confirm_book', { ...v, doctor: H }), !is(good, 'en', 'confirm_book', { ...v, time: '10:30' }), !is(good + '!', 'en', 'confirm_book', v), !is(good, 'en', 'confirm_cancel', v)];
console.log('matcher:', ...m5); process.exitCode = bad || m5.includes(false) ? 1 : 0;
