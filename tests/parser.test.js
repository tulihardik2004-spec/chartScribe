/* Quick Node tests for parser.js — run: node tests/parser.test.js */
const assert = require('assert');
const P = require('../parser.js');

const CHECKS = [];
function test(name, fn) { CHECKS.push([name, fn]); }

function has(section, item) {
  return section.some(x => x.toLowerCase().includes(item.toLowerCase()));
}

test('sore throat example: demographics + S', () => {
  const r = P.parseNotes(P.EXAMPLES.soreThroat.notes, {});
  assert.strictEqual(r.demographics.age, '34');
  assert.strictEqual(r.demographics.sex, 'female');
  assert(has(r.sections.S, 'sore throat 3 days'));
  assert(has(r.sections.S, 'fever 38.4'));
  assert(has(r.sections.S, 'no cough'));
  assert(!has(r.sections.S, '34F'), 'age/sex prefix should be stripped');
});

test('sore throat example: O, A, P', () => {
  const r = P.parseNotes(P.EXAMPLES.soreThroat.notes, {});
  assert.strictEqual(r.sections.O.length, 3, JSON.stringify(r.sections.O)); // BP/HR/temp, throat red, no exudate
  assert(has(r.sections.O, 'BP 118/76'));
  assert(has(r.sections.O, 'throat red'));
  assert(has(r.sections.O, 'no exudate'));
  assert(has(r.sections.A, 'viral pharyngitis'));
  assert(has(r.sections.P, 'paracetamol 500mg prn'));
  assert(has(r.sections.P, 'fluids'));
  assert(has(r.sections.P, 'review if fever'));
});

test('diabetes example: labels, vitals, plan', () => {
  const r = P.parseNotes(P.EXAMPLES.diabetes.notes, {});
  assert(has(r.sections.S, 'reports good adherence'));
  assert(has(r.sections.S, 'type 2 diabetes review'), 'visit title should be subjective');
  assert(has(r.sections.O, 'HbA1c 7.8'), 'sentence should split after 7.8');
  assert(has(r.sections.O, 'foot exam normal'));
  assert(has(r.sections.A, 'type 2 diabetes'));
  assert(has(r.sections.A, 'suboptimal control'));
  assert(!has(r.sections.S, 'suboptimal control'), 'assessment label should carry across commas');
  assert(has(r.sections.P, 'continue metformin 1g BD'));
  assert(has(r.sections.P, 'empagliflozin 10mg OD'));
  assert(has(r.sections.P, 'repeat hba1c in 3 months'));
  assert(has(r.sections.P, 'review in 6 weeks'));
});

test('chest pain example: sticky plan + ECG findings', () => {
  const r = P.parseNotes(P.EXAMPLES.chestPain.notes, {});
  assert(has(r.sections.S, 'central chest pain'));
  assert(has(r.sections.S, 'radiating to left arm'));
  assert(has(r.sections.O, 'diaphoretic'));
  assert(has(r.sections.O, 'ECG done'));
  assert(has(r.sections.O, 'ST elevation'));
  assert(has(r.sections.A, 'suspected ACS'));
  assert(has(r.sections.P, 'aspirin 300mg'));
  assert(has(r.sections.P, 'GTN SL'));
  assert(has(r.sections.P, 'activate cath lab'), 'unclassified item after plan cue should inherit plan');
});

test('denied symptoms stay subjective', () => {
  const r = P.parseNotes('no chest pain, no shortness of breath, no palpitations', {});
  assert.strictEqual(r.sections.S.length, 3, JSON.stringify(r.sections.S));
  assert.strictEqual(r.sections.O.length, 0);
});

test('empty input gives empty result', () => {
  const r = P.parseNotes('   ', {});
  assert.strictEqual(r.isEmpty, true);
});

test('explicit form age overrides text age and names are never printed', () => {
  const r = P.parseNotes(P.EXAMPLES.soreThroat.notes, { name: 'Test Person', age: '40', visitType: 'Follow-up' });
  assert.strictEqual(r.demographics.age, '40');
  const soap = P.formatSoap(r, { name: 'Test Person', age: '40', visitType: 'Follow-up' });
  assert(soap.includes('Patient: 40 years, female'));
  assert(soap.includes('Follow-up'));
  assert(!soap.includes('Test Person'), 'patient names must never appear in output');
  assert(!soap.includes('Unnamed patient'));
});

test('formats produce expected headers (de-identified)', () => {
  const r = P.parseNotes(P.EXAMPLES.diabetes.notes, {});
  const ref = P.formatReferral(r, { name: 'Ahmed Khan' });
  assert(ref.includes('Dear Colleague,'));
  assert(ref.includes('Re: 52-year-old male'));
  assert(!ref.includes('Ahmed Khan'), 'referral letters must not contain a patient name');
  assert(/type 2 diabetes/i.test(ref));
  const dis = P.formatDischarge(r, { name: 'Ahmed Khan' });
  assert(dis.includes('DISCHARGE SUMMARY'));
  assert(dis.includes('Patient: 52 years, male'));
  assert(!dis.includes('Ahmed Khan'), 'discharge summaries must not contain a patient name');
  assert(dis.includes('FOLLOW-UP'));
  assert(/review in 6 weeks/i.test(dis));
});

test('redaction markers are ignored and demographics still parse', () => {
  const r = P.parseNotes('[name removed], 34F, sore throat 3 days, fever 38.4. [phone removed]. BP 118/76. likely viral pharyngitis. fever and cough for [name removed].', {});
  assert.strictEqual(r.demographics.age, '34');
  assert.strictEqual(r.demographics.sex, 'female');
  const all = JSON.stringify(r.sections);
  assert(!/removed/i.test(all), 'redaction markers must not appear in output: ' + all);
  assert(has(r.sections.S, 'sore throat 3 days'));
  assert(has(r.sections.S, 'fever and cough'));
  assert(has(r.sections.O, 'BP 118/76'));
  const soap = P.formatSoap(r, {});
  assert(soap.includes('Patient: 34 years, female'));
  const ref = P.formatReferral(r, {});
  assert(ref.includes('Re: 34-year-old female'));
});

test('missing demographics fall back to neutral wording', () => {
  const parsed = { sections: { S: ['cough'], O: [], A: ['viral illness'], P: [] }, demographics: { age: '', sex: '' } };
  const soap = P.formatSoap(parsed, {});
  assert(soap.includes('Patient: De-identified patient'));
  const ref = P.formatReferral(parsed, {});
  assert(ref.includes('Re: this patient'));
  assert(/Thank you for seeing this patient/.test(ref));
});

let failed = 0;
for (const [name, fn] of CHECKS) {
  try { fn(); console.log('  PASS  ' + name); }
  catch (e) { failed++; console.log('  FAIL  ' + name + '\n        ' + e.message); }
}

if (failed) {
  console.log('\n' + failed + ' test(s) failed.');
  // Print a sample parse to help debug.
  console.log(JSON.stringify(P.parseNotes(P.EXAMPLES.diabetes.notes, {}).sections, null, 2));
  process.exit(1);
} else {
  console.log('\nAll ' + CHECKS.length + ' tests passed.');
}
