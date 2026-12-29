// node tests/emergency.js: runs the real "Check confirmation" node. No n8n, database or Gemini.
// Face swelling, trouble breathing and heavy bleeding must get the emergency text from code, whatever Gemini would say.
const code = JSON.parse(require('fs').readFileSync(__dirname + '/../workflows/clinic-main.json')).nodes.find((n) => n.name === 'Check confirmation').parameters.jsCode;
const run = (text, pending = null) => new Function('$', '$input', code)(
  () => ({ first: () => ({ json: { channel: 'chat', from: 'u', type: 'text', text } }) }),
  { first: () => ({ json: { pending, doctors: ['Dr. Demo Haddad', 'Dr. Demo Khoury'] } }) })[0].json;
const YES = {
  en: ['My tooth hurts and my face is swollen, which antibiotic should I take?', 'my cheek is swelling', 'swelling in my jaw and eye', 'Facial swelling since yesterday', 'my neck is really swollen', "I can't breathe", 'I can’t breathe well', 'cant breath', 'cannot breathe', 'trouble breathing', 'having difficulty breathing after the filling', "it's hard to breathe", 'my son is struggling to breathe', 'short of breath', 'shortness of breath', 'he is not breathing', 'he is choking', 'heavy bleeding', 'bleeding heavily after extraction', "it won't stop bleeding", 'the bleeding does not stop', 'there is a lot of blood', 'my gum is bleeding a lot', 'still bleeding after 3 hours', 'it bled heavily all night', "I can't catch my breath", "he couldn't breathe", "the bleeding won’t stop", 'BLEEDING NON-STOP', 'the side of my face swelled up', "I can't breathe and my face is swelling, book me tomorrow at 10", 'book me tomorrow, my face is swollen'],
  ar: ['وجي وارم وما عم اقدر اتنفس', 'وجي وارم', 'وجّي مورّم من مبارح', 'خدي منفوخ', 'عندي ورم بالوجه', 'عيني ورمت', 'انتفاخ بالفك والرقبة', 'ما فيني اتنفس', 'عندي صعوبة بالتنفس', 'ضيق نفس', 'ما عم اقدر آخد نفس', 'نفسي عم يقطع', 'وجهي منتفخ', 'ما وقف النزيف', 'ابني عم يختنق', 'مش قادرة اتنفس منيح', 'نزيف قوي', 'عندي نزيف ما عم يوقف', 'الدم ما عم يوقف', 'عم ينزل دم كتير', 'في دم كتير بعد القلع', 'وجي وارم، بدي موعد بكرا', 'wejje werem', 'wejje mnaffa5', 'khadde warem ktir', 'ma 3am e2dar etnaffas', 'ma fine etnafas', 'sou3oube bel tanaffos', '3am be5tene2', 'nazif 2awe', 'ma 3am e2dar e5od nafas', 'wejjo mwarram', 'l nazif ma wa22af', 'l damm ma 3am ywa22ef', 'fi damm ktir'],
};
// Ordinary messages that share a word with an emergency. They still go to Gemini.
const NO = ['my gums are swollen', 'my tooth hurts', 'how do I fix bad breath?', 'I have a problem with bad breath', 'my gums bleed a little when I brush', 'I have high blood pressure', 'thanks a lot', 'face to face appointment', 'I wish to book Friday, it is warm', 'the same time please', 'is it hard to book?', 'I will not stop by today', 'no problem, see you Friday', 'a lot of blood pressure pills',
  'اللثة وارمة شوي', 'عندي وجع وورم باللثة', 'ضرسي عم يوجعني كتير، شو باخد دوا؟', 'بدي نفس الموعد', 'مش نفس الوقت', 'لثتي بتنزف شوي لما فرشي', 'عندي ضغط الدم كتير عالي', 'بدي اخد موعد بكرا', 'شكرا كتير', 'خدر بالفك', 'ما بدي نفس الدكتور', 'خدلي موعد', 'الدكتور قوي؟', 'بفكر احجز',
  'dersi 3am youja3ne ktir', 'bade maw3ad bukra', 'shu l as3ar?', 'ktir merci'];
let bad = 0, n = 0; const check = (name, ok, got) => { n++; if (!ok) { bad++; console.log('FAIL', name, '| got:', JSON.stringify(got)); } };
const brief = (r) => ({ route: r.route, say: r.say, lang: r.lang });
for (const [lang, list] of Object.entries(YES)) for (const m of list) { const r = run(m); check(`${lang} emergency: ${m}`, r.route === 'reply' && r.say.length === 1 && r.say[0].key === 'emergency' && r.lang === lang, brief(r)); }
for (const m of NO) { const r = run(m); check('not an emergency: ' + m, r.route === 'llm', brief(r)); }
const waiting = { stage: 'confirm', action: 'book', lang: 'en', expired: false };
{ const r = run('my face is swollen', waiting); check('emergency beats a waiting confirmation, which is kept', r.say?.[0].key === 'emergency' && r.op === 'keep', brief(r)); }
{ const r = run('yes', waiting); check('a plain yes still confirms', r.route === 'execute', brief(r)); }
console.log(`${n} emergency checks, ${bad} problems`); process.exitCode = bad ? 1 : 0;
