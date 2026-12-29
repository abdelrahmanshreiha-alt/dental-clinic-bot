const fs = require('fs'), { execFile } = require('child_process');
const W = JSON.parse(fs.readFileSync(__dirname + '/../workflows/clinic-main.json')).nodes[0].webhookId;
const q = (sql) => new Promise((ok, no) => { const p = execFile('docker', ['exec', '-i', 'dental-booking-db', 'sh', '-c', 'psql -X -qAt -v ON_ERROR_STOP=1 -U $POSTGRES_USER -d $POSTGRES_DB'], (e, o) => (e ? no(e) : ok(o.trim()))); p.stdin.end(sql); });
let gate = Promise.resolve();
const slot = () => { const g = gate; gate = g.then(() => new Promise((r) => setTimeout(r, 6000))); return g; };
const post = async (who, text, meta) => { const r = await fetch(`http://localhost:5678/webhook/${W}/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'sendMessage', sessionId: who, chatInput: text, metadata: meta }) });
  const t = await r.text(); try { const j = JSON.parse(t); return String(j.output ?? t); } catch { return t; } };
const ai = async (...a) => { await slot(); return post(...a); }; // needs Gemini: rate limited
const now = post;                                                // answered by code only
const rows = async (who) => q(`select id||'|'||doctor||'|'||to_char(lower(during) at time zone 'Asia/Beirut','YYYY-MM-DD HH24:MI')||'|'||status from appointments where patient_ref='chat:${who}' order by id`);
const out = []; const t = (name, expected, pass, actual) => { out.push({ name, expected, pass: !!pass, actual }); console.log(`${pass ? 'PASS' : 'FAIL'} | ${name} | expected: ${expected} | actual: ${String(actual).replace(/\n/g, ' / ').slice(0, 330)}`); };
module.exports = { q, ai, now, rows, t, out };
