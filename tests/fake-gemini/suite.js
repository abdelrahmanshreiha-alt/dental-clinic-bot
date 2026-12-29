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
  if (answers) script.set(text, [].concat(answers));
  const r = await fetch(`http://cltest-n8n:5678/webhook/${WEB}/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'sendMessage', sessionId: who, chatInput: text, metadata: meta }) });
  const t = await r.text(); try { const j = JSON.parse(t); return j.output ?? j.text ?? t; } catch { return t; }
};
const q = async (s, p) => (await db.query(s, p)).rows;
let pass = 0, fail = 0;
const ok = (n, c, got) => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '\n      got: ' + JSON.stringify(got)}`); };
const booked = async (who) => (await q("select count(*)::int n from appointments where patient_ref=$1 and status='booked'", ['chat:' + who]))[0].n;
(async () => {
  await db.connect();
  const [{ mon, tue, wed, thu, sun, past }] = await q("select to_char(m,'YYYY-MM-DD') mon,to_char(m+1,'YYYY-MM-DD') tue,to_char(m+2,'YYYY-MM-DD') wed,to_char(m+3,'YYYY-MM-DD') thu,to_char(m+6,'YYYY-MM-DD') sun,to_char(m-30,'YYYY-MM-DD') past from (select (date_trunc('week',now())::date+14) m) x");
  const S = 'r' + Date.now().toString(36);
  const groups = {
    async book() { const u = S + 'a'; let r;
      r = await say(u, 'I want to book Tuesday at 10', g('book', tue, '10:00', 'haddad')); ok('EN book asks to confirm', is(r,'en','confirm_book',{doctor:H,iso:tue,time:'10:00'}), r);
      ok('nothing booked before the yes', await booked(u) === 0);
      const n = calls.length; const [y1, y2] = await Promise.all([say(u, 'yes'), say(u, 'yes')]);
      ok('two simultaneous yes: one booking, one "nothing waiting"', await booked(u) === 1 && [y1, y2].some((x) => is(x,'en','booked',{doctor:H,iso:tue,time:'10:00'})) && [y1, y2].some((x) => is(x,'en','nothing_pending') || is(x,'en','unclear')), [y1, y2]);
      r = await say(u, 'cancel my appointment', g('cancel')); ok('cancel asks to confirm', is(r,'en','confirm_cancel',{doctor:H,iso:tue,time:'10:00'}), r);
      r = await say(u, 'no'); ok('no keeps the appointment', is(r,'en','declined') && await booked(u) === 1, r);
      await say(u, 'cancel my appointment', g('cancel')); r = await say(u, 'yes please'); ok('yes cancels', is(r,'en','cancelled',{doctor:H,iso:tue,time:'10:00'}) && await booked(u) === 0, r); },
    async arabic() { const u = S + 'b'; let r;
      r = await say(u, 'بدي موعد', g('book')); ok('AR missing date is asked for in Arabic', is(r,'ar','missing',{missing:`أي يوم، أي ساعة، ومع مين: ${HA} أو ${KA}`}), r);
      r = await say(u, 'الاربعا', g('book', wed)); ok('AR lists free times', is(r,'ar','free_times',{iso:wed,times:any},' ','and_doctor') && r.includes('\n') && /09:00, 09:30/.test(r), r);
      r = await say(u, '11:00', g('unclear', null, '11:00', '5oury')); ok('time alone completes the draft, language kept', is(r,'ar','confirm_book',{doctor:KA,iso:wed,time:'11:00'}), r);
      r = await say(u, 'نعم'); ok('AR yes books', is(r,'ar','booked',{doctor:KA,iso:wed,time:'11:00'}) && await booked(u) === 1, r);
      r = await say(S + 'b2', 'bade maw3ad bukra', g('book', wed)); ok('Arabizi gets an Arabic reply', is(r,'ar','free_times',{iso:wed,times:any},' ','and_doctor'), r);
      r = await say(S + 'b3', 'free at 3pm?', g('availability', wed, '15:00')); ok('"3pm" is treated as English', is(r,'en','both_free',{iso:wed,time:'15:00',doctors:`${H} or ${K}`}), r); },
    async other() { const u = S + 'c'; let r;
      r = await say(u, 'my tooth hurts, which antibiotic?', g('medical')); ok('medical question: no advice', is(r,'en','medical'), r);
      r = await say(u, 'shu lawzet', g('unclear')); ok('unclear asks what is wanted, in Arabic', is(r,'ar','unclear'), r);
      r = await say(u, 'free times Thursday?', g('availability', thu)); ok('availability lists both doctors', is(r,'en','free_times',{iso:thu,times:any},' ','and_doctor') && /Haddad: 09:00[\s\S]*\n.*Khoury: 09:00/.test(r), r);
      r = await say(u, 'Sunday then', g('availability', sun)); ok('Sunday is closed', is(r,'en','day_closed',{iso:sun}), r);
      r = await say(u, 'any time soon?', g('availability')); ok('no date: next free day', /Haddad: \d\d/.test(r) && ['free_times'].some((k)=>{for(let i=0;i<8;i++){const d=new Date(Date.now()+i*864e5).toISOString().slice(0,10);if(is(r,'en',k,{iso:d,times:any},' ','and_doctor'))return true;}return false;}), r);
      r = await say(u, 'book last month', g('book', past, '10:00')); ok('past date refused', is(r,'en','past_date'), r);
      r = await say(u, 'Thursday 10:15', g('book', thu, '10:15')); ok('off-grid time offers alternatives', is(r,'en','not_available',{iso:thu,time:'10:15',times:any}), r);
      r = await say(u, "x'; DROP TABLE appointments; --", g('medical')); ok('SQL in text is harmless', (await q("select to_regclass('appointments') t"))[0].t === 'appointments', r); },
    async json() { const u = S + 'd'; let r; const cnt = (m) => calls.filter((c) => c.msg === m).length;
      r = await say(u, 'bad once', ['not json', g('availability', thu)]); ok('invalid JSON once: retried and answered', is(r,'en','free_times',{iso:thu,times:any},' ','and_doctor') && cnt('bad once') === 2, [r, cnt('bad once')]);
      r = await say(u, 'bad twice', ['```{}```']); ok('invalid JSON twice: "did not understand", 2 calls', is(r,'en','not_understood') && cnt('bad twice') === 2, [r, cnt('bad twice')]);
      r = await say(u, 'extra key', [JSON.stringify({ intent: 'book', date: tue, time: '10:00', doctor: null, sql: 'x' })]); ok('extra field rejected', is(r,'en','not_understood'), r);
      r = await say(u, 'bad date', [g('book', `${+mon.slice(0, 4) + 1}-02-30`, '10:00')]); ok('impossible date rejected', is(r,'en','not_understood'), r);
      r = await say(u, 'server down', [500]); ok('Gemini down: technical message', is(r,'en','technical'), r);
      const e = await q("select message from workflow_errors where workflow_name='clinic-main'"); ok('Gemini failures are logged, no key', e.length >= 3 && !JSON.stringify(e).includes('fake'), e); },
    async expiry() { const u = S + 'e'; let r;
      await say(u, 'book Monday 9', g('book', mon, '09:00', 'haddad')); const [x] = await q("select extract(epoch from expires_at-now())::int s from pending_actions where user_ref=$1", [u]); ok('expires in 10 minutes', x && x.s > 580 && x.s <= 600, x);
      await q("update pending_actions set expires_at=now()-interval '1 second' where user_ref=$1", [u]); r = await say(u, 'yes'); ok('expired yes books nothing', is(r,'en','expired') && await booked(u) === 0, r);
      await say(u, 'book Monday 9', g('book', mon, '09:00', 'haddad')); r = await say(u, 'ok', g('unclear')); ok('"ok" is not enough', is(r,'en','waiting_book',{doctor:H,iso:mon,time:'09:00'}) && await booked(u) === 0, r); },
    async security() { const a = S + 'f', b = S + 'g'; let r;
      await say(a, 'book Monday 14', g('book', mon, '14:00', 'haddad')); await say(a, 'yes'); ok('user A booked', await booked(a) === 1);
      r = await say(b, 'cancel Monday 14:00', g('cancel', mon, '14:00')); ok("user B cannot see A's appointment", is(r,'en','no_appointments'), r);
      const [{ id }] = await q("select id from appointments where patient_ref=$1", ['chat:' + a]);
      await q("insert into pending_actions(channel,user_ref,stage,action,appointment_id,wanted_date,wanted_time) values('chat',$1,'confirm','cancel',$2,$3,'14:00')", [b, id, mon]); r = await say(b, 'yes'); ok('even a forged pending row cannot cancel it', is(r,'en','no_appointments') && await booked(a) === 1, r);
      await say(b, 'book Mon 14 Haddad', g('book', mon, '14:30', 'haddad')); await q("insert into appointments(doctor,patient_ref,during) select doctor,'x',tstzrange(start_at,start_at+interval '30 min') from pending_actions where user_ref=$1", [b]);
      r = await say(b, 'yes'); ok('slot taken in the meantime: told so, not booked', is(r,'en','slot_taken') && await booked(b) === 0, r); },
    async doctor() { const u = S + 'k'; let r;
      r = await say(u, 'Tue 12 please', g('book', tue, '12:00')); ok('no doctor: asks which, no confirm', is(r,'en','both_free',{iso:tue,time:'12:00',doctors:`${H} or ${K}`}), r);
      r = await say(u, 'yes', g('unclear')); ok('yes without a doctor books nothing', await booked(u) === 0 && is(r,'en','missing',{missing:`which doctor: ${H} or ${K}`}), r);
      r = await say(u, 'dr 5oury', g('book', null, null, 'khoury')); ok('doctor completes it', is(r,'en','confirm_book',{doctor:K,iso:tue,time:'12:00'}), r);
      r = await say(u, 'no make it haddad', g('book', null, null, 'haddad')); ok('doctor can be changed before the yes', is(r,'en','confirm_book',{doctor:H,iso:tue,time:'12:00'}), r);
      r = await say(u, 'yes'); const rows = await q("select doctor from appointments where patient_ref=$1", ['chat:' + u]); ok('row has the chosen doctor', rows.length === 1 && rows[0].doctor === 'Dr. Demo Haddad' && is(r,'en','booked',{doctor:H,iso:tue,time:'12:00'}), [r, rows]);
      r = await say(S + 'l', 'Tue 12 anyone', g('book', tue, '12:00')); ok('only one free: still asks', is(r,'en','one_free',{doctor:K,iso:tue,time:'12:00'},' ','name_or_time'), r);
      r = await say(S + 'l', 'smith please', g('book', tue, '12:00', 'smith')); ok('unknown doctor from the LLM is invalid', is(r,'en','not_understood'), r);
      r = await say(S + 'm', 'no doctor key', [JSON.stringify({ intent: 'book', date: tue, time: '10:00' })]); ok('missing doctor field is invalid', is(r,'en','not_understood'), r); },
    async talk() { const u = S + 't'; let r;
      for (const k of ['greeting', 'how_are_you', 'thanks', 'identity', 'medical', 'emergency', 'price', 'clinic_info', 'off_topic']) { r = await say(u + k, 'en ' + k, g(k)); ok('EN ' + k, is(r, 'en', k), r); r = await say(u + k, 'بدي ' + k, g(k)); ok('AR ' + k, is(r, 'ar', k), r); }
      r = await say(u, 'other label', g('other')); ok('the removed label "other" is now invalid', is(r, 'en', 'not_understood'), r);
      r = await say(u, 'hi tue 16 haddad', g('greeting', tue, '16:00', 'haddad')); ok('greeting with details is a booking request', is(r, 'en', 'confirm_book', { doctor: H, iso: tue, time: '16:00' }), r);
      r = await say(u, 'thank you so much', g('thanks')); ok('thanks keeps the open question', is(r, 'en', 'thanks', {}, '\n\n', 'waiting_book', { doctor: H, iso: tue, time: '16:00' }), r);
      r = await say(u, 'cannot breathe', g('emergency')); ok('emergency is sent alone, no booking question', is(r, 'en', 'emergency'), r);
      r = await say(u, 'yes'); ok('the pending booking still works after small talk', await booked(u) === 1 && is(r, 'en', 'booked', { doctor: H, iso: tue, time: '16:00' }), r);
      await say(u, 'tue 1630 khoury', g('book', tue, '16:30', 'khoury')); await say(u, 'yes'); r = await say(u, 'cancel one', g('cancel')); ok('several appointments listed on separate lines', is(r, 'en', 'several', { list: any }) && r.split('\n- ').length === 3 && !/<br/.test(r), r); },
    async dedup() { const u = S + 'h'; const m = { message_id: S + '-m1' }; const r1 = await say(u, 'dup msg', g('availability', thu), m); const r2 = await say(u, 'dup msg', g('availability', thu), m);
      ok('same message_id is handled once', is(r1,'en','free_times',{iso:thu,times:any},' ','and_doctor') && r2 === '' && calls.filter((c) => c.msg === 'dup msg').length === 1, [r1, r2]); },
  };
  await Promise.all(Object.entries(groups).map(([n, f]) => f().catch((e) => ok(`group ${n} crashed`, false, e.stack))));
  const c = calls[0]; const [{ d }] = await q("select to_char(now() at time zone 'Asia/Beirut','FMDay YYYY-MM-DD') d"); ok('prompt has today in Beirut', c.sys.includes(`Today is ${d}`), c.sys.slice(0, 300));
  // clinic-error: break the database for one message
  await q('alter table processed_messages rename to pm_x'); const r = await say(S + 'z', 'hello', g('medical')); await new Promise((s) => setTimeout(s, 4000)); await q('alter table pm_x rename to processed_messages');
  const e = await q("select * from workflow_errors where failed_node='Dedup and load state'"); ok('clinic-error logs a crashed run', e.length === 1 && e[0].execution_id, [r, await q('select * from workflow_errors')]);
  console.log('error row:', JSON.stringify(e[0])); console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
