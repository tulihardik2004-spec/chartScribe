/* Node tests for privacy.js (identifier scrubbing) — run: node tests/privacy.test.js */
const assert = require('assert');
const P = require('../privacy.js');

const CHECKS = [];
function test(name, fn) { CHECKS.push([name, fn]); }

test('removes titled patient names but keeps clinical content', () => {
  const r = P.scrub('Mr. John Doe, 45M, 3 days fever, productive cough. BP 138/88.');
  assert(!/John|Doe/.test(r.text), r.text);
  assert(r.text.includes('[name removed]'));
  assert(r.text.includes('45M'));
  assert(r.text.includes('productive cough'));
  assert(r.text.includes('BP 138/88'));
  assert.strictEqual(r.count, 1);

  const r2 = P.scrub("Mrs. Jane Smith's son reports vomiting. Ms A B Carter reviewed.");
  assert(!/Jane|Smith|Carter/.test(r2.text), r2.text);
  assert(r2.text.includes('son reports vomiting'));
});

test('removes labeled names', () => {
  const r = P.scrub('Patient name: Jane Smith, 34F sore throat. Name: Jane. Surname = Smith. likely viral pharyngitis.');
  assert(!/Jane|Smith/.test(r.text), r.text);
  assert(r.text.includes('Patient name: [removed]'));
  assert(r.text.includes('34F sore throat'));
  assert(r.text.includes('likely viral pharyngitis'));
});

test('removes "Patient: Name" style labels without touching clinical phrases', () => {
  const r = P.scrub('Patient: John Doe, 62M, chest pain. Patient: 62M ok. Patient Alert oriented.');
  assert(!/John|Doe/.test(r.text), r.text);
  assert(r.text.includes('Patient: [removed]'));
  assert(r.text.includes('Patient: 62M ok'));
  assert(r.text.includes('Patient Alert oriented'));
  assert(r.text.includes('chest pain'));
});

test('removes IDs, DOB, contact details and addresses', () => {
  const r = P.scrub(
    'NHS no: 123 456 7890. DOB: 12/03/1980. MRN: AB123456. ID: XA9921. Phone: +44 7700 900123. ' +
    'Email: jane.doe@example.com. Address: 12 High Street, London. Social security 123-45-6789. ' +
    'Policy number: POL-99881. She has asthma.'
  );
  for (const secret of ['123 456 7890', '12/03/1980', 'AB123456', 'XA9921', '07700 900123', 'jane.doe@example.com', '12 High Street', '123-45-6789', 'POL-99881']) {
    assert(!r.text.includes(secret), 'identifier leaked: ' + secret + ' in ' + r.text);
  }
  assert(r.text.includes('She has asthma.'));
  assert(r.text.includes('[NHS number removed]'));
  assert(r.text.includes('[DOB removed]'));
  assert(r.text.includes('[email removed]'));
  assert(r.text.includes('[address removed]'));
  assert(r.text.includes('[phone removed]'));
});

test('leaves de-identified clinical notes unchanged', () => {
  const samples = [
    '34F sore throat 3 days, fever 38.4, no cough. BP 118/76 HR 88 temp 38.4. throat red, no exudate. likely viral pharyngitis. paracetamol 500mg prn, fluids, review if fever >3 days',
    '52M type 2 diabetes review. Reports good adherence to metformin, no polyuria. Home glucose 130-150 fasting. BP 138/84, wt 82kg, BMI 28. foot exam normal. HbA1c 7.8. Impression: type 2 diabetes, suboptimal control. Continue metformin 1g BD, add empagliflozin 10mg OD. Repeat HbA1c in 3 months, review in 6 weeks.',
    '58M sudden central chest pain x 2 hours, radiating to left arm, sweaty. BP 150/95, HR 102, SpO2 94% RA. Impression: suspected ACS. ECG done, ST elevation in II III aVF. Start aspirin 300mg, clopidogrel 300mg, GTN SL. Urgent cardiology referral.',
    'MS patient with right-sided weakness. Dr. Patel reviewed. Patient Alert oriented. 34F sore throat.'
  ];
  for (const s of samples) {
    const r = P.scrub(s);
    assert.strictEqual(r.count, 0, 'unexpected scrub in: ' + s + ' -> ' + r.text);
    assert.strictEqual(r.text, s);
  }
});

test('is idempotent and handles empty input', () => {
  assert.deepStrictEqual(P.scrub(''), { text: '', count: 0 });
  assert.deepStrictEqual(P.scrub(null), { text: '', count: 0 });
  const once = P.scrub('Mr. John Doe, NHS no: 123 456 7890, email john@example.com, 62M chest pain.').text;
  const twice = P.scrub(once);
  assert.strictEqual(twice.text, once);
  assert.strictEqual(twice.count, 0);
});

let failed = 0;
for (const [name, fn] of CHECKS) {
  try { fn(); console.log('  PASS  ' + name); }
  catch (e) { failed++; console.log('  FAIL  ' + name + '\n        ' + e.message); }
}

if (failed) {
  console.log('\n' + failed + ' test(s) failed.');
  process.exit(1);
} else {
  console.log('\nAll ' + CHECKS.length + ' privacy tests passed.');
}
