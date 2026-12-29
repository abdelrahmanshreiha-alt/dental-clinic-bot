// Writes test copies of the workflows and throwaway credentials. Only the Gemini address and the credential ids differ from the real files.
const fs = require('fs'), [, , out, pw] = process.argv, src = __dirname + '/../../workflows/', FAKE = 'http://cltest-runner:9000';
fs.mkdirSync(out + '/wf', { recursive: true });
for (const f of ['clinic-main', 'clinic-send', 'clinic-error']) {
  const s = fs.readFileSync(`${src}${f}.json`, 'utf8').replaceAll('https://generativelanguage.googleapis.com', FAKE).replaceAll('ELgTESocal4WrTni', 'TEST_GEMINI').replaceAll('clinicPostgres01', 'TEST_PG');
  if (f === 'clinic-main' && !s.includes(FAKE)) throw new Error('Gemini address not found: refusing to run against the real one');
  fs.writeFileSync(`${out}/wf/${f}.json`, s);
}
fs.writeFileSync(out + '/pw', pw);
fs.writeFileSync(out + '/creds.json', JSON.stringify([
  { id: 'TEST_PG', name: 'Clinic Postgres', type: 'postgres', data: { host: 'cltest-pg', port: 5432, database: 't', user: 't', password: pw, ssl: 'disable' } },
  { id: 'TEST_GEMINI', name: 'Google Gemini(PaLM) Api account', type: 'googlePalmApi', data: { host: FAKE, apiKey: 'fake' } }]));
console.log(JSON.parse(fs.readFileSync(out + '/wf/clinic-main.json')).nodes.find((n) => n.type.endsWith('chatTrigger')).webhookId);
