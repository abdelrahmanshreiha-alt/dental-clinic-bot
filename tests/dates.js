// Every test date is counted from today in Beirut, so the tests never go out of date.
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Beirut', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const plus = (n) => { const d = new Date(today + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// The next such weekday after today (0 = Sunday), as the Gemini prompt defines it. Never today.
const next = (dow) => plus(((dow - new Date(today + 'T00:00:00Z').getUTCDay() + 6) % 7) + 1);
const long = (iso) => { const d = new Date(iso + 'T00:00:00Z'); return `${d.toLocaleString('en-US', { month: 'long', timeZone: 'UTC' })} ${d.getUTCDate()} ${d.getUTCFullYear()}`; };
module.exports = { today, SUN: next(0), MON: next(1), THU: next(4), FRI: next(5), SAT: next(6), PAST: long(plus(-28)), dm: (iso) => iso.slice(8) + '/' + iso.slice(5, 7) };
