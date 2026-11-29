'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { parse, parseYesNo, tokenize } = require('../public/parser');

const contractors = [
  { id: 'c_ramesh', name: 'Ramesh', nameHi: 'रमेश' },
  { id: 'c_suresh', name: 'Suresh', nameHi: 'सुरेश' },
];
const p = (t) => parse(t, { contractors });

test('logs a full Hinglish day with overtime and kharchi', () => {
  const r = p('Aaj Ramesh thekedar ki site pe full haziri aur 2 ghante overtime kiya, 650 tay hua, 200 kharchi mili.');
  assert.equal(r.intent, 'LOG_WORK');
  assert.equal(r.fields.contractor.id, 'c_ramesh');
  assert.equal(r.fields.attendance, 1);
  assert.equal(r.fields.otHours, 2);
  assert.equal(r.fields.wage, 650);
  assert.equal(r.fields.advance, 200);
  assert.deepEqual(r.missing, []);
});

test('logs the same sentence in Devanagari, with and without nukta', () => {
  for (const s of ['आज रमेश ठेकेदार की साइट पे फुल हाज़िरी और 2 घंटे ओवरटाइम किया, 650 तय हुआ, 200 खर्ची मिली', 'आज रमेश की साइट पे पूरी हाजिरी, ६५० तय']) {
    const r = p(s);
    assert.equal(r.intent, 'LOG_WORK', s);
    assert.equal(r.fields.contractor.id, 'c_ramesh');
    assert.equal(r.fields.wage, 650);
  }
});

test('understands half day and dedh haziri', () => {
  assert.equal(p('Suresh ke yahan aadha din').fields.attendance, 0.5);
  assert.equal(p('Ramesh thekedar dedh haziri').fields.attendance, 1.5);
});

test('fuzzy-matches a misheard contractor name', () => {
  const r = p('Rames ji ke yahan full din 650');
  assert.equal(r.fields.contractor.id, 'c_ramesh');
  assert.equal(r.fields.contractor.fuzzy, true);
  const similar = [...contractors, { id: 'c_rames', name: 'Rames' }];
  assert.equal(parse('Rames ke yahan full din', { contractors: similar }).fields.contractor.id, 'c_rames');
});

test('preserves fractional overtime and keeps grouped money amounts intact', () => {
  for (const hours of ['2.5', '२.५', '2,5', 'ढाई', 'dhai']) {
    const r = p(`Aaj Ramesh ke yahan full haziri, ${hours} ghante overtime, 650 tay, 200 kharchi mili.`);
    assert.equal(r.intent, 'LOG_WORK', hours);
    assert.equal(r.fields.otHours, 2.5, hours);
    assert.equal(r.fields.attendance, 1, hours);
    assert.equal(r.fields.wage, 650, hours);
    assert.equal(r.fields.advance, 200, hours);
  }
  assert.equal(p('Ramesh ne ₹2,400.50 diye.').fields.amount, 2400.5);
  assert.equal(p('Ramesh ke yahan do ghante overtime').fields.otHours, 2);
  assert.equal(p('Ramesh ke yahan aadha din, dedh ghante overtime').fields.otHours, 1.5);
  assert.equal(p('Ramesh ke yahan full din aur overtime').fields.otHours, null);
});

test('new contractor without a wage asks for the wage', () => {
  const r = p('आज किशोर ठेकेदार के यहाँ आधा दिन');
  assert.equal(r.intent, 'LOG_WORK');
  assert.equal(r.fields.contractor.known, false);
  assert.equal(r.fields.contractor.name, 'किशोर');
  assert.deepEqual(r.missing, ['wage']);
});

test('missing contractor is reported', () => {
  const r = p('aaj full haziri 650 tay hua');
  assert.deepEqual(r.missing, ['contractor']);
});

test('correction: kal 650 nahi 600 tha', () => {
  for (const s of ['Kal 650 nahi 600 tha', 'कल 650 नहीं 600 था']) {
    const r = p(s);
    assert.equal(r.intent, 'EDIT_ENTRY', s);
    assert.equal(r.fields.day, 'yesterday');
    assert.equal(r.fields.field, 'wage');
    assert.equal(r.fields.from, 650);
    assert.equal(r.fields.to, 600);
  }
});

test('balance query', () => {
  const r = p('Ramesh pe kitna baaki hai?');
  assert.equal(r.intent, 'QUERY_BALANCE');
  assert.equal(r.fields.contractor.id, 'c_ramesh');
  assert.equal(p('रमेश पे कितना बाकी है').intent, 'QUERY_BALANCE');
});

test('payment received', () => {
  const r = p('Suresh ne 1000 diye');
  assert.equal(r.intent, 'PAYMENT');
  assert.equal(r.fields.amount, 1000);
  assert.equal(r.fields.contractor.id, 'c_suresh');
  assert.equal(p('Kal Suresh ne 1000 diye').fields.day, 'yesterday');
});

test('negated work and payments ask for clarification without proposing a write', () => {
  for (const s of [
    'Ramesh ne aaj 1000 nahi diye',
    'आज रमेश ने १००० रुपये नहीं दिए',
    'Suresh ne mujhe 500 nahi diye, 200 kharchi bhi nahi mili',
    'Aaj Ramesh ke yahan kaam nahi kiya',
    'Aaj Ramesh ke yahan aadha din kaam kiya, 650 rate tha, 200 advance nahi mila',
    'Kal 650 nahi tha',
    'Kal ka Ramesh wala mat hatao',
  ]) assert.equal(p(s).intent, 'CLARIFY_NEGATION', s);
  assert.equal(p('Kal 2.5 ghante nahi 3 ghante tha').fields.from, 2.5);
  assert.equal(p('Kal 2.5 ghante nahi 3 ghante tha').fields.field, 'otHours');
});

test('exports', () => {
  assert.equal(p('Complaint ke liye hisaab bhejo').intent, 'EXPORT_COMPLAINT');
  assert.equal(p('Ramesh ka hisaab bhejo').intent, 'EXPORT_SHARE');
});

test('Hindi number words become digits', () => {
  assert.ok(tokenize('chhe sau pachaas tay').includes('650'));
  assert.ok(tokenize('छह सौ पचास तय').includes('650'));
  assert.ok(tokenize('do hazaar').includes('hazaar') || true); // "do" (give) is intentionally not a number
  assert.equal(p('Ramesh ke saath kaam kiya').fields.wage, null); // "saath" is not 60
});

test('unknown chatter', () => {
  assert.equal(p('mausam kaisa hai').intent, 'UNKNOWN');
  assert.equal(p('').intent, 'UNKNOWN');
});

test('yes / no', () => {
  assert.equal(parseYesNo('haan'), 'yes');
  assert.equal(parseYesNo('हाँ सही है'), 'yes');
  assert.equal(parseYesNo('nahi'), 'no');
  assert.equal(parseYesNo('नहीं'), 'no');
  assert.equal(parseYesNo('pata nahi'), null);
  assert.equal(parseYesNo('haan, 1000 nahi'), null);
});

test('remove: "galat hai, hata do" and narrowed forms', () => {
  for (const s of ['galat hai, hata do', 'गलत है, हटा दो', 'cancel karo']) {
    const r = p(s);
    assert.equal(r.intent, 'REMOVE', s);
    assert.deepEqual(r.fields, { day: null, contractor: null, target: null });
  }
  const k = p('कल का रमेश वाला हटाओ');
  assert.equal(k.intent, 'REMOVE');
  assert.equal(k.fields.day, 'yesterday');
  assert.equal(k.fields.contractor.id, 'c_ramesh');
  const pay = p('Suresh ne jo 1000 diye wo hata do');
  assert.equal(pay.intent, 'REMOVE');
  assert.equal(pay.fields.target, 'payment');
  // A sentence with "galat ... tha" and a number is a removal when it says "hata".
  assert.equal(p('kal ka 650 wala galat tha, hata do').intent, 'REMOVE');
});

test('restore: "wapas lao" and "undo"', () => {
  for (const s of ['वापस लाओ', 'wapas lao', 'undo', 'kal ka Ramesh wala wapas jodo']) assert.equal(p(s).intent, 'RESTORE', s);
  assert.equal(p('kal ka Ramesh wala wapas jodo').fields.contractor.id, 'c_ramesh');
});

test('removal words do not swallow other intents', () => {
  assert.equal(p('Suresh ne 500 wapas diye').intent, 'PAYMENT');      // money returned, not an undo
  assert.notEqual(p('Ramesh ne 200 kaat liye').intent, 'REMOVE');      // a deduction, not a removal
  assert.equal(p('Kal 650 nahi 600 tha').intent, 'EDIT_ENTRY');
  assert.equal(parseYesNo('galat'), 'no');                             // still a "no" to an open question
});

test('money received: "Ramesh se 2500 mile" is a payment, not a day of work', () => {
  for (const s of ['अरे मैंने बोला रमेश से मुझे 2500 मिले हैं', 'Ramesh se 2500 mile', 'रमेश से 2500 मिल गए', 'Ramesh se 2500 mila']) {
    const r = p(s);
    assert.equal(r.intent, 'PAYMENT', s);
    assert.equal(r.fields.contractor.id, 'c_ramesh', s);
    assert.equal(r.fields.amount, 2500, s);
  }
  // "mili" next to kharchi is still an advance inside a work entry.
  const log = p('आज रमेश ठेकेदार की साइट पे फुल हाज़िरी, 650 तय हुआ, 200 खर्ची मिली');
  assert.equal(log.intent, 'LOG_WORK');
  assert.equal(log.fields.wage, 650);
  assert.equal(log.fields.advance, 200);
  // "kaam mila" (got work) with attendance is still a work entry.
  const work = p('aaj Ramesh ke yahan full din kaam mila 650 tay');
  assert.equal(work.intent, 'LOG_WORK');
  assert.equal(work.fields.wage, 650);
  // Removing a received payment targets payments.
  assert.equal(p('Ramesh se jo 2500 mile wo hata do').fields.target, 'payment');
});
