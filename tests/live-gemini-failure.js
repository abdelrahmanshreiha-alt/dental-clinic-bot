const { is } = require('./match.js')(__dirname + '/../workflows/clinic-main.json'); const { q, ai, rows, t } = require('./lib.js'); const R = 'test-gf' + Date.now().toString(36);
(async () => { for (const [m, re] of [['Book Saturday 11:00 with Haddad', 'en'], ['بدي احجز السبت الساعة 11 مع حداد', 'ar']]) { const n = +(await q('select count(*) from workflow_errors'));
 const r = await ai(R + (re === 'en' ? 'e' : 'a'), m); const e = await q('select count(*)||\' \'||coalesce((select message from workflow_errors order by id desc limit 1),\'\') from workflow_errors');
 t('Gemini failure', 'safe reply, no booking, error logged without key', is(r, re, 'technical') && parseInt(e) === n + 1 && !/key=[^*]|AIza/.test(e) && !(await rows(R + 'e')), r + ' || ' + e); } })();
