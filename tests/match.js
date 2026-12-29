// A reply passes only if it is, from first to last character, one of the variations with the exact values expected by the test.
const fs = require('fs');
module.exports = (file) => {
  const code = JSON.parse(fs.readFileSync(file)).nodes.find((n) => n.name === 'Write reply').parameters.jsCode;
  const TEXTS = new Function(code.slice(0, code.indexOf('const c = $input')) + ';return TEXTS')();
  // {offer} marks a text that offers a booking. The patient never sees it, so it is not part of the expected text.
  const OFFERS = JSON.parse(JSON.stringify(TEXTS)); for (const k in TEXTS) for (const l in TEXTS[k]) { TEXTS[k][l] = TEXTS[k][l].map((s) => s.replace('{offer}', '')); OFFERS[k][l] = OFFERS[k][l].map((s) => s.includes('{offer}')); }
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const AR = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'], EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const one = (lang, key, v = {}) => { const o = { ...v };
    if (v.iso) { o.day = (lang === 'ar' ? AR : EN)[new Date(v.iso + 'T00:00:00Z').getUTCDay()]; o.date = v.iso.slice(8) + '/' + v.iso.slice(5, 7); }
    if (key === 'hours' && !v.hours) o.hours = lang === 'ar' ? 'من الاثنين للسبت، 09:00 لـ 17:00' : 'Monday to Saturday, 09:00 to 17:00';
    if (v.missing) o.Missing = v.missing[0].toUpperCase() + v.missing.slice(1);
    return '(?:' + TEXTS[key][lang].map((t) => t.split(/(\{\w+\})/).map((p) => { const m = p.match(/^\{(\w+)\}$/); if (!m) return esc(p);
      if (o[m[1]] === undefined) throw new Error(`test must state {${m[1]}} for ${key}`); return o[m[1]] instanceof RegExp ? o[m[1]].source : esc(o[m[1]]); }).join('')).join('|') + ')'; };
  const is = (r, lang, key, v, glue, key2, v2) => new RegExp('^' + one(lang, key, v) + (key2 ? esc(glue) + one(lang, key2, v2) : '') + '$').test(r);
  return { TEXTS, OFFERS, is, code };
};
