const http = require('http');
const { Client } = require(process.env.PG_MODULE);
const PW = require('fs').readFileSync('/t/pw', 'utf8').trim();
const { is } = require('/tests/match.js')('/t/wf/clinic-main.json'); const H = 'Dr. Demo Haddad', K = 'Dr. Demo Khoury', HA = 'د. حداد', KA = 'د. خوري', any = /[^]+?/;
const db = new Client({ host: 'cltest-pg', user: 't', database: 't', password: PW });
// Fake Gemini: per-session scripted answers, found by the message text.
const script = new Map(); const calls = [];
http.createServer((q, s) => { let b = ''; q.on('data', (d) => b += d); q.on('end', () => {
  const j = JSON.parse(b); const inp = JSON.parse(j.input); calls.push({ msg: inp.message, ctx: inp.context, sys: j.system_instruction, url: q.url });
  const list = script.get(inp.message) ?? ['"none"']; const a = list.length > 1 ? list.shift() : list[0];
  if (a === 500) { s.writeHead(500, { 'content-type': 'application/json' }); return s.end('{"error":{"message":"boom"}}'); }
  s.writeHead(200, { 'content-type': 'application/json' });
  s.end(JSON.stringify({ status: 'completed', steps: [{ type: 'thought' }, { type: 'model_output', content: [{ type: 'text', text: a }] }] }));
}); }).listen(9000);
const WEB = process.argv[2];
const g = (intent, date = null, time = null, doctor = null) => JSON.stringify({ intent, date, time, doctor });
const say = async (who, text, answers, meta) => {
  // day_text: unless the test says otherwise, the day was read from the whole message.
  const full = (a) => { try { const o = JSON.parse(a); return o && typeof o === 'object' && 'date' in o && !('day_text' in o) ? JSON.stringify({ ...o, day_text: o.date ? text : null }) : a; } catch { return a; } };
  if (answers) script.set(text, [].concat(answers).map(full));
  const r = await fetch(`http://cltest-n8n:5678/webhook/${WEB}/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'sendMessage', sessionId: who, chatInput: text, metadata: meta }) });
  const t = await r.text(); try { const j = JSON.parse(t); return j.output ?? j.text ?? t; } catch { return t; }
};
const q = async (s, p) => (await db.query(s, p)).rows;
let pass = 0, fail = 0;
const ok = (n, c, got) => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '\n      got: ' + JSON.stringify(got)}`); };
const booked = async (who) => (await q("select count(*)::int n from appointments where patient_ref=$1 and status='booked'", ['chat:' + who]))[0].n;
(async () => {
  await db.connect();
  const [{ mon, tue, wed, thu, fri, sun, past }] = await q("select to_char(m,'YYYY-MM-DD') mon,to_char(m+1,'YYYY-MM-DD') tue,to_char(m+2,'YYYY-MM-DD') wed,to_char(m+3,'YYYY-MM-DD') thu,to_char(m+4,'YYYY-MM-DD') fri,to_char(m+6,'YYYY-MM-DD') sun,to_char(m-30,'YYYY-MM-DD') past from (select (date_trunc('week',now())::date+14) m) x");
  const S = 'r' + Date.now().toString(36);
  // {next}: the day n days after iso, as the texts write it
  const nx = (iso, n, lang) => { const d = new Date(Date.parse(iso) + n * 864e5), s = d.toISOString(); return `${new Intl.DateTimeFormat(lang === 'ar' ? 'ar' : 'en', { weekday: 'long', timeZone: 'UTC' }).format(d).replace('الإثنين', 'الاثنين')} ${s.slice(8, 10)}/${s.slice(5, 7)}`; };
  const iso = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10), sat6 = iso(mon, 5);
  const groups = {
    async book() { const u = S + 'a'; let r;
      r = await say(u, 'I want to book Tuesday at 10 with Haddad', g('book', tue, '10:00', 'haddad')); ok('EN book asks to confirm', is(r,'en','confirm_book',{doctor:H,iso:tue,time:'10:00'}), r);
      ok('nothing booked before the yes', await booked(u) === 0);
      const n = calls.length; const [y1, y2] = await Promise.all([say(u, 'yes'), say(u, 'yes')]);
      ok('two simultaneous yes: one booking, one "nothing waiting"', await booked(u) === 1 && [y1, y2].some((x) => is(x,'en','booked',{doctor:H,iso:tue,time:'10:00'})) && [y1, y2].some((x) => is(x,'en','nothing_pending') || is(x,'en','unclear')), [y1, y2]);
      r = await say(u, 'cancel my appointment', g('cancel')); ok('cancel asks to confirm', is(r,'en','confirm_cancel',{doctor:H,iso:tue,time:'10:00'}), r);
      r = await say(u, 'no'); ok('no keeps the appointment', is(r,'en','declined') && await booked(u) === 1, r);
      await say(u, 'cancel my appointment', g('cancel')); r = await say(u, 'yes please'); ok('yes cancels', is(r,'en','cancelled',{doctor:H,iso:tue,time:'10:00'}) && await booked(u) === 0, r); },
    async arabic() { const u = S + 'b'; let r;
      r = await say(u, 'بدي موعد', g('book')); ok('AR missing date is asked for in Arabic', is(r,'ar','missing',{missing:`أي يوم، أي ساعة، ومع مين: ${HA} أو ${KA}`}), r);
      r = await say(u, 'الاربعا', g('book', wed)); ok('AR lists free times', is(r,'ar','free_times',{iso:wed,times:any},' ','and_doctor') && r.includes('\n') && /09:00, 09:30/.test(r), r);
      r = await say(u, '11:00 5oury', g('unclear', null, '11:00', '5oury')); ok('time alone completes the draft, language kept', is(r,'ar','confirm_book',{doctor:KA,iso:wed,time:'11:00'}), r);
      r = await say(u, 'نعم'); ok('AR yes books', is(r,'ar','booked',{doctor:KA,iso:wed,time:'11:00'}) && await booked(u) === 1, r);
      r = await say(S + 'b2', 'bade maw3ad bukra', g('book', wed)); ok('Arabizi gets an Arabic reply', is(r,'ar','free_times',{iso:wed,times:any},' ','and_doctor'), r);
      r = await say(S + 'b3', 'free Wednesday at 3pm?', g('availability', wed, '15:00')); ok('"3pm" is treated as English', is(r,'en','both_free',{iso:wed,time:'15:00',doctors:`${H} or ${K}`}), r); },
    async other() { const u = S + 'c'; let r;
      r = await say(u, 'my tooth hurts, which antibiotic?', g('medical')); ok('medical question: no advice', is(r,'en','medical'), r);
      r = await say(u, 'shu lawzet', g('unclear')); ok('unclear asks what is wanted, in Arabic', is(r,'ar','unclear'), r);
      r = await say(u, 'free times Thursday?', g('availability', thu)); ok('availability lists both doctors', is(r,'en','free_times',{iso:thu,times:any},' ','and_doctor') && /Haddad: 09:00[\s\S]*\n.*Khoury: 09:00/.test(r), r);
      r = await say(u, 'Sunday then', g('availability', sun)); ok('Sunday is closed: offers the next free day', is(r,'en','closed_day',{iso:sun,next:nx(sun,1,'en')}), r);
      r = await say(u, 'any time soon?', g('availability')); ok('no date: next free day', /Haddad: \d\d/.test(r) && ['free_times'].some((k)=>{for(let i=0;i<8;i++){const d=new Date(Date.now()+i*864e5).toISOString().slice(0,10);if(is(r,'en',k,{iso:d,times:any},' ','and_doctor'))return true;}return false;}), r);
      r = await say(u, 'book last month', g('book', past, '10:00')); ok('past date refused', is(r,'en','past_date'), r);
      r = await say(u, 'Thursday 10:15', g('book', thu, '10:15')); ok('off-grid time offers alternatives', is(r,'en','not_available',{iso:thu,time:'10:15',times:any}), r);
      r = await say(u, "x'; DROP TABLE appointments; --", g('medical')); ok('SQL in text is harmless', (await q("select to_regclass('appointments') t"))[0].t === 'appointments', r); },
    async json() { const u = S + 'd'; let r; const cnt = (m) => calls.filter((c) => c.msg === m).length;
      r = await say(u, 'bad once, Thursday', ['not json', g('availability', thu)]); ok('invalid JSON once: retried and answered', is(r,'en','free_times',{iso:thu,times:any},' ','and_doctor') && cnt('bad once, Thursday') === 2, [r, cnt('bad once, Thursday')]);
      r = await say(u, 'bad twice', ['```{}```']); ok('invalid JSON twice: "did not understand", 2 calls', is(r,'en','not_understood') && cnt('bad twice') === 2, [r, cnt('bad twice')]);
      r = await say(u, 'extra key', [JSON.stringify({ intent: 'book', date: tue, time: '10:00', doctor: null, sql: 'x' })]); ok('extra field rejected', is(r,'en','not_understood'), r);
      r = await say(u, 'bad date', [g('book', `${+mon.slice(0, 4) + 1}-02-30`, '10:00')]); ok('impossible date rejected', is(r,'en','not_understood'), r);
      r = await say(u, 'server down', [500]); ok('Gemini down: technical message', is(r,'en','technical'), r);
      const e = await q("select message from workflow_errors where workflow_name='clinic-main'"); ok('Gemini failures are logged, no key', e.length >= 3 && !JSON.stringify(e).includes('fake'), e); },
    async expiry() { const u = S + 'e'; let r;
      await say(u, 'book Monday 9 Haddad', g('book', mon, '09:00', 'haddad')); const [x] = await q("select extract(epoch from expires_at-now())::int s from pending_actions where user_ref=$1", [u]); ok('expires in 10 minutes', x && x.s > 580 && x.s <= 600, x);
      await q("update pending_actions set expires_at=now()-interval '1 second' where user_ref=$1", [u]); r = await say(u, 'yes'); ok('expired yes books nothing', is(r,'en','expired') && await booked(u) === 0, r);
      await say(u, 'book Monday 9 Haddad', g('book', mon, '09:00', 'haddad')); r = await say(u, 'ok maybe', g('unclear')); ok('"ok" with anything else is not enough', is(r,'en','waiting_book',{doctor:H,iso:mon,time:'09:00'}) && await booked(u) === 0, r);
      r = await say(u, 'ok'); ok('"ok" alone is a yes', is(r,'en','booked',{doctor:H,iso:mon,time:'09:00'}) && await booked(u) === 1, r); },
    async security() { const a = S + 'f', b = S + 'g'; let r;
      await say(a, 'book Monday 14 Haddad', g('book', mon, '14:00', 'haddad')); await say(a, 'yes'); ok('user A booked', await booked(a) === 1);
      r = await say(b, 'cancel Monday 14:00', g('cancel', mon, '14:00')); ok("user B cannot see A's appointment", is(r,'en','no_appointments'), r);
      const [{ id }] = await q("select id from appointments where patient_ref=$1", ['chat:' + a]);
      await q('delete from pending_actions where user_ref=$1', [b]); // the "book one?" offer from the line above
      await q("insert into pending_actions(channel,user_ref,stage,action,appointment_id,wanted_date,wanted_time) values('chat',$1,'confirm','cancel',$2,$3,'14:00')", [b, id, mon]); r = await say(b, 'yes'); ok('even a forged pending row cannot cancel it', is(r,'en','no_appointments') && await booked(a) === 1, r);
      await say(b, 'book Mon 14:30 Haddad', g('book', mon, '14:30', 'haddad')); await q("insert into appointments(doctor,patient_ref,during) select doctor,'x',tstzrange(start_at,start_at+interval '30 min') from pending_actions where user_ref=$1", [b]);
      r = await say(b, 'yes'); ok('slot taken in the meantime: told so, not booked', is(r,'en','slot_taken') && await booked(b) === 0, r); },
    async doctor() { const u = S + 'k'; let r;
      r = await say(u, 'Tue 12 please', g('book', tue, '12:00')); ok('no doctor: asks which, no confirm', is(r,'en','both_free',{iso:tue,time:'12:00',doctors:`${H} or ${K}`}), r);
      r = await say(u, 'yes', g('unclear')); ok('yes without a doctor books nothing', await booked(u) === 0 && is(r,'en','got_it',{known:nx(tue,0,'en').replace(/^/, 'on ') + ' at 12:00',missing:`which doctor: ${H} or ${K}`}), r);
      r = await say(u, 'dr 5oury', g('book', null, null, 'khoury')); ok('doctor completes it', is(r,'en','confirm_book',{doctor:K,iso:tue,time:'12:00'}), r);
      r = await say(u, 'no make it haddad', g('book', null, null, 'haddad')); ok('doctor can be changed before the yes', is(r,'en','confirm_book',{doctor:H,iso:tue,time:'12:00'}), r);
      r = await say(u, 'yes'); const rows = await q("select doctor from appointments where patient_ref=$1", ['chat:' + u]); ok('row has the chosen doctor', rows.length === 1 && rows[0].doctor === 'Dr. Demo Haddad' && is(r,'en','booked',{doctor:H,iso:tue,time:'12:00'}), [r, rows]);
      r = await say(S + 'l', 'Tue 12 anyone', g('book', tue, '12:00')); ok('only one free: still asks', is(r,'en','one_free',{doctor:K,iso:tue,time:'12:00'},' ','name_or_time'), r);
      r = await say(S + 'l', 'smith please', g('book', tue, '12:00', 'smith')); ok('unknown doctor from the LLM is invalid', is(r,'en','not_understood'), r);
      r = await say(S + 'm', 'no doctor key', [JSON.stringify({ intent: 'book', date: tue, time: '10:00' })]); ok('missing doctor field is invalid', is(r,'en','not_understood'), r); },
    async talk() { const u = S + 't'; let r;
      for (const k of ['greeting', 'how_are_you', 'thanks', 'identity', 'medical', 'emergency', 'price', 'clinic_info', 'hours', 'off_topic']) { r = await say(u + k, 'en ' + k, g(k)); ok('EN ' + k, is(r, 'en', k), r); r = await say(u + k, 'بدي ' + k, g(k)); ok('AR ' + k, is(r, 'ar', k), r); }
      r = await say(u, 'other label', g('other')); ok('the removed label "other" is now invalid', is(r, 'en', 'not_understood'), r);
      r = await say(u, 'hi tue 16 haddad', g('greeting', tue, '16:00', 'haddad')); ok('greeting with details is a booking request', is(r, 'en', 'confirm_book', { doctor: H, iso: tue, time: '16:00' }), r);
      r = await say(u, 'thank you so much', g('thanks')); ok('thanks keeps the open question', is(r, 'en', 'thanks_open', {}, ' ', 'waiting_book', { doctor: H, iso: tue, time: '16:00' }), r);
      r = await say(u, 'cannot breathe', g('emergency')); ok('emergency is sent alone, no booking question', is(r, 'en', 'emergency'), r);
      r = await say(u, 'yes'); ok('the pending booking still works after small talk', await booked(u) === 1 && is(r, 'en', 'booked', { doctor: H, iso: tue, time: '16:00' }), r);
      await say(u, 'tue 1630 khoury', g('book', tue, '16:30', 'khoury')); await say(u, 'yes'); r = await say(u, 'cancel one', g('cancel')); ok('several appointments listed on separate lines', is(r, 'en', 'several', { list: any }) && r.split('\n- ').length === 3 && !/<br/.test(r), r); },
    async offer() { let r, i = 0; const ask = { en: { missing: `which day, what time, and which doctor: ${H} or ${K}` }, ar: { missing: `أي يوم، أي ساعة، ومع مين: ${HA} أو ${KA}` } };
      const pend = async (u) => (await q('select stage, action, offered from pending_actions where user_ref=$1', [u]))[0];
      for (const [q1, yes, lang] of [['price of a cleaning', 'yes', 'en'], ['قديش التنظيف', 'نعم', 'ar'], ['addesh l tandif 3andkon', 'eh', 'ar']]) { const u = S + 'o' + i++;
        await say(u, q1, g('price')); r = await say(u, yes); ok(`offer, then "${yes}": asks day, time and doctor, books nothing`, is(r, lang, 'missing', ask[lang]) && await booked(u) === 0, r);
        if (lang === 'en') { r = await say(u, 'offer thu 9 khoury', g('book', thu, '09:00', 'khoury')); ok('details after the yes: confirmation first, still nothing booked', is(r, 'en', 'confirm_book', { doctor: K, iso: thu, time: '09:00' }) && await booked(u) === 0, r); r = await say(u, 'yes'); ok('the second yes books', is(r, 'en', 'booked', { doctor: K, iso: thu, time: '09:00' }) && await booked(u) === 1, r); } }
      { const u = S + 'p1'; await say(u, 'offer price 1', g('price')); r = await say(u, 'no'); ok('offer, then "no": nothing started', is(r, 'en', 'declined') && !(await pend(u)), r); }
      { const u = S + 'p2'; await say(u, 'offer price 2', g('price')); r = await say(u, 'capital of France', g('off_topic')); ok('other question after an offer: answered alone', is(r, 'en', 'off_topic'), r); r = await say(u, 'yes', g('unclear')); ok('a yes that is not right after the offer starts nothing', is(r, 'en', 'unclear') && !(await pend(u)), r); }
      { const u = S + 'p3'; await say(u, 'offer price 3', g('price')); await q("update pending_actions set expires_at=now()-interval '1 second' where user_ref=$1", [u]); r = await say(u, 'yes', g('unclear')); ok('an offer older than 10 minutes starts nothing', is(r, 'en', 'unclear'), r); }
      { const u = S + 'p4'; await say(u, 'wed 9 haddad', g('book', wed, '09:00', 'haddad')); r = await say(u, 'offer price 4', g('price')); ok('question while a confirmation waits: the confirmation is asked again', is(r, 'en', 'price_open', {}, ' ', 'waiting_book', { doctor: H, iso: wed, time: '09:00' }), r); r = await say(u, 'yes'); ok('and yes then confirms it, as before', is(r, 'en', 'booked', { doctor: H, iso: wed, time: '09:00' }) && await booked(u) === 1, r); }
      { const u = S + 'p5'; await say(u, 'cancel what', g('cancel')); r = await say(u, 'yes'); ok('"no appointments, book one?", then yes: starts a booking', is(r, 'en', 'missing', ask.en) && await booked(u) === 0, r); } },
    async mine() { let r; const a = S + 'q1', b = S + 'q2', cnt = (m) => calls.filter((c) => c.msg === m).length;
      await say(a, 'mine fri 9 haddad', g('book', fri, '09:00', 'haddad')); await say(a, 'yes'); await say(a, 'mine fri 10 khoury', g('book', fri, '10:00', 'khoury')); await say(a, 'yes');
      const [d] = await q("select to_char($1::date,'DD/MM') d", [fri]), AR = `- ${HA}، الجمعة ${d.d} الساعة 09:00\n- ${KA}، الجمعة ${d.d} الساعة 10:00`, EN = `- ${H}, Friday ${d.d} at 09:00\n- ${K}, Friday ${d.d} at 10:00`;
      for (const m of ['مواعيدي', '«مواعيدي»', 'شو مواعيدي؟', 'mawa3idi']) { r = await say(a, m); ok(`"${m}" lists the appointments, without Gemini`, is(r, 'ar', 'my_appointments', { list: AR }) && cnt(m) === 0, r); }
      r = await say(a, 'My appointments'); ok('"my appointments" lists them in English', is(r, 'en', 'my_appointments', { list: EN }), r);
      r = await say(b, 'مواعيدي'); ok("another user does not see them", is(r, 'ar', 'no_appointments'), r); r = await say(b, 'نعم'); ok('and yes to the offer starts a booking', is(r, 'ar', 'missing', { missing: `أي يوم، أي ساعة، ومع مين: ${HA} أو ${KA}` }), r);
      await say(a, 'mine fri 11 haddad', g('book', fri, '11:00', 'haddad')); r = await say(a, 'my appointments'); ok('a waiting confirmation is asked again', is(r, 'en', 'my_appointments', { list: EN }, '\n\n', 'waiting_book', { doctor: H, iso: fri, time: '11:00' }), r);
      r = await say(a, 'yes'); ok('and yes then confirms it', is(r, 'en', 'booked', { doctor: H, iso: fri, time: '11:00' }) && await booked(a) === 3, r);
      r = await say(a, 'cancel my appointments', g('cancel')); ok('"cancel my appointments" is still a cancellation', is(r, 'en', 'several', { list: any }) && await booked(a) === 3, r);
      r = await say(a, 'my appointments'); ok('while a cancellation is open: the list, then which one to cancel; nothing cancelled', is(r, 'en', 'my_appointments', { list: any }, '\n\n', 'which_cancel') && await booked(a) === 3, r); },
    // The owner's own test chat (session 31f12, 29 Dec 2026), with the answers Gemini really gave.
    async session() { const [{ wed }] = await q("select to_char($1::date+6,'YYYY-MM-DD') wed", [thu]); // a week of its own
      const u = S + 's1', cnt = (m) => calls.filter((c) => c.msg === m).length, L = (iso, tm) => `- ${KA}، الأربعاء ${iso.slice(8)}/${iso.slice(5, 7)} الساعة ${tm}`; let r;
      const row = async () => (await q("select doctor||' '||to_char(lower(during) at time zone 'Asia/Beirut','YYYY-MM-DD HH24:MI')||' '||status r from appointments where patient_ref=$1 order by lower(during)", ['chat:' + u])).map((x) => x.r);
      const pend = async () => (await q("select stage, to_char(wanted_time,'HH24:MI') t from pending_actions where user_ref=$1", [u]))[0];
      await say(u, 'الأربعاء مع خوري', g('availability', wed, null, 'khoury')); r = await say(u, 'bde hajez sa3a 3 w nos', g('book', null, '15:30')); ok('31f12: "bde hajez sa3a 3 w nos"', is(r, 'ar', 'confirm_book', { doctor: KA, iso: wed, time: '15:30' }), r);
      r = await say(u, 'ee akid'); ok('31f12: "ee akid" books', is(r, 'ar', 'booked', { doctor: KA, iso: wed, time: '15:30' }), r);
      r = await say(u, 'bde mw3ed sa3a 11 m3 lkhoury', g('book', null, '11:00', 'khoury')); ok('31f12: 11 with Khoury asks for the day', is(r, 'ar', 'got_it', { known: `مع ${KA}، الساعة 11:00`, missing: 'أي يوم' }), r);
      r = await say(u, 'bokra', g('book', wed, '11:00', 'khoury')); ok('31f12: "bokra" completes it', is(r, 'ar', 'confirm_book', { doctor: KA, iso: wed, time: '11:00' }), r);
      ok('Gemini is not told the values given before', !/11:00|Khoury/.test(JSON.stringify(calls.find((c) => c.msg === 'bokra').ctx)), calls.find((c) => c.msg === 'bokra').ctx);
      for (const m of ['ana mn shiy hajzet 3ala 11 w nos nseet?', 'ana mn shiy hajzet 3ala 11 w nos \nnseet?']) { r = await say(u, m, g('book', null, '11:30')); ok('question about 11:30: none then, the list, and the open 11:00 unchanged, without Gemini: ' + JSON.stringify(m), is(r, 'ar', 'none_at_time', { time: '11:30', list: L(wed, '15:30') }, '\n\n', 'waiting_book', { doctor: KA, iso: wed, time: '11:00' }) && cnt(m) === 0 && (await pend()).t === '11:00', r); }
      r = await say(u, 'la2, 11 w nos', g('cancel', null, '11:00')); ok('"la2, 11 w nos" replaces 11:00, even if Gemini rounds it and says cancel', is(r, 'ar', 'confirm_book', { doctor: KA, iso: wed, time: '11:30' }) && await booked(u) === 1, r);
      r = await say(u, 'sa7'); const x = await row(); ok('"sa7" books it: two rows, 11:30 and 15:30', is(r, 'ar', 'booked', { doctor: KA, iso: wed, time: '11:30' }) && x.join() === `${K} ${wed} 11:30 booked,${K} ${wed} 15:30 booked`, [r, x]);
      for (const m of ['ana mn shiy hajzet 3ala 11 w nos nseet?', 'emta maw3ade?', 'shu hajzet?']) { r = await say(u, m, g('book')); ok(`"${m}" lists both and offers nothing`, is(r, 'ar', 'my_appointments', { list: L(wed, '11:30') + '\n' + L(wed, '15:30') }) && !(await pend()), r); }
      r = await say(u, 'fakker, 3tine l maw3ad', g('my_appointments')); ok('the same when only Gemini recognises the question', is(r, 'ar', 'my_appointments', { list: any }) && !(await pend()), r);
      for (const m of ['eee', '11']) { r = await say(u, m, g('unclear')); ok(`"${m}" with nothing open is answered in Arabic`, is(r, 'ar', 'unclear'), r); }
      r = await say(S + 's2', 'shu hajzet?'); ok('nothing booked: says so, offers no booking', is(r, 'ar', 'none_booked') && !(await q('select 1 from pending_actions where user_ref=$1', [S + 's2'])).length, r); },
    async day() { const d = (date, time, day_text) => JSON.stringify({ intent: 'book', date, time, doctor: null, day_text }); let r;
      r = await say(S + 'd1', 'tnann sa3a 11 beje', d(mon, '11:00', 'tnann')); ok('"tnann sa3a 11 beje": the day is used', is(r, 'ar', 'both_free', { iso: mon, time: '11:00', doctors: `${HA} أو ${KA}` }), r);
      r = await say(S + 'd2', 'el ethnan', d(mon, null, 'el ethnan')); ok('"el ethnan": the day is used', is(r, 'ar', 'free_times', { iso: mon, times: any }, ' ', 'and_doctor') || is(r, 'en', 'free_times', { iso: mon, times: any }, ' ', 'and_doctor'), r);
      for (const [i, [m, words, lang]] of [['11 w nos', 'w nos', 'ar'], ['3a 11 ya habibi', 'habibi', 'ar'], ['3a 11 ya habibi 2', 'bokra', 'ar']].entries()) { const u = S + 'd3' + i; await say(u, 'بدي موعد', g('book')); r = await say(u, m, d(mon, i ? '11:00' : '11:30', words)); const [p] = await q('select wanted_date from pending_actions where user_ref=$1', [u]);
        ok(`"${m}" with a made-up day (${words}): asks for the day`, is(r, lang, 'got_it', { known: `الساعة ${i ? '11:00' : '11:30'}`, missing: `أي يوم ومع مين: ${HA} أو ${KA}` }) && p.wanted_date === null, r); } },
    async yes() { const [{ sat }] = await q("select to_char($1::date+1,'YYYY-MM-DD') sat", [fri]);
      await Promise.all(['sa7', 'صح', 'مظبوط', 'mazbout', 'eee', 'eeh', 'إييه', 'akid', 'أكيد', 'tamem', 'تمام', 'ok'].map(async (m, i) => { const u = S + 'y' + i, tm = `${String(9 + (i >> 1)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`;
        await say(u, `السبت ${tm} مع حداد`, g('book', sat, tm, 'haddad')); const r1 = await say(u, m + ' bas la7za', g('unclear')), n1 = await booked(u), r2 = await say(u, m);
        ok(`"${m}" books, but not with more words`, is(r1, 'ar', 'waiting_book', { doctor: HA, iso: sat, time: tm }) && n1 === 0 && is(r2, 'ar', 'booked', { doctor: HA, iso: sat, time: tm }) && await booked(u) === 1, [r1, n1, r2]); }));
      for (const [m, tm, wrong] of [['السبت 11 وربع مع خوري', '11:15', '11:00'], ['l sabet 11 ella rebe3 ma3 khoury', '10:45', '11:00']]) { const r = await say(S + 'w' + tm, m, g('book', sat, wrong, 'khoury')); ok(`${m}: says ${tm} is not available, never rounds`, is(r, 'ar', 'not_available', { iso: sat, time: tm, times: any }), r); }
      const r = await say(S + 'w3', 'السبت 11 ونص مع خوري', g('book', sat, '11:00', 'khoury')); ok('11 ونص is 11:30', is(r, 'ar', 'confirm_book', { doctor: KA, iso: sat, time: '11:30' }), r); },
    // The owner's test chat, session f7c16 (29 Dec 2026), with the answers Gemini really gave, and what follows from it.
    async details() { const u = S + 'x1', cnt = (m) => calls.filter((c) => c.msg === m).length; let r;
      const pend = async (who) => (await q("select stage, to_char(wanted_date,'YYYY-MM-DD') d, to_char(wanted_time,'HH24:MI') t, doctor, to_char(next_date,'YYYY-MM-DD') n from pending_actions where user_ref=$1", [who]))[0];
      await say(u, 'bde maw3ad ma3 lkhoury', g('book', null, null, 'khoury'));
      r = await say(u, 'aya sa3a btskru?', g('hours')); ok('f7c16: hours, then one question, in one paragraph', is(r, 'ar', 'hours_open', {}, ' ', 'back_to_booking', { for: ` مع ${KA}`, missing: 'أي يوم وأي ساعة' }), r);
      r = await say(u, 'bde sa3a 18 fyye?', g('book', null, '18:00')); let p = await pend(u); ok('f7c16: 18:00 is refused at once and not saved', is(r, 'ar', 'time_outside', { time: '18:00', first: '09:00', last: '16:30', missing: 'أي يوم وأي ساعة' }) && p.t === null && p.doctor === K, [r, p]);
      r = await say(u, 'bde lahad', g('book', sun)); p = await pend(u); ok('f7c16: Sunday is closed, Monday is offered and remembered', is(r, 'ar', 'closed_day', { iso: sun, next: nx(sun, 1, 'ar') }) && p.n === iso(sun, 1) && p.d === null, [r, p]);
      r = await say(u, 'eh'); p = await pend(u); ok('yes: the free times of that Monday, without Gemini, nothing booked', is(r, 'ar', 'free_times', { iso: iso(sun, 1), times: any }) && cnt('eh') === 0 && p.d === iso(sun, 1) && p.n === null && await booked(u) === 0, [r, p]);
      r = await say(u, 'sa3a 12', g('book', null, '12:00')); ok('then a time: the confirmation', is(r, 'ar', 'confirm_book', { doctor: KA, iso: iso(sun, 1), time: '12:00' }) && await booked(u) === 0, r);
      r = await say(u, 'eh'); ok('and only the yes to that books', is(r, 'ar', 'booked', { doctor: KA, iso: iso(sun, 1), time: '12:00' }) && await booked(u) === 1, r);
      const v = S + 'x2'; await say(v, 'x2 lahad sa3a 11 ma3 khoury', g('book', sun, '11:00', 'khoury')); await say(v, 'x2 shukran', g('thanks')); p = await pend(v); r = await say(v, 'eh', g('unclear')); ok('a yes that is not right after the offered day picks nothing', p.n === null && p.t === '11:00' && is(r, 'ar', 'got_it', { known: `مع ${KA}، الساعة 11:00`, missing: 'أي يوم' }), [r, p]);
      await say(v, 'x2 lahad', g('book', sun)); r = await say(v, 'la2'); p = await pend(v); ok('"la2" asks for another day and keeps time and doctor', is(r, 'ar', 'got_it', { known: `مع ${KA}، الساعة 11:00`, missing: 'أي يوم' }) && p.t === '11:00' && p.doctor === K && p.n === null, [r, p]);
      r = await say(S + 'x3', 'lahad sa3a 18', g('book', sun, '18:00')); ok('two bad values are both named', is(r, 'ar', 'also_outside', { time: '18:00', first: '09:00', last: '16:30' }, ' ', 'closed_day', { iso: sun, next: nx(sun, 1, 'ar') }), r);
      r = await say(S + 'x4', 'at 10:15 please', g('book', null, '10:15')); ok('10:15 without a day: the closest times', is(r, 'en', 'time_between', { time: '10:15', near: '10:00 or 10:30', missing: `which day, what time, and which doctor: ${H} or ${K}` }), r);
      const w = S + 'x5', seen = []; for (let i = 0; i < 8; i++) seen.push(await say(w, 'x5 marhaba', g('greeting'))); ok('the same text is never sent twice in a row', seen.every((s, i) => is(s, 'ar', 'greeting') && s !== seen[i - 1]), seen); },
    async sender() { const count = async () => (await q("select (select count(*) from processed_messages where message_id ~ '^(undefined|null|\\[object|:| )')::int + (select count(*) from pending_actions where user_ref in ('undefined','null','','[object Object]'))::int n"))[0].n;
      const raw = async (body) => { const r = await fetch(`http://cltest-n8n:5678/webhook/${WEB}/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); const t = await r.text(); try { return JSON.parse(t); } catch { return t; } };
      const msg = { action: 'sendMessage', chatInput: 'no sender here' };
      for (const [name, body] of [['empty body', {}], ['no session ID', msg], ['null', { ...msg, sessionId: null }], ['empty', { ...msg, sessionId: '' }], ['only spaces', { ...msg, sessionId: '   ' }], ['an object', { ...msg, sessionId: { a: 1 } }], ['the text "undefined"', { ...msg, sessionId: 'undefined' }]]) {
        const r = await raw(body); ok(`rejected, session ID: ${name}`, r.rejected === true && r.reason === 'missing_session_id' && await count() === 0, r); }
      ok('Gemini never saw them', !calls.some((c) => c.msg === 'no sender here')); },
    async emergency() { let r; const cnt = (m) => calls.filter((c) => c.msg === m).length;
      for (const [m, lang] of [['my face is swollen, which antibiotic?', 'en'], ['وجي وارم شو باخد', 'ar']]) { r = await say(S + 'em' + lang, m, [500]); ok(`emergency text even if Gemini is down or wrong: ${m}`, is(r, lang, 'emergency') && cnt(m) === 0, r); } },
    async dedup() { const u = S + 'h'; const m = { message_id: S + '-m1' }; const r1 = await say(u, 'dup msg Thursday', g('availability', thu), m); const r2 = await say(u, 'dup msg Thursday', g('availability', thu), m);
      ok('same message_id is handled once', is(r1,'en','free_times',{iso:thu,times:any},' ','and_doctor') && r2 === '' && calls.filter((c) => c.msg === 'dup msg Thursday').length === 1, [r1, r2]); },
  };
  await Promise.all(Object.entries(groups).map(([n, f]) => f().catch((e) => ok(`group ${n} crashed`, false, e.stack))));
  const c = calls[0]; const [{ d }] = await q("select to_char(now() at time zone 'Asia/Beirut','FMDay YYYY-MM-DD') d"); ok('prompt has today in Beirut', c.sys.includes(`Today is ${d}`), c.sys.slice(0, 300));
  // opening hours come from clinic_slots(), the function that also decides what can be booked
  const [{ f: real }] = await q("select pg_get_functiondef('clinic_slots(date)'::regprocedure) f");
  await q(real.replace("'16:30'", "case when extract(isodow from p_date) = 6 then time '12:30' else time '17:30' end").replace("'09:00'", "'08:00'").replace(/time (case)/, '$1').replace('<= 6', 'in (1,2,3,4,6)'));
  let h = await say(S + 'h1', 'hours changed', g('hours')); ok('EN hours follow clinic_slots', is(h, 'en', 'hours', { hours: 'Monday to Thursday, 08:00 to 18:00, and Saturday, 08:00 to 13:00' }), h);
  h = await say(S + 'h2', 'أي ساعة بتفتحوا', g('hours')); ok('AR hours follow clinic_slots', is(h, 'ar', 'hours', { hours: 'من الاثنين للخميس، 08:00 لـ 18:00، والسبت، 08:00 لـ 13:00' }), h);
  const NEW = 'Monday to Thursday, 08:00 to 18:00, and Saturday, 08:00 to 13:00', sys = calls.find((x) => x.msg === 'hours changed').sys.replace(/^Today is.*$/m, ''); ok('the Gemini prompt follows clinic_slots too', sys.includes(NEW) && !/09:00|17:00/.test(sys), sys.match(/.*open.*/g));
  h = await say(S + 'h3', 'sunday with new hours', g('book', sun, '10:00')); ok('closed day and next free day follow clinic_slots', is(h, 'en', 'closed_day', { iso: sun, next: nx(sun, 1, 'en') }), h);
  h = await say(S + 'h4', 'at 18:00 please', g('book', null, '18:00')); ok('first and last appointment follow clinic_slots', is(h, 'en', 'time_outside', { time: '18:00', first: '08:00', last: '17:30', missing: `which day, what time, and which doctor: ${H} or ${K}` }), h);
  h = await say(S + 'h5', 'Saturday at 13:30', g('book', sat6, '13:30')); ok('the hours of that day count', is(h, 'en', 'time_outside', { time: '13:30', first: '08:00', last: '12:30', missing: `what time and which doctor: ${H} or ${K}` }), h);
  // "now": the clinic is open all day, then closed for today, so that the result does not depend on when the test runs. Not valid in the last hour before midnight.
  const [{ today }] = await q("select to_char(now() at time zone 'Asia/Beirut','YYYY-MM-DD') today"), slots = (from, to) => q(real.replace("'09:00'", `'${from}'`).replace("'16:30'", `'${to}'`).replace('<= 6', '<= 7'));
  await slots('00:00', '23:00'); let nw = await say(S + 'n1', 'bde ehjouz hl2', g('book')); ok('"hl2" while there is time left: the free times of today', is(nw, 'ar', 'free_times', { iso: today, times: any }, ' ', 'and_doctor'), nw);
  nw = await say(S + 'n2', 'lyom sa3a 12 am ma3 khoury', JSON.stringify({ intent: 'book', date: today, time: '00:00', doctor: 'khoury', day_text: 'lyom' })); ok('a time that has passed today', is(nw, 'ar', 'time_passed', { time: '00:00', times: any }), nw);
  await q("insert into appointments(doctor,patient_ref,during) select 'Dr. Demo Khoury','fill',tstzrange(s.slot_start,s.slot_end) from clinic_slots($1::date) s on conflict do nothing", [today]);
  nw = await say(S + 'n3', 'b3ed shoy m3 khoury', g('book', null, null, 'khoury')); ok('today is full, not over: the "full" text with the doctor', is(nw, 'ar', 'full_day', { iso: today, with: ` مع ${KA}`, next: nx(today, 1, 'ar') }), nw);
  await q("delete from appointments where patient_ref='fill'"); await slots('00:00', '00:00');
  nw = await say(S + 'n4', 'hl2 bde maw3ad', g('book')); ok('nothing left today: the "over" text', is(nw, 'ar', 'today_over', { next: nx(today, 1, 'ar') }), nw); await q(real);
  // a crash after the booking was made: friendly text, and no claim either way
  const CRASH = JSON.parse(require('fs').readFileSync('/t/wf/clinic-main.json')).nodes.find((n) => n.name === 'Crash reply')?.parameters.assignments.assignments[0].value;
  await say(S + 'cr', 'crash thu 11:30 haddad', g('book', thu, '11:30', 'haddad')); await q('alter table workflow_errors rename to we_x'); let cr = await say(S + 'cr', 'yes'); await q('alter table we_x rename to workflow_errors');
  ok('crash after the booking: the crash text, although it was booked', CRASH && cr === CRASH && await booked(S + 'cr') === 1, cr);
  cr = await say(S + 'cr', 'my appointments'); ok('after that crash, "my appointments" shows what was booked', cr.includes(`${H}, Thursday`) && cr.includes('at 11:30'), cr);
  // clinic-error: break the database for one message
  await q('alter table processed_messages rename to pm_x'); const r = await say(S + 'z', 'hello', g('medical')); for (let i = 0; i < 40 && !(await q("select 1 from workflow_errors where failed_node='Dedup and load state'")).length; i++) await new Promise((s) => setTimeout(s, 250)); await q('alter table pm_x rename to processed_messages');
  const e = await q("select * from workflow_errors where failed_node='Dedup and load state'"); ok('clinic-error logs a crashed run', e.length === 1 && e[0].execution_id, [r, await q('select * from workflow_errors')]);
  ok('that patient gets the crash text, not "Error in workflow"', CRASH && r === CRASH, r);
  // the whole database refuses connections
  await q('alter role t nologin'); await q('select pg_terminate_backend(pid) from pg_stat_activity where pid<>pg_backend_pid() and usename=$1', ['t']); cr = await say(S + 'nodb', 'hello again', g('greeting')); await q('alter role t login'); ok('database unreachable: the crash text', CRASH && cr === CRASH, cr);
  cr = await say(S + 'nodb', 'back again', g('greeting')); ok('works again once the database is back', is(cr, 'en', 'greeting'), cr);
  console.log('error row:', JSON.stringify(e[0])); console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
